<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\LabPanelRequest;
use App\Http\Resources\LabPanelResource;
use App\Models\AuditLog;
use App\Models\Infusion;
use App\Models\LabPanel;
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
 * 2.1 و3.3 و5.3 التحاليل. كل كتابة تقفل المريض أولاً (كبقية كتابات ملفه، وبالترتيب المتبع في InfusionController)،
 * ثم التحليل نفسه. التعديل والحذف بالبصمة التي رآها المستخدم (LabPanel::revision): نسخة قديمة تُرفض 409 lab_changed دون أي كتابة.
 */
class LabPanelController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    /** كل التحاليل مع نتائجها وارتباطاتها، الأحدث أولاً: للسجل وجدول 5.3 والمخططات. بعدد ثابت من الاستعلامات، وبلا بصمة (التفاصيل تحملها) */
    public function index(Patient $patient): JsonResponse
    {
        $panels = $patient->labs()->with(LabPanelResource::RELATIONS)->latest('panel_date')->latest('id')->get();

        return response()->json(['data' => $panels->map(fn (LabPanel $panel) => LabPanelResource::fields($panel))]);
    }

    public function show(Patient $patient, LabPanel $lab): LabPanelResource
    {
        AuditLog::record('view', $lab);

        return new LabPanelResource($lab);
    }

    public function store(LabPanelRequest $request, Patient $patient): JsonResponse
    {
        $response = Idempotency::create($request, 'labs', function () use ($patient, $request) {
            $this->lockPatient($patient->id);

            return $this->save(new LabPanel(['patient_id' => $patient->id]), $request);
        });
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    /** تحديث كامل بالبصمة التي رآها المستخدم */
    public function update(LabPanelRequest $request, Patient $patient, LabPanel $lab): LabPanelResource
    {
        DB::transaction(fn () => $this->save($this->lockAsSeen($lab, $request->validated('revision')), $request));
        $this->alerts->refreshPatient($patient->id);

        return new LabPanelResource($lab);
    }

    /** حذف مؤرشف بالبصمة التي رآها المستخدم. لا يمس جلسة التسريب أو العلاج المرتبطين ولا أي موعد */
    public function destroy(Request $request, Patient $patient, LabPanel $lab): Response
    {
        $revision = $request->validate(['revision' => ['required', 'string', 'size:64']])['revision'];
        DB::transaction(fn () => $this->lockAsSeen($lab, $revision)->delete());
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /**
     * المريض أولاً: تحليل مرتبط بجلسة تسريب جزء من بصمتها (Infusion::revision)، فلا تمر كتابته بين قراءة الجلسة وحساب بصمتها
     * (InfusionResource وLabPanelResource يقرآن تحت قفل مشترك على المريض)، ولا بين قفل الجلسة وتعديلها.
     */
    private function lockPatient(int $patientId): void
    {
        abort_unless(Patient::lockForUpdate()->find($patientId), 404); // مريض حُذف
    }

    /** المريض، ثم التحليل كما هو الآن بعد القفل: حُذف = 404، ونسخة غير التي رآها المستخدم = 409 lab_changed */
    private function lockAsSeen(LabPanel $lab, string $revision): LabPanel
    {
        $this->lockPatient($lab->patient_id);
        $locked = LabPanel::lockForUpdate()->find($lab->id);
        abort_unless($locked !== null && $locked->patient_id === $lab->patient_id, 404);

        if (! hash_equals($locked->revision(), $revision)) {
            throw new HttpResponseException(response()->json(['message' => __('labs.lab_changed'), 'reason' => 'lab_changed'], 409));
        }

        return $locked;
    }

    /** داخل معاملة وبعد قفل المريض */
    private function save(LabPanel $panel, LabPanelRequest $request): LabPanel
    {
        $data = Arr::except($request->validated(), ['results', 'revision']);
        $this->ensureLinks($panel, $data);
        $panel->fill($data)->save();
        $results = $request->results();
        // نتيجة تاريخية لتحليل موقوف لم تُرسل تبقى كما هي (بعد القفل): لا تُحذف بقرار إيقاف الإدخال
        if ($panel->exists) {
            $sent = array_map('intval', array_column($results, 'test_id'));
            foreach ($request->retiredResults($panel) as $kept) {
                if (! in_array((int) $kept->test_id, $sent, true)) {
                    $results[] = $kept->only(['test_id', 'numeric_value', 'qualitative_result', 'text_value']);
                }
            }
        }
        $panel->replaceList('results', $results);

        return $panel;
    }

    /**
     * التحقق في الطلب يُعاد هنا بعد قفل المريض (حذف العلاج أو الجلسة يقفله أيضاً): ارتباط جديد لعلاج أو جلسة المريض نفسه غير محذوفين.
     * الارتباط المحفوظ نفسه يبقى ولو أُرشف ما يشير إليه (سجل تاريخي).
     */
    private function ensureLinks(LabPanel $panel, array $data): void
    {
        foreach (['treatment_id' => Treatment::class, 'infusion_id' => Infusion::class] as $key => $model) {
            $id = $data[$key] ?? null;
            if ($id === null || ($panel->exists && (int) $panel->getOriginal($key) === (int) $id)) {
                continue;
            }
            if (! $model::whereKey($id)->where('patient_id', $panel->patient_id)->exists()) {
                throw ValidationException::withMessages([$key => __('labs.link_unavailable')]);
            }
        }
    }
}
