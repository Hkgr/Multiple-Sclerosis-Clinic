<?php

namespace App\Support;

use App\Http\Resources\AppointmentResource;
use App\Http\Resources\AssessmentResource;
use App\Http\Resources\AttachmentResource;
use App\Http\Resources\DiagnosticTestResource;
use App\Http\Resources\InfusionResource;
use App\Http\Resources\LabPanelResource;
use App\Http\Resources\PatientResource;
use App\Http\Resources\PregnancyResource;
use App\Http\Resources\RelapseResource;
use App\Http\Resources\TreatmentResource;
use App\Http\Resources\VisitResource;
use App\Models\Appointment;
use App\Models\Attachment;
use App\Models\Diagnosis;
use App\Models\DiagnosticTest;
use App\Models\IdempotencyKey;
use App\Models\Infusion;
use App\Models\LabPanel;
use App\Models\NeuroAssessment;
use App\Models\Patient;
use App\Models\Pregnancy;
use App\Models\Relapse;
use App\Models\Treatment;
use App\Models\Visit;
use Closure;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * طلبات الإنشاء التي قد تُعاد بعد انقطاع الاتصال: المريض والتقييم الأساسي والمرفق والتحاليل والحمل والتشخيص الجديد والفحص التشخيصي والموعد
 * والزيارة والعلاج الدوائي وجلسة التسريب والانتكاسة.
 *
 * المتصفح يرسل Idempotency-Key ثابتاً للمحاولة نفسها. إن وصل الطلب الأول وحُفظ، فإعادته
 * بالمفتاح نفسه تعيد السجل نفسه (Idempotent-Replayed: true) ولا تُنشئ نسخة ثانية.
 * المفتاح يُحفظ في معاملة السجل نفسها، فلا يوجد مفتاح بلا سجل ولا سجل بلا مفتاح.
 */
class Idempotency
{
    public const HEADER = 'Idempotency-Key';

    public const REPLAYED_HEADER = 'Idempotent-Replayed';

    /** النوع => [النموذج، المورد] */
    private const TYPES = [
        'patients' => [Patient::class, PatientResource::class],
        'assessments' => [NeuroAssessment::class, AssessmentResource::class],
        'attachments' => [Attachment::class, AttachmentResource::class],
        'labs' => [LabPanel::class, LabPanelResource::class],
        'pregnancies' => [Pregnancy::class, PregnancyResource::class],
        'diagnoses' => [Diagnosis::class, PatientResource::class],
        'diagnostic-tests' => [DiagnosticTest::class, DiagnosticTestResource::class],
        'appointments' => [Appointment::class, AppointmentResource::class],
        'visits' => [Visit::class, VisitResource::class],
        'treatments' => [Treatment::class, TreatmentResource::class],
        'infusions' => [Infusion::class, InfusionResource::class],
        'relapses' => [Relapse::class, RelapseResource::class],
    ];

    /** أنواع يُعاد فيها السجل المالك لا السجل المُنشأ: التشخيص الجديد يُعيد ملف المريض كاملاً */
    private const PRESENT = ['diagnoses' => 'patient'];

    private const ATTRIBUTE = 'idempotency';

    /** من الـ middleware قبل التحقق من البيانات: طلب أُنجز سابقاً يُعاد جوابه كما هو. */
    public static function replay(Request $request, string $type): ?JsonResponse
    {
        $key = $request->header(self::HEADER);

        if ($key === null || $request->user() === null) {
            return null;
        }

        if (! preg_match('/^[A-Za-z0-9_-]{16,100}$/', $key)) {
            throw ValidationException::withMessages(['idempotency_key' => __('validation.idempotency_key')]);
        }

        $context = [
            'type' => $type,
            'scope' => self::scope($request, $type),
            'key' => $key,
            'hash' => self::hash($request),
        ];
        $request->attributes->set(self::ATTRIBUTE, $context);

        $done = self::find($request, $context);

        return $done ? self::respond($type, $done, replayed: true) : null;
    }

    /**
     * بعد رفض الطلب في التحقق: ربما أُنجز الطلب نفسه بالمفتاح نفسه في طلب متزامن
     * بعد فحص replay() وقبل التحقق (مثلاً «الرقم الوطني مستخدم» لأن المحاولة نفسها حفظته للتو).
     * النتيجة الحقيقية لهذه المحاولة هي السجل المحفوظ، لا خطأ التحقق.
     */
    public static function replayAfterRejection(Request $request, string $type): ?JsonResponse
    {
        $context = $request->attributes->get(self::ATTRIBUTE);

        if ($context === null) {
            return null;
        }

        try {
            $done = self::find($request, $context);
        } catch (ValidationException) {
            return null;
        }

        return $done ? self::respond($type, $done, replayed: true) : null;
    }

    /**
     * ينشئ السجل في معاملة واحدة مع مفتاحه.
     * طلبان متزامنان بالمفتاح نفسه: الثاني ينتظر قفل المفتاح، ثم يأخذ سجل الأول.
     *
     * @param  Closure(): Model  $create
     */
    public static function create(Request $request, string $type, Closure $create): JsonResponse
    {
        $context = $request->attributes->get(self::ATTRIBUTE);

        if ($context === null) {
            return self::respond($type, DB::transaction($create)->getKey());
        }

        try {
            $model = DB::transaction(function () use ($request, $context, $create) {
                $row = IdempotencyKey::create([
                    'user_id' => $request->user()->id,
                    'scope' => $context['scope'],
                    'idempotency_key' => $context['key'],
                    'request_hash' => $context['hash'],
                    'resource_type' => $context['type'],
                ]);
                $model = $create();
                $row->update(['resource_id' => $model->getKey()]);

                return $model;
            });
        } catch (UniqueConstraintViolationException $exception) {
            $done = str_contains($exception->getMessage(), 'uq_idempotency_key') ? self::find($request, $context) : null;

            if ($done === null) {
                throw $exception;
            }

            return self::respond($type, $done, replayed: true);
        }

        return self::respond($type, $model->getKey());
    }

    private static function find(Request $request, array $context): ?int
    {
        $row = IdempotencyKey::where([
            'user_id' => $request->user()->id,
            'scope' => $context['scope'],
            'idempotency_key' => $context['key'],
        ])->first();

        if ($row === null) {
            return null;
        }

        // المفتاح نفسه لبيانات مختلفة: خطأ في الواجهة، ولا يُعاد سجل لا يطابق ما أُرسل
        if (! hash_equals($row->request_hash, $context['hash'])) {
            throw ValidationException::withMessages(['idempotency_key' => __('validation.idempotency_mismatch')]);
        }

        return $row->resource_id;
    }

    /**
     * السجل الذي أنشأته المحاولة. إن حُذف بعد ذلك فلا يُعاد كأنه أُنشئ للتو، ولا يُنشأ من جديد:
     * 409 يقول ما حدث فعلاً، والقرار (استعادة أو تسجيل جديد) للمستخدم.
     */
    private static function respond(string $type, int $id, bool $replayed = false): JsonResponse
    {
        [$model, $resource] = self::TYPES[$type];
        $softDeletes = in_array(SoftDeletes::class, class_uses_recursive($model), true);
        $record = ($softDeletes ? $model::withTrashed() : $model::query())->find($id);

        if ($record === null || ($softDeletes && $record->trashed())) {
            return response()->json(['message' => __('validation.idempotency_deleted'), 'reason' => 'deleted'], 409)
                ->header(self::REPLAYED_HEADER, 'true');
        }

        if (isset(self::PRESENT[$type])) {
            $record = $record->{self::PRESENT[$type]};
        }

        // الموعد يُعرض بملخص مريضه (EDSS والعلاج والتسريب)، ومريض حُذف بعد الحجز لا يُعاد موعده كأنه محفوظ للتو
        if ($record instanceof Appointment && ($record = AppointmentSummary::one($record)) === null) {
            return response()->json(['message' => __('validation.idempotency_deleted'), 'reason' => 'deleted'], 409)
                ->header(self::REPLAYED_HEADER, 'true');
        }

        $response = (new $resource($record))->response()->setStatusCode(201);

        return $replayed ? $response->header(self::REPLAYED_HEADER, 'true') : $response;
    }

    /** المريض جزء من النطاق: المفتاح نفسه لمريضين مختلفين طلبان مختلفان */
    private static function scope(Request $request, string $type): string
    {
        $patient = $request->route('patient');

        return $patient ? $type.':'.($patient instanceof Model ? $patient->getKey() : $patient) : $type;
    }

    /** بصمة المحتوى: الحقول مرتبة، والملف بمحتواه لا باسمه المؤقت */
    private static function hash(Request $request): string
    {
        $files = $request->allFiles();
        $fields = Arr::sortRecursive($request->except(array_keys($files)));
        $fileHashes = collect(Arr::dot($files))
            ->map(fn ($file) => hash_file('sha256', $file->getRealPath()).':'.$file->getClientOriginalName())
            ->sortKeys()->all();

        return hash('sha256', json_encode([$fields, $fileHashes], JSON_UNESCAPED_UNICODE));
    }
}
