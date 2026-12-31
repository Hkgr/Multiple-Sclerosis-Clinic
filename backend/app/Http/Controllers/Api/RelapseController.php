<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\RelapseRequest;
use App\Http\Resources\RelapseResource;
use App\Models\NeuroAssessment;
use App\Models\Patient;
use App\Models\Relapse;
use App\Models\Treatment;
use App\Services\AlertService;
use App\Support\Assessments;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * 5.1 الانتكاسات. كل كتابة في معاملة واحدة: الانتكاسة وقوائمها وتقييمها العصبي المرتبط وسجل التدقيق، أو لا شيء.
 * المريض يُقفل أولاً (كبقية كتابات ملفه، وحذف العلاج يقفله أيضاً)، ثم الانتكاسة وتقييمها العصبي المرتبط، ثم البصمة:
 * نسخة قديمة = 409 relapse_changed دون أي كتابة، قبل أي فحص يعتمد على المحفوظ. بعدها وحدها، على النسخة المقفلة:
 * سلامة ارتباط التقييم، والقيم التاريخية في القوائم، وارتباط العلاج (checkLists وensureTreatmentAvailable).
 * لا استنتاج طبي: «انتكاسة كاذبة» وكل التوصيف قرار الطبيب.
 */
class RelapseController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    /** الأحدث بدءاً أولاً، ثم المعرّف تنازلياً. القوائم والتقييمات محمّلة معاً (لا استعلام لكل انتكاسة) تحت قفل قراءة على المريض */
    public function index(Patient $patient): AnonymousResourceCollection
    {
        $relapses = DB::transaction(function () use ($patient) {
            Patient::whereKey($patient->id)->sharedLock()->first();

            return $patient->relapses()->with(Relapse::WITH)->latest('onset_date')->latest('id')->get();
        });

        return RelapseResource::collection($relapses);
    }

    /** تُقرأ من جديد تحت قفل قراءة على المريض: انتكاسة حُذفت بين ربط المسار والقراءة = 404، لا تُعاد سجلاً نشطاً */
    public function show(Patient $patient, Relapse $relapse): RelapseResource
    {
        $current = DB::transaction(function () use ($relapse) {
            Patient::whereKey($relapse->patient_id)->sharedLock()->first();

            return Relapse::with(Relapse::WITH)->find($relapse->id);
        });
        abort_if($current === null, 404);

        return new RelapseResource($current);
    }

    public function store(RelapseRequest $request, Patient $patient): JsonResponse
    {
        // إعادة المحاولة نفسها (المفتاح والجسم) بعد انقطاع تعيد الانتكاسة نفسها: لا انتكاسة ثانية ولا تقييم مكرر ولا تدقيق مكرر
        $response = Idempotency::create($request, 'relapses', function () use ($patient, $request) {
            abort_unless(Patient::lockForUpdate()->find($patient->id), 404); // مريض حُذف

            return $this->write(new Relapse(['patient_id' => $patient->id]), $request->validated());
        });
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    /** تحديث كامل بالبصمة التي رآها المستخدم */
    public function update(RelapseRequest $request, Patient $patient, Relapse $relapse): RelapseResource
    {
        $saved = DB::transaction(function () use ($request, $relapse) {
            $locked = $this->lockAsSeen($relapse, $request->validated('revision'));
            $this->write($locked, Arr::except($request->validated(), 'revision'));

            // ما كُتب نفسه، يُقرأ والقفل قائم: البيانات المعادة وبصمتها من النسخة نفسها
            return Relapse::with(Relapse::WITH)->find($locked->id);
        });
        $this->alerts->refreshPatient($patient->id);

        return new RelapseResource($saved);
    }

    /** حذف مؤرشف بالبصمة التي رآها المستخدم، ومعه تقييمه العصبي المرتبط. لا يمس تقييمات أخرى ولا الرنين ولا العلاج */
    public function destroy(Request $request, Patient $patient, Relapse $relapse): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];
        DB::transaction(function () use ($relapse, $revision) {
            $locked = $this->lockAsSeen($relapse, $revision);
            $locked->assessment?->delete();
            $locked->delete();
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /**
     * المريض، ثم الانتكاسة وتقييماتها المرتبطة كما هي الآن بعد القفل: حُذفت = 404، ونسخة غير التي رآها المستخدم = 409 relapse_changed.
     * ثم سلامة الارتباط: تقييم واحد على الأكثر، بسياق «انتكاسة»، للمريض نفسه، وغير مرتبط بزيارة أو تسريبة.
     * غير ذلك = 409 relapse_assessment_mismatch دون أي كتابة: لا يُعدَّل ولا يُحذف تقييم يخص مصدراً آخر.
     */
    private function lockAsSeen(Relapse $relapse, string $revision): Relapse
    {
        abort_unless(Patient::lockForUpdate()->find($relapse->patient_id), 404);
        $locked = Relapse::lockForUpdate()->find($relapse->id);
        abort_unless($locked !== null && $locked->patient_id === $relapse->patient_id, 404);
        $linked = NeuroAssessment::where('relapse_id', $locked->id)->orderBy('id')->lockForUpdate()->get();
        $locked->load(Relapse::WITH);

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json(['message' => __('validation.relapse_changed'), 'reason' => 'relapse_changed'], 409));
        }

        $foreign = fn (NeuroAssessment $assessment) => $assessment->context !== 'relapse' || $assessment->visit_id !== null
            || $assessment->infusion_id !== null || $assessment->patient_id !== $locked->patient_id;
        if ($linked->count() > 1 || $linked->contains($foreign)) {
            throw new HttpResponseException(response()->json(['message' => __('validation.relapse_assessment_mismatch'), 'reason' => 'relapse_assessment_mismatch'], 409));
        }

        return $locked->setRelation('assessment', $linked->first());
    }

    /** داخل المعاملة وبعد قفل المريض (والانتكاسة ومقارنة بصمتها عند التعديل). أي رفض يلغي المعاملة كلها: لا حفظ جزئي */
    private function write(Relapse $relapse, array $data): Relapse
    {
        foreach (array_keys(Relapse::LISTS) as $list) {
            if (array_key_exists($list, $data)) {
                $data[$list] = self::rows($data[$list] ?? []);
            }
        }
        $this->ensureTreatmentAvailable($relapse, $data['treatment_id'] ?? null);
        $this->checkLists($relapse, $data);
        $edss = isset($data['edss_during']) ? (float) $data['edss_during'] : null;
        $assessment = $relapse->exists ? $relapse->assessment : null;
        // تاريخ تقييم الانتكاسة كما كان قبل هذا الحفظ: تاريخ التقييم المرتبط لا يُستبدل إلا إن غيّره المستخدم
        $previousDate = $relapse->exists ? $relapse->getRawOriginal('assessment_date') : null;

        $relapse->fill(Arr::except($data, [...array_keys(Relapse::LISTS), 'edss_during']))->save();

        foreach (array_keys(Relapse::LISTS) as $list) {
            if (array_key_exists($list, $data)) {
                $relapse->replaceList($list, $data[$list]);
            }
        }

        Assessments::saveRelapse($relapse, $assessment, $edss, $data['assessment_date'] ?? null, $previousDate === null ? null : substr((string) $previousDate, 0, 10));

        return $relapse;
    }

    /**
     * قواعد القوائم التي تعتمد على المحفوظ، على النسخة المقفلة (القوائم المحمّلة في lockAsSeen، وفارغة للإنشاء):
     * - «لا يوجد» حصري. مزيج محفوظ سابقاً («لا يوجد» مع غيره) يبقى كما هو أو يُنقص منه، ولا يُضاف إليه.
     * - «لا يوجد» بلا جرعة ولا مدة ولا تفاصيل، إلا قيمه المحفوظة نفسها (سجل تاريخي لا يُمحى بصمت ولا يمنع التعديل).
     * - PLEX وIVIG بلا جرعة جديدة بوحدة ملغ/يوم، إلا القيمة المحفوظة نفسها.
     */
    private function checkLists(Relapse $relapse, array $data): void
    {
        $errors = [];
        $stored = fn (string $list) => $relapse->exists ? $relapse->$list : new Collection;

        foreach (['triggers' => 'trigger_factor', 'therapies' => 'therapy'] as $list => $key) {
            $codes = collect($data[$list] ?? [])->pluck($key);
            $before = $stored($list)->pluck($key);
            $kept = $before->contains(Relapse::NONE) && $codes->diff($before)->isEmpty();
            if ($codes->contains(Relapse::NONE) && $codes->count() > 1 && ! $kept) {
                $errors[$list] = __('validation.relapse_none_exclusive');
            }
        }

        $saved = $stored('therapies')->keyBy('therapy');
        foreach ($data['therapies'] ?? [] as $index => $row) {
            $therapy = $row['therapy'];
            $previous = $saved->get($therapy);
            $values = [$row['dose_mg_per_day'] ?? null, $row['duration_days'] ?? null, $row['details'] ?? null];
            if ($therapy === Relapse::NONE && $values !== [null, null, null]
                && $values !== [$previous?->dose_mg_per_day, $previous?->duration_days, $previous?->details]) {
                $errors["therapies.$index.therapy"] = __('validation.relapse_none_details');
            }
            $dose = $values[0];
            if (in_array($therapy, Relapse::NO_DOSE_UNIT, true) && $dose !== null && $dose !== $previous?->dose_mg_per_day) {
                $errors["therapies.$index.dose_mg_per_day"] = __('validation.relapse_dose_unit');
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /** قيم القوائم بتمثيل الخادم، فلا تُعدّ القيمة نفسها تغييراً (500 و500.0) ولا يتكرر سطر تدقيق بلا تغيير */
    private static function rows(array $rows): array
    {
        return array_values(array_map(fn (array $row) => [
            ...$row,
            ...(array_key_exists('dose_mg_per_day', $row) ? ['dose_mg_per_day' => $row['dose_mg_per_day'] === null ? null : (float) $row['dose_mg_per_day']] : []),
            ...(array_key_exists('duration_days', $row) ? ['duration_days' => $row['duration_days'] === null ? null : (int) $row['duration_days']] : []),
        ], $rows));
    }

    /**
     * بعد قفل المريض: الارتباط الجديد لعلاج غير محذوف للمريض نفسه (حذف العلاج يقفل المريض، فلا يمر حذف متزامن).
     * الارتباط المحفوظ نفسه يبقى ولو حُذف العلاج لاحقاً (سجل تاريخي).
     */
    private function ensureTreatmentAvailable(Relapse $relapse, mixed $treatment): void
    {
        $kept = $relapse->exists && (int) $relapse->getOriginal('treatment_id') === (int) $treatment;

        if ($treatment !== null && ! $kept && ! Treatment::whereKey($treatment)->where('patient_id', $relapse->patient_id)->exists()) {
            throw ValidationException::withMessages(['treatment_id' => __('validation.relapse_treatment_unavailable')]);
        }
    }
}
