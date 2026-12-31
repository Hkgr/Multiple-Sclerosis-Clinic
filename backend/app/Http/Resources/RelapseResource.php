<?php

namespace App\Http\Resources;

use App\Models\Patient;
use App\Models\Relapse;
use App\Support\Assessments;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** @mixin Relapse */
class RelapseResource extends JsonResource
{
    /**
     * الانتكاسة وقوائمها وتقييمها وبصمتها من نسخة واحدة. القائمة والتعديل يمرّران نسخة محمّلة بعلاقاتها
     * (تحت قفل المريض)، وإلا تُقرأ هنا في معاملة بقفل قراءة مشترك على المريض: كل كتابة تقفله للكتابة أولاً،
     * فلا تمر كتابة بين قراءة البيانات وحساب البصمة.
     */
    public function toArray(Request $request): array
    {
        $relapse = $this->resource->relationLoaded('systems') ? $this->resource : DB::transaction(function () {
            abort_unless(Patient::whereKey($this->resource->patient_id)->sharedLock()->first(), 404);

            // لا withTrashed: انتكاسة حُذفت بعد التحقق لا تُعاد سجلاً نشطاً (404)
            return Relapse::with(Relapse::WITH)->findOrFail($this->resource->getKey());
        });
        $treatment = $relapse->treatment;
        // التقييم المرتبط السليم وحده: غير المتسق لا يُعرض تقييماً للانتكاسة (ولا يُختار منه واحد عشوائياً)
        $assessment = $relapse->ownAssessment();

        return [
            ...Arr::except($relapse->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            'treatment_name' => $treatment ? ($treatment->medication_other ?? $treatment->medication?->name_en) : null,
            'treatment_start_date' => $treatment?->start_date?->toDateString(),
            'treatment_stop_date' => $treatment?->stop_date?->toDateString(),
            // العلاج المرتبط حُذف لاحقاً: يبقى الارتباط واسمه (سجل تاريخي). الحذف من هنا وحده، لا من غيابه عن قائمة
            'treatment_deleted' => $treatment?->trashed() ?? false,
            'systems' => $relapse->systems->map(fn ($row) => $row->only(['neuro_system', 'details']))->values(),
            'triggers' => $relapse->triggers->map(fn ($row) => $row->only(['trigger_factor', 'details']))->values(),
            'therapies' => $relapse->therapies->map(fn ($row) => $row->only(['therapy', 'dose_mg_per_day', 'duration_days', 'details']))->values(),
            // EDSS أثناء الانتكاسة من تقييمها العصبي المرتبط (يظهر في تبويب التقييم ومنحنى EDSS)
            'edss_during' => $assessment?->edss,
            'assessment_id' => $assessment?->id,
            // تاريخ التقييم العصبي المرتبط نفسه: قد يختلف عن تاريخ تقييم الانتكاسة في بيانات سابقة، ويُعرض حينها ولا يُستبدل بصمت
            'assessment_record_date' => $assessment?->assessment_date?->toDateString(),
            // في التقييم نتائج غير EDSS: مسح الدرجة لا يحذفه، وتاريخه يبقى لازماً
            'assessment_mismatch' => $relapse->assessmentMismatch(),
            'assessment_has_other_findings' => $assessment !== null && ! Assessments::isEmpty([...$assessment->attributesToArray(), 'edss' => null]),
            'revision' => $relapse->revision(),
        ];
    }
}
