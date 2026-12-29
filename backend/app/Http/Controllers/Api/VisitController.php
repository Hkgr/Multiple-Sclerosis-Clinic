<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VisitRequest;
use App\Http\Resources\VisitResource;
use App\Models\Appointment;
use App\Models\AuditLog;
use App\Models\Patient;
use App\Models\Visit;
use App\Services\AlertService;
use App\Services\AppointmentPlanner;
use App\Support\Assessments;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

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

        // إعادة الطلب نفسه (المفتاح نفسه) بعد انقطاع الاتصال تعيد الزيارة نفسها: لا زيارة ثانية ولا تقييم ولا موعد مكرر
        $response = Idempotency::create($request, 'visits', fn () => $this->write(new Visit(['patient_id' => $patient->id]), $data));
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    public function update(VisitRequest $request, Patient $patient, Visit $visit): VisitResource
    {
        $visit = DB::transaction(fn () => $this->write($visit, $request->validated()));
        $this->alerts->refreshPatient($visit->patient_id);

        return new VisitResource($visit->fresh());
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

    /**
     * داخل معاملة: المريض يُقفل أولاً، فتتتابع كتابات المريض الواحد (زيارتان متزامنتان لا تمرّان معاً من فحص التكرار،
     * ولا يُحجز الموعد القادم مرتين)، ثم الموعد المرتبط. أي رفض يلغي المعاملة كلها: لا حفظ جزئي.
     */
    private function write(Visit $visit, array $data): Visit
    {
        abort_unless(Patient::lockForUpdate()->find($visit->patient_id), 404); // مريض حُذف
        $date = $data['visit_date'];
        $creating = ! $visit->exists;

        // غالباً ضغطة حفظ مكررة أو محطتان معاً: الفحص نفسه في الطلب، لكن هنا بعد القفل
        $same = Visit::where(['patient_id' => $visit->patient_id, 'visit_date' => $date, 'visit_type' => $data['visit_type']])
            ->whereKeyNot($visit->id)->exists();
        if ($same) {
            throw ValidationException::withMessages(['visit_date' => __('validation.same_visit')]);
        }

        $linked = $creating && array_key_exists('appointment_id', $data) && $data['appointment_id'] !== null
            ? $this->lockAppointment($data['appointment_id'], $data['appointment_revision'], $date)
            : null;
        if (! $creating) {
            $this->keepLink($visit, $date);
        }
        $this->ensureNextIsFree($visit, $data['next_appointment'] ?? null);

        $visit->fill(Arr::except($data, [...Visit::LISTS, 'assessment', 'next_appointment', 'appointment_id', 'appointment_revision']))->save();

        foreach (Visit::LISTS as $list) {
            $visit->replaceList($list, $data[$list] ?? []);
        }

        Assessments::save($visit, 'visit', $data['assessment'] ?? null, ['assessment_date' => $date, 'assessed_by' => $visit->doctor_id]);
        $this->appointments->saveNext($visit, $data['next_appointment'] ?? null);

        // الربط يُقرَّر عند الإنشاء وحده. التعديل لا يربط ولا ينقل ولا يفصل: الزيارة المستقلة تبقى مستقلة
        if ($linked) {
            $linked->update(['visit_id' => $visit->id, 'status' => 'completed']);
        } elseif ($creating && ! array_key_exists('appointment_id', $data)) {
            // إنشاء دون اختيار صريح (عملاء الواجهة البرمجية الأقدم): موعد ذلك اليوم من النوع نفسه
            $this->appointments->complete($visit, $date);
        }

        return $visit;
    }

    /**
     * الموعد الذي اختاره الطبيب، كما هو الآن بعد قفله، لا كما رآه:
     * أكملته زيارة أو تسريبة: 409 appointment_done. تغيّر منذ رآه (بصمة أخرى): 409 appointment_changed.
     * أُلغي أو سُجّل غيابه: 409 appointment_unavailable. في يوم آخر غير يوم الزيارة: 422 على تاريخ الزيارة.
     */
    private function lockAppointment(int $id, string $revision, string $date): Appointment
    {
        $appointment = Appointment::lockForUpdate()->findOrFail($id);
        $conflict = fn (string $reason, string $message) => new HttpResponseException(
            response()->json(['message' => __($message), 'reason' => $reason], 409),
        );

        if ($appointment->visit_id || $appointment->infusion_id || $appointment->status === 'completed') {
            throw $conflict('appointment_done', 'visits.appointment_done');
        }
        if (! hash_equals($appointment->revision(), $revision)) {
            throw $conflict('appointment_changed', 'validation.appointment_changed');
        }
        if (! in_array($appointment->status, Appointment::ACTIVE, true)) {
            throw $conflict('appointment_unavailable', 'visits.appointment_unavailable');
        }
        if ($appointment->appointment_date->toDateString() !== $date) {
            throw ValidationException::withMessages(['visit_date' => __('visits.appointment_other_day')]);
        }

        return $appointment;
    }

    /**
     * تعديل زيارة أكملت موعداً: الموعد يبقى مرتبطاً بها كما هو. نقلها إلى يوم آخر يفصلها عن موعدها،
     * فيُرفض (409 appointment_linked) ولا يُكتب شيء، إلى أن يوجد مسار صريح لإعادة الربط.
     */
    private function keepLink(Visit $visit, string $date): void
    {
        $current = Appointment::where('visit_id', $visit->id)->lockForUpdate()->first();
        if ($current && $current->appointment_date->toDateString() !== $date) {
            throw new HttpResponseException(response()->json([
                'message' => __('visits.appointment_linked', ['date' => $current->appointment_date->toDateString()]),
                'reason' => 'appointment_linked',
            ], 409));
        }
    }

    /** موعد قادم في يوم فيه موعد متابعة محجوز للمريض: لا يُكرَّر ولا يُكتب فوقه بصمت، بل يُرفض ليقرر الطبيب */
    private function ensureNextIsFree(Visit $visit, ?array $next): void
    {
        if (! $next) {
            return;
        }

        $own = $visit->exists ? $visit->nextAppointment()->value('id') : null;
        if (Appointment::clashes($visit->patient_id, 'follow_up', $next['appointment_date'], $own)) {
            throw ValidationException::withMessages(['next_appointment.appointment_date' => __('visits.next_taken')]);
        }
    }
}
