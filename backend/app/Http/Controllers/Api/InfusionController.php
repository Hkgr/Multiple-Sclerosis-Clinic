<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\InfusionRequest;
use App\Http\Resources\InfusionResource;
use App\Models\Appointment;
use App\Models\AuditLog;
use App\Models\Infusion;
use App\Models\LabPanel;
use App\Models\LabTest;
use App\Models\Medication;
use App\Models\Patient;
use App\Models\Treatment;
use App\Services\AlertService;
use App\Services\AppointmentPlanner;
use App\Support\Assessments;
use App\Support\Idempotency;
use App\Support\LabValues;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * 3.3 جلسات تسريب Rituximab. الكتابة في معاملة واحدة تبدأ بقفل المريض (كما في الزيارات والعلاجات)، فتتتابع كتابات المريض الواحد:
 * جلستان في اليوم نفسه، أو جلسة مع حذف علاجها أو تغييره، أو حجز موعد قادم مع حفظ الجلسة. أي رفض يلغي المعاملة كلها.
 * لا قرار طبي هنا: لا جرعة مقترحة، ولا موعد محسوب، ولا جاهزية مستنتجة.
 */
class InfusionController extends Controller
{
    public function __construct(private AlertService $alerts, private AppointmentPlanner $appointments) {}

    /** قائمة الجلسات لسجل التسريبات وفلاتره، باستعلامين (الجلسات وتقييماتها) لا استعلام لكل جلسة */
    public function index(Patient $patient): JsonResponse
    {
        $infusions = $patient->infusions()->with('assessment')->latest('infusion_date')->latest('id')->get();

        return response()->json(['data' => $infusions->map(fn (Infusion $infusion) => [
            ...$infusion->only(['id', 'treatment_id', 'cycle_number', 'dose_mg', 'timing', 'delay_days', 'dose_completed', 'had_reaction', 'reaction_severity', 'next_dose_decision']),
            'infusion_date' => $infusion->infusion_date->toDateString(),
            'edss' => $infusion->assessment?->edss,
        ])]);
    }

    public function show(Patient $patient, Infusion $infusion): InfusionResource
    {
        AuditLog::record('view', $infusion);

        return new InfusionResource($infusion);
    }

    public function store(InfusionRequest $request, Patient $patient): JsonResponse
    {
        // إعادة الطلب نفسه (المفتاح نفسه) بعد انقطاع الاتصال تعيد الجلسة نفسها: لا جلسة ثانية ولا تقييم ولا تحليل ولا موعد مكرر
        $response = Idempotency::create($request, 'infusions', fn () => $this->write(new Infusion(['patient_id' => $patient->id]), $request->validated()));
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    /** تحديث كامل بالبصمة التي رآها المستخدم: نسخة قديمة تُرفض 409 infusion_changed دون أي كتابة */
    public function update(InfusionRequest $request, Patient $patient, Infusion $infusion): InfusionResource
    {
        $data = $request->validated();
        $infusion = DB::transaction(function () use ($infusion, $data) {
            $locked = $this->lockAsSeen($infusion, $data['revision']);

            return $this->write($locked, Arr::except($data, 'revision'));
        });
        $this->alerts->refreshPatient($infusion->patient_id);

        return new InfusionResource($infusion->fresh());
    }

    /**
     * بالبصمة التي رآها المستخدم في نافذة التأكيد. يحذف معها تقييمها، ويلغي موعد التسريب القادم الذي حددته إن كان «مجدولاً»
     * (يُرفض الحذف كله إن كان المريض حاضراً له الآن)، ويعيد موعدها إلى «مجدول» إن لم يصر للمريض موعد تسريب نشط آخر في يومه.
     * تحاليلها تبقى في سجل التحاليل (لا تُحذف نتائج مخبرية بصمت)، والجلسة تبقى مؤرشفة فيبقى دواء علاجها محمياً.
     */
    public function destroy(Request $request, Patient $patient, Infusion $infusion): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];

        DB::transaction(function () use ($infusion, $revision) {
            $locked = $this->lockAsSeen($infusion, $revision);
            $next = $locked->nextAppointment()->first();
            if ($next && in_array($next->status, ['waiting', 'with_doctor'], true)) {
                throw $this->conflict('next_appointment_in_progress', __('infusions.next_attending', ['date' => $next->appointment_date->toDateString()]));
            }
            $linked = $locked->appointment()->first();
            if ($linked && Appointment::clashes($locked->patient_id, 'infusion', $linked->appointment_date->toDateString(), $linked->id)) {
                throw $this->conflict('appointment_reopen_conflict', __('infusions.reopen_taken', ['date' => $linked->appointment_date->toDateString()]));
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
     * التعديل والحذف: المريض أولاً، ثم الجلسة ومواعيدها وتحاليلها بترتيب ثابت، ثم تُقارن البصمة بما هو محفوظ الآن بعد القفل.
     * جلسة حُذفت منذ فُتحت: 404. نسخة غير التي رآها المستخدم: 409 infusion_changed.
     */
    private function lockAsSeen(Infusion $infusion, string $revision): Infusion
    {
        abort_unless(Patient::lockForUpdate()->find($infusion->patient_id), 404);
        $locked = Infusion::lockForUpdate()->find($infusion->id);
        abort_unless($locked, 404);
        Appointment::where('infusion_id', $locked->id)->orWhere('source_infusion_id', $locked->id)->orderBy('id')->lockForUpdate()->get();
        LabPanel::where('infusion_id', $locked->id)->orderBy('id')->lockForUpdate()->get();

        if (! hash_equals($locked->revision(), $revision)) {
            throw $this->conflict('infusion_changed', __('infusions.infusion_changed'));
        }

        return $locked;
    }

    /** داخل معاملة. التحقق في الطلب يُعاد هنا بعد قفل المريض: العلاج، وجلسة اليوم نفسه، والمواعيد. */
    private function write(Infusion $infusion, array $data): Infusion
    {
        abort_unless(Patient::lockForUpdate()->find($infusion->patient_id), 404); // مريض حُذف
        $date = $data['infusion_date'];
        $creating = ! $infusion->exists;
        $savedDate = $creating ? null : $infusion->infusion_date->toDateString();

        $this->ensureTreatment($infusion->patient_id, (int) $data['treatment_id'], $date);

        // غالباً ضغطة حفظ مكررة أو محطتان معاً: الفحص نفسه في الطلب، لكن هنا بعد القفل
        if (Infusion::where(['patient_id' => $infusion->patient_id, 'infusion_date' => $date])->whereKeyNot($infusion->id)->exists()) {
            throw ValidationException::withMessages(['infusion_date' => __('validation.same_infusion')]);
        }

        $linked = $creating && array_key_exists('appointment_id', $data) && $data['appointment_id'] !== null
            ? $this->lockAppointment($data['appointment_id'], $data['appointment_revision'], $date)
            : null;
        if (! $creating) {
            $this->keepLink($infusion, $date);
            $this->ensureNextIsNotInProgress($infusion, $data['next_appointment'] ?? null);
        }
        $this->ensureNextIsFree($infusion, $data['next_appointment'] ?? null);

        $infusion->fill(Arr::except($data, [...Infusion::LISTS, 'assessment', 'next_appointment', 'appointment_id', 'appointment_revision', 'lab_results']))->save();

        foreach (Infusion::LISTS as $list) {
            $infusion->replaceList($list, $data[$list] ?? []);
        }

        Assessments::save($infusion, 'infusion', $data['assessment'] ?? null, ['assessment_date' => $date]);
        $this->saveLabs($infusion, $data['lab_results'] ?? [], $date, $savedDate);
        $this->appointments->saveNext($infusion, $data['next_appointment'] ?? null);

        // الربط يُقرَّر عند الإنشاء وحده. التعديل لا يربط ولا ينقل ولا يفصل: الجلسة المستقلة تبقى مستقلة
        if ($linked) {
            $linked->update(['infusion_id' => $infusion->id, 'status' => 'completed']);
        } elseif ($creating && ! array_key_exists('appointment_id', $data)) {
            // إنشاء دون اختيار صريح (عملاء الواجهة البرمجية الأقدم): موعد تسريب ذلك اليوم
            $this->appointments->complete($infusion, $date);
        }

        return $infusion;
    }

    /** العلاج كما هو الآن بعد قفل المريض: للمريض نفسه، غير محذوف، Rituximab بملفه، ولم يبدأ بعد تاريخ الجلسة */
    private function ensureTreatment(int $patientId, int $treatmentId, string $date): void
    {
        $treatment = Treatment::with('medication')->whereKey($treatmentId)->where('patient_id', $patientId)->first();
        if ($treatment === null || $treatment->medication?->name_en !== Medication::RITUXIMAB || ! $treatment->rituximab()->exists()) {
            throw ValidationException::withMessages(['treatment_id' => __('validation.treatment_unavailable')]);
        }
        if ($treatment->start_date && $date < $treatment->start_date->toDateString()) {
            throw ValidationException::withMessages(['infusion_date' => __('validation.infusion_before_start')]);
        }
    }

    /**
     * موعد التسريب الذي اختاره المستخدم، كما هو الآن بعد قفله، لا كما رآه:
     * أكملته زيارة أو تسريبة: 409 appointment_done. تغيّر منذ رآه: 409 appointment_changed.
     * أُلغي أو سُجّل غيابه: 409 appointment_unavailable. في يوم آخر غير يوم الجلسة: 422 على تاريخ الجلسة.
     */
    private function lockAppointment(int $id, string $revision, string $date): Appointment
    {
        $appointment = Appointment::lockForUpdate()->findOrFail($id);

        if ($appointment->visit_id || $appointment->infusion_id || $appointment->status === 'completed') {
            throw $this->conflict('appointment_done', __('infusions.appointment_done'));
        }
        if (! hash_equals($appointment->revision(), $revision)) {
            throw $this->conflict('appointment_changed', __('validation.appointment_changed'));
        }
        if (! in_array($appointment->status, Appointment::ACTIVE, true)) {
            throw $this->conflict('appointment_unavailable', __('infusions.appointment_unavailable'));
        }
        if ($appointment->appointment_date->toDateString() !== $date) {
            throw ValidationException::withMessages(['infusion_date' => __('infusions.appointment_other_day')]);
        }

        return $appointment;
    }

    /** تعديل جلسة أكملت موعداً: الموعد يبقى مرتبطاً بها. نقلها إلى يوم آخر يفصلها عنه، فيُرفض 409 appointment_linked */
    private function keepLink(Infusion $infusion, string $date): void
    {
        $current = Appointment::where('infusion_id', $infusion->id)->lockForUpdate()->first();
        if ($current && $current->appointment_date->toDateString() !== $date) {
            throw $this->conflict('appointment_linked', __('infusions.appointment_linked', ['date' => $current->appointment_date->toDateString()]));
        }
    }

    /** موعد التسريب القادم الذي حضر له المريض الآن لا يُنقل ولا يُلغى من تعديل الجلسة: إرساله كما هو مقبول، وأي تغيير فيه يُرفض */
    private function ensureNextIsNotInProgress(Infusion $infusion, ?array $next): void
    {
        $current = $infusion->nextAppointment()->first();
        if (! $current || ! in_array($current->status, ['waiting', 'with_doctor'], true)) {
            return;
        }

        $same = $next && $next['appointment_date'] === $current->appointment_date->toDateString()
            && substr((string) ($next['appointment_time'] ?? ''), 0, 5) === substr((string) $current->getRawOriginal('appointment_time'), 0, 5);
        if (! $same) {
            throw ValidationException::withMessages(['next_appointment.appointment_date' => __('infusions.next_in_progress')]);
        }
    }

    /** موعد قادم في يوم فيه موعد تسريب محجوز للمريض: لا يُكرَّر ولا يُستولى عليه بصمت، بل يُرفض ليقرر المستخدم */
    private function ensureNextIsFree(Infusion $infusion, ?array $next): void
    {
        if (! $next) {
            return;
        }

        $own = $infusion->exists ? $infusion->nextAppointment()->value('id') : null;
        if (Appointment::clashes($infusion->patient_id, 'infusion', $next['appointment_date'], $own)) {
            throw ValidationException::withMessages(['next_appointment.appointment_date' => __('infusions.next_taken')]);
        }
    }

    /**
     * WBC وALC وANC في تحليل يوم الجلسة (Infusion::dayPanels، كما يعرضه InfusionResource). بقية محتوى التحليل لا يُمس.
     * المقارنة بما رآه المستخدم: القيم الثلاث نفسها = لا كتابة في التحاليل أصلاً (تعديل الملاحظات لا يمس تاريخ تحليل ولا نتائجه).
     * - تغيير تاريخ الجلسة ينقل تحليل يومها معها فقط إن لم يكن فيه غير هذه القيم الثلاث، ولا تحليل مرتبط آخر في التاريخ الجديد؛ وإلا 422.
     * - أكثر من تحليل ليوم الجلسة، أو أي تحليل مرتبط في التاريخ الجديد لم يره المستخدم (ولو خلا من القيم الثلاث): لا يُكتب فيه، والتعديل يُرفض 422 دون أي كتابة.
     * - إفراغ الثلاثة يؤرشف التحليل فقط إن لم يبق فيه أي محتوى طبي آخر. حذف الجلسة لا يحذف تحاليلها.
     * داخل معاملة الحفظ وبعد قفل المريض والتحاليل المرتبطة (lockAsSeen)، فالرفض يلغي الحفظ كله.
     */
    private function saveLabs(Infusion $infusion, array $results, string $date, ?string $savedDate): void
    {
        $tests = LabTest::whereIn('code', Infusion::LAB_CODES)->get()->keyBy('code');
        $codes = $tests->mapWithKeys(fn (LabTest $test) => [$test->id => $test->code]);
        $linked = $infusion->exists ? LabPanel::with('results')->where('infusion_id', $infusion->id)->orderBy('id')->get() : new EloquentCollection;
        $managed = fn (?LabPanel $panel) => $panel === null ? [] : $panel->results->filter(fn ($row) => $codes->has($row->test_id))
            ->mapWithKeys(fn ($row) => [$codes[$row->test_id] => round((float) $row->numeric_value, 3)])->sortKeys()->all();
        $wanted = collect($results)->mapWithKeys(fn (array $row) => [$row['code'] => round((float) $row['value'], 3)])->sortKeys()->all();

        $seenPanels = Infusion::dayPanels($linked, $savedDate ?? $date);
        $panel = $seenPanels->count() === 1 ? $seenPanels->first() : null;
        $seen = $managed($panel);

        if ($savedDate !== null && $savedDate !== $date) {
            $target = Infusion::dayPanels($linked, $date);
            if ($panel !== null) {
                // تحليل اليوم ينتقل مع الجلسة فقط إن كان كله قيم الجلسة الثلاث: لا تُنقل نتائج أو بيانات طبية أخرى إلى تاريخ لم يقصده أحد
                if ($this->hasOtherContent($panel, $codes) || $target->isNotEmpty()) {
                    throw ValidationException::withMessages(['infusion_date' => __('infusions.labs_move', ['date' => $savedDate])]);
                }
                $panel->update(['panel_date' => $date]);
            } else {
                if ($wanted === $seen) {
                    return;
                }
                // تحليل مرتبط في التاريخ الجديد لم يُعرض للمستخدم: لا تُكتب فيه قيم الجلسة، ولو خلا من WBC وALC وANC
                if ($target->isNotEmpty()) {
                    throw ValidationException::withMessages(['lab_results' => __('infusions.labs_unseen', ['date' => $date])]);
                }
            }
        } elseif ($seenPanels->count() > 1) {
            if ($wanted !== []) {
                throw ValidationException::withMessages(['lab_results' => __('infusions.labs_ambiguous')]);
            }

            return;
        }

        if ($wanted === $seen) {
            return;
        }
        if ($panel === null) {
            $panel = LabPanel::create(['patient_id' => $infusion->patient_id, 'context' => 'infusion', 'infusion_id' => $infusion->id, 'panel_date' => $date]);
        }

        $others = $panel->results->reject(fn ($row) => $codes->has($row->test_id))->map(fn ($row) => $row->only($row->getFillable()))->values()->all();
        $panel->replaceList('results', [...$others, ...LabValues::rows($results, $tests)]);

        if ($results === [] && ! $this->hasOtherContent($panel, $codes)) {
            $panel->delete();
        }
    }

    /** محتوى طبي في التحليل غير WBC وALC وANC: نتائج أخرى، أو التفسير، أو التحاليل الأخرى، أو العدوى الحديثة وتفاصيلها، أو العلاج */
    private function hasOtherContent(LabPanel $panel, Collection $codes): bool
    {
        return $panel->results()->whereNotIn('test_id', $codes->keys())->exists()
            || filled($panel->interpretation) || filled($panel->other_tests)
            || $panel->recent_infection !== null || filled($panel->recent_infection_details) || $panel->treatment_id !== null;
    }

    private function conflict(string $reason, string $message): HttpResponseException
    {
        return new HttpResponseException(response()->json(['message' => $message, 'reason' => $reason], 409));
    }
}
