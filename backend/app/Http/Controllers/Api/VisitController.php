<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VisitRequest;
use App\Http\Resources\VisitResource;
use App\Models\Appointment;
use App\Models\AuditLog;
use App\Models\NeuroAssessment;
use App\Models\Patient;
use App\Models\Visit;
use App\Services\AlertService;
use App\Support\Assessments;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

class VisitController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    public function index(Patient $patient): JsonResponse
    {
        $visits = $patient->visits()->with(['doctor', 'assessment'])->latest('visit_date')->latest('id')->get();

        return response()->json(['data' => $visits->map(fn (Visit $visit) => [
            ...$visit->only(['id', 'visit_type', 'disease_status', 'treatment_decision']),
            'visit_date' => $visit->visit_date->toDateString(),
            'doctor_name' => $visit->doctor?->name,
            'edss' => $visit->assessment?->edss,
        ])]);
    }

    public function show(Patient $patient, Visit $visit): VisitResource
    {
        AuditLog::record('view', $visit);

        return new VisitResource($visit);
    }

    public function store(VisitRequest $request, Patient $patient): JsonResponse
    {
        $data = $request->validated();

        if (! $request->has('doctor_id') && $request->user()->role?->code === 'doctor') {
            $data['doctor_id'] = $request->user()->id;
        }

        $visit = $this->save(new Visit(['patient_id' => $patient->id]), $data);

        return (new VisitResource($visit))->response()->setStatusCode(201);
    }

    public function update(VisitRequest $request, Patient $patient, Visit $visit): VisitResource
    {
        return new VisitResource($this->save($visit, $request->validated()));
    }

    /** يحذف معها تقييمها، ويلغي الموعد القادم الذي حددته، ويعيد موعدها إلى "مجدول". */
    public function destroy(Patient $patient, Visit $visit): Response
    {
        DB::transaction(function () use ($visit) {
            $visit->assessment?->delete();
            $this->saveNextAppointment($visit, null);
            $this->unlinkAppointment($visit);
            $visit->delete();
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    private function save(Visit $visit, array $data): Visit
    {
        DB::transaction(function () use ($visit, $data) {
            $visit->fill(Arr::except($data, [...Visit::LISTS, 'assessment', 'next_appointment']))->save();

            foreach (Visit::LISTS as $list) {
                $visit->replaceList($list, $data[$list] ?? []);
            }

            $this->saveAssessment($visit, $data['assessment'] ?? null);
            $this->saveNextAppointment($visit, $data['next_appointment'] ?? null);
            $this->linkAppointment($visit);
        });
        $this->alerts->refreshPatient($visit->patient_id);

        return $visit->fresh();
    }

    private function saveAssessment(Visit $visit, ?array $data): void
    {
        $assessment = $visit->assessment()->first();

        if (Assessments::isEmpty($data)) {
            $assessment?->delete();

            return;
        }

        $assessment ??= new NeuroAssessment(['patient_id' => $visit->patient_id, 'visit_id' => $visit->id, 'context' => 'visit']);
        $assessment->fill([
            ...Assessments::normalize($data),
            'assessment_date' => $visit->visit_date->toDateString(),
            'assessed_by' => $visit->doctor_id,
        ])->save();
    }

    /** الموعد الذي تم أو فات لا يتغير من هنا. تاريخ جديد بعده = موعد جديد. */
    private function saveNextAppointment(Visit $visit, ?array $data): void
    {
        $current = $visit->nextAppointment()->first();
        $isOpen = $current && in_array($current->status, Appointment::ACTIVE);

        if (! $data) {
            if ($isOpen) {
                $current->update(['status' => 'cancelled']);
            }

            return;
        }

        $values = ['appointment_date' => $data['appointment_date'], 'appointment_time' => $data['appointment_time'] ?? null];

        if ($isOpen) {
            $current->update($values);
        } elseif ($current?->appointment_date->toDateString() !== $data['appointment_date']) {
            // إن كان الموعد محجوزاً مسبقاً في اليوم نفسه فلا نكرره
            $booked = Appointment::where(['patient_id' => $visit->patient_id, 'appointment_type' => 'follow_up', 'appointment_date' => $data['appointment_date']])
                ->whereIn('status', Appointment::ACTIVE)->first();
            ($booked ?? new Appointment(['patient_id' => $visit->patient_id, 'appointment_type' => 'follow_up', 'visit_type' => 'follow_up']))
                ->fill($values + ['source_visit_id' => $visit->id])->save();
        }
    }

    /** موعد المتابعة في يوم الزيارة يصبح "تم". */
    private function linkAppointment(Visit $visit): void
    {
        $date = $visit->visit_date->toDateString();

        if (Appointment::where(['visit_id' => $visit->id, 'appointment_date' => $date])->exists()) {
            return;
        }

        $this->unlinkAppointment($visit);
        Appointment::where(['patient_id' => $visit->patient_id, 'appointment_type' => 'follow_up', 'appointment_date' => $date])
            ->whereNull('visit_id')->where('status', '<>', 'cancelled')->oldest('id')->first()
            ?->update(['visit_id' => $visit->id, 'status' => 'completed']);
    }

    private function unlinkAppointment(Visit $visit): void
    {
        Appointment::where('visit_id', $visit->id)->first()?->update(['visit_id' => null, 'status' => 'scheduled']);
    }
}
