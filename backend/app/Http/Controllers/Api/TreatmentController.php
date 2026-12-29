<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\TreatmentRequest;
use App\Http\Resources\TreatmentResource;
use App\Models\AuditLog;
use App\Models\Patient;
use App\Models\Treatment;
use App\Services\AlertService;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * 3.1 العلاج المعدِّل لسير المرض و3.2 ملف Rituximab (docs/api/treatments.md).
 * كل كتابة تقفل المريض أولاً (كما في الزيارات والمواعيد والتسريبات)، فتتتابع كتابات المريض الواحد،
 * والتعديل والحذف بالبصمة التي رآها المستخدم (revision).
 */
class TreatmentController extends Controller
{
    /** حقول ملف Rituximab (3.2) كما في TreatmentRequest */
    private const RITUXIMAB = ['target_disease', 'previous_treatment_id', 'weight_at_start_kg', 'start_reason', 'initial_regimen', 'initial_regimen_other', 'hbv_prophylaxis'];

    public function __construct(private AlertService $alerts) {}

    /** الحالي أولاً، ثم الأحدث بدءاً. كل علاج ببصمته وعدد تسريباته، من نسخة واحدة، دون استعلام لكل علاج */
    public function index(Patient $patient): JsonResponse
    {
        return response()->json(['data' => TreatmentResource::snapshot($patient->id)]);
    }

    public function show(Patient $patient, Treatment $treatment): TreatmentResource
    {
        AuditLog::record('view', $treatment);

        return new TreatmentResource($treatment);
    }

    /** إعادة الطلب نفسه (المفتاح نفسه) بعد انقطاع الاتصال تعيد العلاج نفسه: لا علاج ثانٍ، ولا رفض «علاج حالي مكرر» */
    public function store(TreatmentRequest $request, Patient $patient): JsonResponse
    {
        $data = $request->validated();
        $response = Idempotency::create($request, 'treatments', fn () => $this->write(new Treatment(['patient_id' => $patient->id]), $data));
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    /** تحديث كامل (ومنه الإيقاف) بالبصمة التي رآها الطبيب: نسخة قديمة تُرفض 409 treatment_changed دون أي كتابة */
    public function update(TreatmentRequest $request, Patient $patient, Treatment $treatment): TreatmentResource
    {
        $data = $request->validated();
        $treatment = DB::transaction(fn () => $this->write($this->lockAsSeen($treatment, $data['revision']), Arr::except($data, 'revision')));
        $this->alerts->refreshPatient($treatment->patient_id);

        return new TreatmentResource($treatment);
    }

    /**
     * حذف منطقي بالبصمة التي رآها المستخدم في نافذة التأكيد. علاج له تسريبات قائمة: 409 treatment_has_infusions.
     * لا يُحذف معه شيء آخر: تبقى الزيارات وملفات Rituximab التي تشير إليه، ويبقى اسمه فيها.
     */
    public function destroy(Request $request, Patient $patient, Treatment $treatment): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];

        DB::transaction(function () use ($treatment, $revision) {
            $locked = $this->lockAsSeen($treatment, $revision);
            if ($locked->infusions()->exists()) {
                throw new HttpResponseException(response()->json([
                    'message' => __('visits.treatment_has_infusions'),
                    'reason' => 'treatment_has_infusions',
                ], 409));
            }
            $locked->delete();
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /**
     * المريض أولاً، ثم العلاج (404 إن حُذف منذ فُتح)، ثم تُقارن البصمة بما هو محفوظ الآن بعد القفل.
     * تسجيل التسريبة يقفل المريض أيضاً، فلا تُضاف تسريبة بين المقارنة والكتابة.
     */
    private function lockAsSeen(Treatment $treatment, string $revision): Treatment
    {
        abort_unless(Patient::lockForUpdate()->find($treatment->patient_id), 404);
        $locked = Treatment::lockForUpdate()->find($treatment->id);
        abort_unless($locked, 404);

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json([
                'message' => __('visits.treatment_changed'),
                'reason' => 'treatment_changed',
            ], 409));
        }

        return $locked;
    }

    /**
     * داخل معاملة، بعد قفل المريض: فحوص الطلب تُعاد هنا على ما هو محفوظ الآن، لأن طلباً متزامناً ربما مرّ منها قبل لحظة
     * (العلاج الحالي نفسه من محطتين، أو تسريبة سُجّلت، أو علاج سابق حُذف). أي رفض يلغي المعاملة كلها.
     */
    private function write(Treatment $treatment, array $data): Treatment
    {
        abort_unless(Patient::lockForUpdate()->find($treatment->patient_id), 404);

        if ((bool) $data['is_current']) {
            $same = Treatment::where(['patient_id' => $treatment->patient_id, 'is_current' => true, 'medication_id' => $data['medication_id']])
                ->where('medication_other', $data['medication_other'] ?? null)->whereKeyNot($treatment->id)->exists();
            if ($same) {
                throw ValidationException::withMessages(['medication_id' => __('validation.same_treatment')]);
            }
        }

        if ($treatment->exists && $treatment->medication_id !== (int) $data['medication_id'] && $treatment->infusions()->withTrashed()->exists()) {
            throw ValidationException::withMessages(['medication_id' => __('validation.medication_has_infusions')]);
        }

        $previous = isset($data['rituximab']['previous_treatment_id']) ? (int) $data['rituximab']['previous_treatment_id'] : null;
        $kept = $treatment->exists ? $treatment->rituximab()->value('previous_treatment_id') : null;
        if ($previous !== null && $previous !== $kept && ! Treatment::where('patient_id', $treatment->patient_id)->whereKey($previous)->whereKeyNot($treatment->id)->exists()) {
            throw ValidationException::withMessages(['rituximab.previous_treatment_id' => __('validation.exists', ['attribute' => __('validation.attributes.rituximab.previous_treatment_id')])]);
        }

        $treatment->fill(Arr::except($data, 'rituximab'))->save();
        $profile = $treatment->rituximab()->first();

        if (empty($data['rituximab'])) {
            $profile?->delete();
        } else {
            ($profile ?? $treatment->rituximab()->make(['patient_id' => $treatment->patient_id]))->fill(Arr::only($data['rituximab'], self::RITUXIMAB))->save();
        }

        return $treatment;
    }
}
