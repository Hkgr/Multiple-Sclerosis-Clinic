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
use Illuminate\Http\Request;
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
            ...$visit->only(['id', 'visit_type', 'doctor_id', 'disease_status', 'treatment_decision']),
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

    /** تحديث كامل بالبصمة التي رآها الطبيب (revision): نسخة قديمة تُرفض 409 visit_changed دون أي كتابة */
    public function update(VisitRequest $request, Patient $patient, Visit $visit): VisitResource
    {
        $data = $request->validated();
        $visit = DB::transaction(function () use ($visit, $data) {
            $locked = $this->lockAsSeen($visit, $data['revision']);

            return $this->write($locked, Arr::except($data, 'revision'));
        });
        $this->alerts->refreshPatient($visit->patient_id);

        return new VisitResource($visit->fresh());
    }

    /**
     * بالبصمة التي رآها المستخدم في نافذة التأكيد. يحذف معها تقييمها، ويلغي الموعد القادم الذي حددته إن كان «مجدولاً»
     * (يُرفض الحذف كله إن كان المريض حاضراً له الآن: في الانتظار أو عند الطبيب)،
     * ويعيد موعدها إلى "مجدول". كل ذلك في معاملة واحدة، أو لا شيء: موعدها لا يُعاد إن صار للمريض موعد متابعة نشط آخر في يومه.
     */
    public function destroy(Request $request, Patient $patient, Visit $visit): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];

        DB::transaction(function () use ($visit, $revision) {
            $locked = $this->lockAsSeen($visit, $revision);
            // المريض حاضر الآن لموعد المتابعة الذي حددته الزيارة: لا يُلغى من تحته، فلا يُحذف شيء
            $next = $locked->nextAppointment()->first();
            if ($next && in_array($next->status, ['waiting', 'with_doctor'], true)) {
                throw new HttpResponseException(response()->json([
                    'message' => __('visits.next_attending', ['date' => $next->appointment_date->toDateString()]),
                    'reason' => 'next_appointment_in_progress',
                ], 409));
            }
            $linked = $locked->appointment()->first();
            if ($linked && Appointment::clashes($locked->patient_id, 'follow_up', $linked->appointment_date->toDateString(), $linked->id)) {
                throw new HttpResponseException(response()->json([
                    'message' => __('visits.reopen_taken', ['date' => $linked->appointment_date->toDateString()]),
                    'reason' => 'appointment_reopen_conflict',
                ], 409));
            }

            $locked->assessment()->first()?->delete();
            $this->appointments->saveNext($locked, null);
            $this->appointments->release($locked);
            $locked->delete();
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /**
     * التعديل والحذف: المريض أولاً (كما في الحجز وتغيير الحالة وإنشاء الزيارة)، ثم الزيارة ومواعيدها، ثم تُقارن البصمة
     * بما هو محفوظ الآن بعد القفل. زيارة حُذفت منذ فُتحت: 404. نسخة غير التي رآها المستخدم: 409 visit_changed.
     */
    private function lockAsSeen(Visit $visit, string $revision): Visit
    {
        abort_unless(Patient::lockForUpdate()->find($visit->patient_id), 404);
        $locked = Visit::lockForUpdate()->find($visit->id);
        abort_unless($locked, 404);
        Appointment::where('visit_id', $locked->id)->orWhere('source_visit_id', $locked->id)->orderBy('id')->lockForUpdate()->get();

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json([
                'message' => __('visits.visit_changed'),
                'reason' => 'visit_changed',
            ], 409));
        }

        return $locked;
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
        if (! $creating) {
            $this->ensureNextIsNotInProgress($visit, $data['next_appointment'] ?? null);
        }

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

    /**
     * الموعد القادم الذي حضر له المريض الآن (في الانتظار أو عند الطبيب) لا يُنقل ولا يُلغى من تعديل زيارة سابقة:
     * إرساله كما هو مقبول، وأي تغيير فيه يُرفض (422) ولا يُكتب شيء. المكتمل والفائت لا يتغيران أصلاً (saveNext).
     */
    private function ensureNextIsNotInProgress(Visit $visit, ?array $next): void
    {
        $current = $visit->nextAppointment()->first();
        if (! $current || ! in_array($current->status, ['waiting', 'with_doctor'], true)) {
            return;
        }

        $same = $next && $next['appointment_date'] === $current->appointment_date->toDateString()
            && substr((string) ($next['appointment_time'] ?? ''), 0, 5) === substr((string) $current->getRawOriginal('appointment_time'), 0, 5);
        if (! $same) {
            throw ValidationException::withMessages(['next_appointment.appointment_date' => __('visits.next_in_progress')]);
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
