<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\FormRules;
use App\Http\Requests\PregnancyRequest;
use App\Http\Resources\PregnancyResource;
use App\Models\Patient;
use App\Models\Pregnancy;
use App\Models\Treatment;
use App\Services\AlertService;
use App\Support\Idempotency;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * 2.3 الحمل والحالة الإنجابية. كل كتابة تقفل المريضة أولاً (كبقية كتابات ملفها، وحذف العلاج يقفلها أيضاً)،
 * ثم تعيد بعد القفل ما قد يتغير بين التحقق والكتابة: حمل مستمر واحد، وارتباط علاج غير محذوف.
 * التعديل والحذف والحالة الإنجابية بالبصمة التي رآها المستخدم: نسخة قديمة تُرفض 409 دون أي كتابة.
 */
class PregnancyController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    public function index(Patient $patient): AnonymousResourceCollection
    {
        return PregnancyResource::collection($patient->pregnancies()->with('treatment.medication')->latest('pregnancy_start_date')->latest('id')->get());
    }

    public function show(Patient $patient, Pregnancy $pregnancy): PregnancyResource
    {
        return new PregnancyResource($pregnancy);
    }

    public function store(PregnancyRequest $request, Patient $patient): JsonResponse
    {
        $response = Idempotency::create($request, 'pregnancies', function () use ($patient, $request) {
            $this->ensureFemale($this->lockPatient($patient->id), 'patient', 'pregnancy_female');
            $pregnancy = new Pregnancy(['patient_id' => $patient->id]);
            $this->ensureConsistent($pregnancy, $request->validated());
            $pregnancy->fill($request->validated())->save();

            return $pregnancy;
        });
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    /** تحديث كامل بالبصمة التي رآها المستخدم */
    public function update(PregnancyRequest $request, Patient $patient, Pregnancy $pregnancy): PregnancyResource
    {
        $saved = DB::transaction(function () use ($request, $pregnancy) {
            $locked = $this->lockAsSeen($pregnancy, $request->validated('revision'));
            $data = Arr::except($request->validated(), 'revision');
            $this->ensureConsistent($locked, $data);
            $locked->update($data);

            // ما كُتب نفسه، يُقرأ والقفل قائم: البيانات المعادة وبصمتها من النسخة نفسها
            return $locked->fresh();
        });
        $this->alerts->refreshPatient($patient->id);

        return new PregnancyResource($saved);
    }

    /** حذف مؤرشف بالبصمة التي رآها المستخدم */
    public function destroy(Request $request, Patient $patient, Pregnancy $pregnancy): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];
        DB::transaction(fn () => $this->lockAsSeen($pregnancy, $revision)->delete());
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /**
     * الحالة الإنجابية الحالية وحدها، بلا إرسال نموذج المريضة كله، وبالبصمة التي رآها المستخدم (Patient::reproductiveRevision).
     * لا تُغيَّر تلقائياً من سجل الحمل: انتهاء حمل لا يغيّرها، والقرار للطبيب.
     */
    public function updateStatus(Request $request, Patient $patient): JsonResponse
    {
        $data = $request->validate([
            'reproductive_status' => ['present', 'nullable', Rule::prohibitedIf($patient->sex !== 'female'), FormRules::lookup('reproductive_status')],
            'revision' => ['required', 'string', 'size:64'],
        ]);

        $saved = DB::transaction(function () use ($patient, $data) {
            $locked = $this->lockPatient($patient->id);
            if ($data['reproductive_status'] !== null) {
                $this->ensureFemale($locked, 'reproductive_status', 'reproductive_female');
            }
            if (! hash_equals($locked->reproductiveRevision(), $data['revision'])) {
                throw self::changed('reproductive_status_changed');
            }
            $locked->update(['reproductive_status' => $data['reproductive_status']]);

            return $locked;
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->json(['data' => [
            'reproductive_status' => $saved->reproductive_status,
            'reproductive_revision' => $saved->reproductiveRevision(),
        ]]);
    }

    private function lockPatient(int $patientId): Patient
    {
        $patient = Patient::lockForUpdate()->find($patientId);
        abort_unless($patient !== null, 404); // مريضة حُذفت

        return $patient;
    }

    /** الجنس بعد القفل: تصحيح متزامن إلى ذكر يُرفض هنا برسالة، لا بخطأ قاعدة */
    private function ensureFemale(Patient $locked, string $field, string $message): void
    {
        if ($locked->sex !== 'female') {
            throw ValidationException::withMessages([$field => __("validation.$message")]);
        }
    }

    /** المريضة، ثم السجل كما هو الآن بعد القفل: حُذف = 404، ونسخة غير التي رآها المستخدم = 409 pregnancy_changed */
    private function lockAsSeen(Pregnancy $pregnancy, string $revision): Pregnancy
    {
        $this->lockPatient($pregnancy->patient_id);
        $locked = Pregnancy::lockForUpdate()->find($pregnancy->id);
        abort_unless($locked !== null && $locked->patient_id === $pregnancy->patient_id, 404);

        if (! hash_equals($locked->revision(), $revision)) {
            throw self::changed('pregnancy_changed');
        }

        return $locked;
    }

    /**
     * بعد قفل المريضة، فلا يمر طلبان متزامنان معاً:
     * - حمل مستمر واحد للمريضة (التحقق في الطلب يسبق القفل، فيُعاد هنا).
     * - ارتباط علاج جديد لعلاج غير محذوف. الارتباط المحفوظ نفسه يبقى ولو حُذف العلاج لاحقاً (سجل تاريخي).
     */
    private function ensureConsistent(Pregnancy $pregnancy, array $data): void
    {
        if (($data['outcome'] ?? null) === Pregnancy::ONGOING
            && Pregnancy::where('patient_id', $pregnancy->patient_id)->where('outcome', Pregnancy::ONGOING)->whereKeyNot($pregnancy->getKey())->exists()) {
            throw ValidationException::withMessages(['outcome' => __('validation.second_ongoing')]);
        }

        $treatment = $data['treatment_id'] ?? null;
        $kept = $pregnancy->exists && (int) $pregnancy->getOriginal('treatment_id') === (int) $treatment;

        if ($treatment !== null && ! $kept && ! Treatment::whereKey($treatment)->where('patient_id', $pregnancy->patient_id)->exists()) {
            throw ValidationException::withMessages(['treatment_id' => __('validation.pregnancy_treatment_unavailable')]);
        }
    }

    private static function changed(string $reason): HttpResponseException
    {
        return new HttpResponseException(response()->json(['message' => __("validation.$reason"), 'reason' => $reason], 409));
    }
}
