<?php

namespace App\Http\Resources;

use App\Models\LabPanel;
use App\Models\LabResult;
use App\Models\Patient;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** @mixin LabPanel */
class LabPanelResource extends JsonResource
{
    /** العلاقات التي يعرضها التحليل: النتائج بتحاليلها، والعلاج والجلسة المرتبطان (ولو أُرشفا) */
    public const RELATIONS = ['results.test', 'treatment.medication', 'infusion'];

    /**
     * التحليل ونتائجه وارتباطاته وبصمته من نسخة واحدة (كما في InfusionResource وVisitResource): تُقرأ هنا في معاملة واحدة
     * تحت قفل قراءة مشترك على صف المريض، لا من النموذج الممرَّر. كل كتابة في التحليل أو نتائجه تقفل المريض للكتابة أولاً
     * (LabPanelController، وتحاليل يوم التسريب في InfusionController)، فلا تمر كتابة بين القراءة وحساب البصمة،
     * أياً كان وقت التحويل (بعد الحفظ، أو عند إعادة الرد بمفتاح المحاولة).
     */
    public function toArray(Request $request): array
    {
        return DB::transaction(function () {
            Patient::whereKey($this->resource->patient_id)->sharedLock()->first();
            $panel = LabPanel::with(self::RELATIONS)->find($this->resource->getKey());
            abort_if($panel === null, 404);

            // يُرسل مع التعديل والحذف (LabPanel::revision)
            return [...self::fields($panel), 'revision' => $panel->revision()];
        });
    }

    /** حقول التحليل كما تعرضها القائمة والتفاصيل. العلاقات محمّلة مسبقاً (RELATIONS)، فلا استعلام لكل تحليل */
    public static function fields(LabPanel $panel): array
    {
        $treatment = $panel->treatment;
        $infusion = $panel->infusion;

        return [
            ...Arr::except($panel->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            'results' => $panel->results->sortBy('test.sort_order')->map(fn (LabResult $result) => [
                'code' => $result->test->code,
                'value' => $result->{$result->test->valueColumn()},
            ])->values(),
            // للعرض والرابط فقط: الارتباط نفسه في treatment_id وinfusion_id. «محذوف» = سجل تاريخي
            'treatment' => $treatment ? [
                'id' => $treatment->id,
                'medication_name' => $treatment->medication_other ?? $treatment->medication?->name_en,
                'line_number' => $treatment->line_number,
                'start_date' => $treatment->start_date?->toDateString(),
                'is_current' => (bool) $treatment->is_current,
                'deleted' => $treatment->trashed(),
            ] : null,
            'infusion' => $infusion ? [
                'id' => $infusion->id,
                'infusion_date' => $infusion->infusion_date?->toDateString(),
                'cycle_number' => $infusion->cycle_number,
                'deleted' => $infusion->trashed(),
            ] : null,
        ];
    }
}
