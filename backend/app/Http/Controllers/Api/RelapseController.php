<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\RelapseRequest;
use App\Http\Resources\RelapseResource;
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
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * 5.1 الانتكاسات. كل كتابة في معاملة واحدة: الانتكاسة وقوائمها وتقييمها العصبي المرتبط وسجل التدقيق، أو لا شيء.
 * المريض يُقفل أولاً (كبقية كتابات ملفه، وحذف العلاج يقفله أيضاً)، ثم الانتكاسة، ثم يُعاد بعد القفل ما قد يتغير
 * بين التحقق والكتابة: البصمة، والحذف، وارتباط العلاج. نسخة قديمة = 409 relapse_changed دون أي كتابة.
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

    public function show(Patient $patient, Relapse $relapse): RelapseResource
    {
        return new RelapseResource($relapse);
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

    /** المريض، ثم الانتكاسة كما هي الآن بعد القفل: حُذفت = 404، ونسخة غير التي رآها المستخدم = 409 relapse_changed */
    private function lockAsSeen(Relapse $relapse, string $revision): Relapse
    {
        abort_unless(Patient::lockForUpdate()->find($relapse->patient_id), 404);
        $locked = Relapse::lockForUpdate()->find($relapse->id);
        abort_unless($locked !== null && $locked->patient_id === $relapse->patient_id, 404);
        $locked->load(Relapse::WITH);

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json(['message' => __('validation.relapse_changed'), 'reason' => 'relapse_changed'], 409));
        }

        return $locked;
    }

    /** داخل المعاملة وبعد قفل المريض. أي رفض يلغي المعاملة كلها: لا حفظ جزئي */
    private function write(Relapse $relapse, array $data): Relapse
    {
        $this->ensureTreatmentAvailable($relapse, $data['treatment_id'] ?? null);
        $edss = isset($data['edss_during']) ? (float) $data['edss_during'] : null;

        $relapse->fill(Arr::except($data, [...array_keys(Relapse::LISTS), 'edss_during']))->save();

        foreach (Relapse::LISTS as $list => $key) {
            if (array_key_exists($list, $data)) {
                $relapse->replaceList($list, self::rows($data[$list] ?? []));
            }
        }

        Assessments::saveRelapse($relapse, $edss, $data['assessment_date'] ?? null);

        return $relapse;
    }

    /** قيم القوائم بتمثيل الخادم، فلا تُعدّ القيمة نفسها تغييراً (500 و500.0) ولا يتكرر سطر تدقيق بلا تغيير */
    private static function rows(array $rows): array
    {
        return array_map(fn (array $row) => [
            ...$row,
            ...(array_key_exists('dose_mg_per_day', $row) ? ['dose_mg_per_day' => $row['dose_mg_per_day'] === null ? null : (float) $row['dose_mg_per_day']] : []),
            ...(array_key_exists('duration_days', $row) ? ['duration_days' => $row['duration_days'] === null ? null : (int) $row['duration_days']] : []),
        ], $rows);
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
