<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VisitRequest;
use App\Http\Resources\VisitResource;
use App\Models\AuditLog;
use App\Models\Patient;
use App\Models\Visit;
use App\Services\AlertService;
use App\Services\AppointmentPlanner;
use App\Support\Assessments;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

class VisitController extends Controller
{
    public function __construct(private AlertService $alerts, private AppointmentPlanner $appointments) {}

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
            $this->appointments->saveNext($visit, null);
            $this->appointments->release($visit);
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

            $date = $visit->visit_date->toDateString();
            Assessments::save($visit, 'visit', $data['assessment'] ?? null, ['assessment_date' => $date, 'assessed_by' => $visit->doctor_id]);
            $this->appointments->saveNext($visit, $data['next_appointment'] ?? null);
            $this->appointments->complete($visit, $date);
        });
        $this->alerts->refreshPatient($visit->patient_id);

        return $visit->fresh();
    }
}
