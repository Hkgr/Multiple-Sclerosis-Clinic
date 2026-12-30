<?php

namespace App\Http\Controllers\Api;

use App\Enums\Permission;
use App\Http\Controllers\Controller;
use App\Http\Requests\DiagnosisRequest;
use App\Http\Requests\FormRules;
use App\Http\Requests\HistoryRequest;
use App\Http\Requests\PatientRequest;
use App\Http\Resources\PatientListResource;
use App\Http\Resources\PatientResource;
use App\Models\AuditLog;
use App\Models\Diagnosis;
use App\Models\DiseaseHistory;
use App\Models\Patient;
use App\Services\AlertService;
use App\Services\PatientSummary;
use App\Support\ArabicText;
use App\Support\Clinic;
use App\Support\Digits;
use App\Support\Idempotency;
use App\Support\PatientExport;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

class PatientController extends Controller
{
    private const LISTS = ['comorbidities', 'allergies', 'medications'];

    public function __construct(private AlertService $alerts) {}

    public function index(Request $request): AnonymousResourceCollection
    {
        $filters = $request->validate([...self::filterRules(), 'per_page' => ['nullable', 'integer', 'between:1,100']]);

        return PatientListResource::collection($this->listQuery($request, $filters)->paginate($filters['per_page'] ?? 25)->withQueryString());
    }

    /**
     * القائمة نفسها ملف CSV: الفلاتر نفسها، والأعمدة الظاهرة فقط، والرقم الوطني مخفي.
     * يُسجَّل في سجل العمليات دون نص البحث (قد يكون اسماً أو بداية رقم وطني).
     */
    public function export(Request $request): StreamedResponse
    {
        $filters = $request->validate([
            ...self::filterRules(),
            'columns' => ['nullable', 'array'],
            'columns.*' => ['string', Rule::in(PatientExport::COLUMNS)],
        ]);
        $columns = $filters['columns'] ?? PatientExport::COLUMNS;
        $query = $this->listQuery($request, $filters);

        AuditLog::record('export', new Patient, null, [
            ...Arr::except($filters, ['search', 'columns']),
            'searched' => filled($filters['search'] ?? null),
            'columns' => array_values($columns),
            'rows' => (clone $query)->count(),
        ]);

        return PatientExport::csv($query, $columns, 'patients-'.Clinic::today()->toDateString().'.csv');
    }

    private static function filterRules(): array
    {
        return [
            'search' => ['nullable', 'string', 'max:150'],
            'hospital_id' => ['nullable', 'integer'],
            'diagnosis' => ['nullable', FormRules::lookup('diagnosis')],
            'follow_up_status' => ['nullable', FormRules::lookup('follow_up_status')],
            'deleted' => ['nullable', 'boolean'],
        ];
    }

    /** البحث والفلاتر، مشتركة بين القائمة والتصدير */
    private function listQuery(Request $request, array $filters): Builder
    {
        $query = Patient::with('currentDiagnosis')->latest('registration_date')->latest('id');

        if ($request->boolean('deleted')) {
            Gate::authorize(Permission::DeletePatients->value);
            $query->onlyTrashed();
        }

        // كل كلمة يجب أن توجد في الاسم، أو يبدأ بها الرقم الوطني أو الهاتف، أو تكون رمز المريض MS-0142
        foreach (preg_split('/\s+/u', Digits::toAscii($filters['search'] ?? ''), -1, PREG_SPLIT_NO_EMPTY) as $word) {
            $id = preg_match('/^MS-?(\d{1,18})$/i', $word, $match) ? (int) $match[1] : null;
            $word = addcslashes($word, '%_\\');
            $query->where(fn ($q) => $q
                ->whereRaw(ArabicText::sqlNormalize('full_name').' LIKE ?', ['%'.ArabicText::normalize($word).'%'])
                ->orWhere('national_id', 'like', "$word%")
                ->orWhere('phone', 'like', "$word%")
                ->orWhere('relative_phone', 'like', "$word%")
                ->when($id, fn ($q) => $q->orWhere('id', $id)));
        }

        foreach (['hospital_id', 'follow_up_status'] as $column) {
            $query->when($filters[$column] ?? null, fn ($q, $value) => $q->where($column, $value));
        }

        $query->when($filters['diagnosis'] ?? null, fn ($q, $value) => $q->whereRelation('currentDiagnosis', 'diagnosis', $value));

        return $query;
    }

    public function show(Patient $patient): PatientResource
    {
        AuditLog::record('view', $patient);

        return new PatientResource($patient);
    }

    /**
     * الملخص السريري (القسم 0). لا يُسجَّل كعرض مستقل، كبقية أقسام الملف (التقييمات والفحوص والمرفقات):
     * فتح الملف نفسه (show) هو ما يُسجَّل.
     */
    public function summary(Patient $patient, PatientSummary $summary): JsonResponse
    {
        return response()->json(['data' => $summary->for($patient)]);
    }

    /** بطاقة المريض للطباعة أو الحفظ PDF: الملف نفسه، والرقم الوطني مخفي (آخر 3 فقط)، ويُسجَّل كطباعة */
    public function card(Request $request, Patient $patient): JsonResponse
    {
        AuditLog::record('print', $patient);

        $data = (new PatientResource($patient))->resolve($request);
        unset($data['national_id']);

        return response()->json(['data' => [...$data, 'national_id_tail' => $patient->nationalIdTail()]]);
    }

    /**
     * المريض وقوائمه وتشخيصه وتاريخ مرضه وفحوصه في معاملة واحدة: أي خطأ لا يترك شيئاً محفوظاً.
     * التقييم الأساسي والمرفقات طلبات مستقلة بعد الحفظ.
     */
    public function store(PatientRequest $request): JsonResponse
    {
        $data = $request->validated();

        try {
            $response = Idempotency::create($request, 'patients', function () use ($data) {
                $patient = Patient::create(Arr::except($data, [...self::LISTS, 'diagnosis', 'history', 'diagnostic_tests']));
                $this->saveLists($patient, $data);
                $this->saveDiagnosis(new Diagnosis(['patient_id' => $patient->id, 'is_current' => true]), $data['diagnosis']);

                if (! empty($data['history'])) {
                    $this->saveHistory($patient, $data['history']);
                }

                $patient->diagnosticTests()->createMany($data['diagnostic_tests'] ?? []);

                return $patient;
            });
        } catch (UniqueConstraintViolationException $exception) {
            // طلبان بالرقم الوطني نفسه في اللحظة نفسها: الثاني يرفضه القيد، ويأخذ رسالة التكرار المعتادة
            throw_unless(str_contains($exception->getMessage(), 'uq_patients_national_id'), $exception);
            $existing = Patient::withTrashed()->where('national_id', $data['national_id'])->first() ?? throw $exception;

            throw ValidationException::withMessages(['national_id' => __(
                $existing->trashed() ? 'validation.national_id_deleted' : 'validation.national_id_taken', ['code' => $existing->code]
            )]);
        }

        $this->alerts->refreshPatient($response->getData()->data->id);

        return $response;
    }

    public function update(PatientRequest $request, Patient $patient): PatientResource
    {
        $data = $request->validated();

        DB::transaction(function () use ($request, $patient, $data) {
            $locked = Patient::lockForUpdate()->findOrFail($patient->id);
            // بعد القفل: حمل سُجّل بعد التحقق من الطلب يمنع تصحيح الجنس إلى ذكر (إنشاء الحمل يقفل المريضة أيضاً)
            if ($data['sex'] !== 'female' && DB::table('pregnancies')->where('patient_id', $locked->id)->exists()) {
                throw ValidationException::withMessages(['sex' => __('validation.has_pregnancies')]);
            }
            $data['reproductive_status'] = $this->reproductiveStatusToSave($request, $locked, $data);
            $locked->update(Arr::except($data, [...self::LISTS, 'reproductive_revision', 'clear_reproductive_status']));
            $this->saveLists($locked, $data);
        });
        $this->alerts->refreshPatient($patient->id);

        return new PatientResource($patient->fresh());
    }

    public function updateHistory(HistoryRequest $request, Patient $patient): PatientResource
    {
        DB::transaction(fn () => $this->saveHistory($patient, $request->validated()));

        return new PatientResource($patient->fresh());
    }

    /**
     * تشخيص جديد: يبقى القديم في السجل ويصبح غير حالي.
     * إعادة الطلب نفسه (Idempotency-Key نفسه) بعد انقطاع الاتصال تعيد الملف ولا تسجّل التشخيص مرتين.
     */
    public function storeDiagnosis(DiagnosisRequest $request, Patient $patient): JsonResponse
    {
        return Idempotency::create($request, 'diagnoses', function () use ($request, $patient) {
            Patient::lockForUpdate()->findOrFail($patient->id); // طلبان معاً لا ينتجان تشخيصين حاليين
            $patient->currentDiagnosis()->first()?->update(['is_current' => false]);
            $diagnosis = new Diagnosis(['patient_id' => $patient->id, 'is_current' => true]);
            $this->saveDiagnosis($diagnosis, $request->validated());

            return $diagnosis;
        });
    }

    /**
     * تصحيح خطأ إدخال في تشخيص موجود. تغيّر التشخيص نفسه يكون بـ storeDiagnosis.
     * تزامن متفائل: الطلب يحمل بصمة النسخة التي رآها الطبيب. إن عدّل غيره التشخيص بعدها،
     * أو سجّل تشخيصاً حالياً جديداً، يُرفض التصحيح (409) ولا يُكتب فوق ما لم يره.
     * القفل على المريض نفسه الذي يأخذه storeDiagnosis، فالتصحيح والتشخيص الجديد لا يتداخلان.
     */
    public function updateDiagnosis(DiagnosisRequest $request, Patient $patient, Diagnosis $diagnosis): PatientResource|JsonResponse
    {
        $data = $request->validated();

        $saved = DB::transaction(function () use ($patient, $diagnosis, $data) {
            Patient::lockForUpdate()->findOrFail($patient->id);
            $latest = Diagnosis::lockForUpdate()->findOrFail($diagnosis->id);

            if (! hash_equals($latest->revision(), $data['revision'])) {
                return false;
            }

            $this->saveDiagnosis($latest, Arr::except($data, 'revision'));

            return true;
        });

        if (! $saved) {
            return response()->json([
                'message' => __('validation.diagnosis_changed'),
                'reason' => 'diagnosis_changed',
            ], 409);
        }

        return new PatientResource($patient->fresh());
    }

    public function destroy(Patient $patient): Response
    {
        $patient->delete();
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    public function restore(Patient $patient): PatientResource
    {
        $patient->restore();
        $this->alerts->refreshPatient($patient->id);

        return new PatientResource($patient->fresh());
    }

    /**
     * الحالة الإنجابية بعد هذا الطلب، بعد قفل المريضة. التغيير الفعلي النهائي يُحسب أولاً، ومنه المسح الضمني
     * حين يُصحَّح الجنس إلى ذكر. تبويب الحمل يعدّلها أيضاً، فلا يكتب هذا النموذج فوق ما عدّله غيره:
     * - لم تتغير (لم تُرسل، أو أُرسلت بالقيمة المحفوظة الآن): تبقى، ولا تحتاج بصمة ولا صلاحية.
     * - تغيّرت: تحتاج clinical.manage (كمسار الحالة الإنجابية نفسه)، وإلا 403،
     *   وبصمتها كما رآها المستخدم (Patient::reproductiveRevision)، وإلا 409. ولا يُكتب شيء من الطلب.
     * - مسحها بتصحيح الجنس يحتاج أيضاً تأكيداً صريحاً (clear_reproductive_status)، وإلا 422.
     */
    private function reproductiveStatusToSave(Request $request, Patient $locked, array $data): ?string
    {
        $stored = $locked->reproductive_status;
        $final = $data['sex'] !== 'female' ? null : (array_key_exists('reproductive_status', $data) ? $data['reproductive_status'] : $stored);

        if ($final === $stored) {
            return $stored;
        }

        if (! $request->user()->hasPermission(Permission::ManageClinical)) {
            throw new HttpResponseException(response()->json([
                'message' => __('validation.reproductive_status_forbidden'),
                'reason' => 'reproductive_status_forbidden',
            ], 403));
        }

        if (! hash_equals($locked->reproductiveRevision(), (string) ($data['reproductive_revision'] ?? ''))) {
            throw new HttpResponseException(response()->json([
                'message' => __('validation.reproductive_status_changed'),
                'reason' => 'reproductive_status_changed',
            ], 409));
        }

        if ($data['sex'] !== 'female' && ! filter_var($data['clear_reproductive_status'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
            throw ValidationException::withMessages(['reproductive_status' => __('validation.reproductive_clear_unconfirmed')]);
        }

        return $final;
    }

    private function saveLists(Patient $patient, array $data): void
    {
        $patient->replaceList('comorbidities', $data['comorbidities'] ?? []);
        $patient->syncRecords('allergies', $data['allergies'] ?? []);
        $patient->syncRecords('medications', $data['medications'] ?? []);
    }

    private function saveHistory(Patient $patient, array $data): void
    {
        $history = DiseaseHistory::updateOrCreate(['patient_id' => $patient->id], Arr::except($data, 'symptoms'));
        $history->replaceList('symptoms', $data['symptoms'] ?? []);
    }

    private function saveDiagnosis(Diagnosis $diagnosis, array $data): void
    {
        // العمود لا يقبل NULL، وقيمته الافتراضية day
        $data['diagnosis_date_precision'] ??= 'day';
        $findings = $data['findings'] ?? [];

        // هوية الأساس: الفئة + الرمز. سطر يصل دون مفتاح details يحتفظ بتفاصيله المحفوظة؛
        // details: null صريحة هي ما يمسحها. فلا تضيع التفاصيل لأن الواجهة لم تعرضها.
        if ($diagnosis->exists) {
            $stored = $diagnosis->findings()->get()->keyBy(fn ($row) => "$row->category:$row->code");
            $findings = array_map(fn (array $row) => array_key_exists('details', $row)
                ? $row
                : [...$row, 'details' => $stored->get("{$row['category']}:{$row['code']}")?->details], $findings);
        }

        $diagnosis->fill(Arr::except($data, 'findings'))->save();
        $diagnosis->replaceList('findings', $findings);
    }
}
