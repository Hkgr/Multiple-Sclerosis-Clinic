<?php

namespace App\Http\Resources;

use App\Models\Patient;
use App\Models\Treatment;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/**
 * العلاج وملف Rituximab وعدد التسريبات وبصمته من نسخة واحدة: تُقرأ كلها هنا عند بناء الاستجابة، في معاملة واحدة
 * وتحت قفل قراءة مشترك على المريض (كل كتابة على العلاج أو تسريباته تقفله للكتابة أولاً)، لا من نسخة النموذج الممرَّرة.
 *
 * @mixin Treatment
 */
class TreatmentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $rows = self::snapshot($this->resource->patient_id, $this->resource->getKey());
        abort_if($rows === [], 404);

        return $rows[0];
    }

    /**
     * علاجات المريض غير المحذوفة (أو علاج واحد)، الحالي أولاً ثم الأحدث بدءاً: أربعة استعلامات للقائمة كلها.
     *
     * @return list<array<string, mixed>>
     */
    public static function snapshot(int $patientId, ?int $id = null): array
    {
        return DB::transaction(function () use ($patientId, $id) {
            Patient::whereKey($patientId)->sharedLock()->first();
            $treatments = Treatment::where('patient_id', $patientId)->when($id !== null, fn ($query) => $query->whereKey($id))
                ->with(['medication', 'rituximab'])
                ->withCount(['infusions', 'infusions as infusion_history_count' => fn ($query) => $query->withTrashed()])
                ->orderByDesc('is_current')->latest('start_date')->latest('id')->get();
            $revisions = Treatment::revisions($treatments->modelKeys());
            // اسم العلاج السابق في ملف Rituximab يبقى ولو حُذف ذلك العلاج لاحقاً
            $previous = $treatments->pluck('rituximab.previous_treatment_id')->filter()->unique()->values();
            $names = $previous->isEmpty() ? collect() : Treatment::withTrashed()->with('medication')->whereIn('id', $previous)->get()
                ->mapWithKeys(fn (Treatment $treatment) => [$treatment->id => $treatment->medication_other ?? $treatment->medication->name_en]);

            return $treatments->map(fn (Treatment $treatment) => [
                ...Arr::except($treatment->attributesToArray(), ['patient_id', 'created_by', 'deleted_at', 'infusion_history_count']),
                'medication_name' => $treatment->medication_other ?? $treatment->medication->name_en,
                'rituximab' => $treatment->rituximab ? [
                    ...Arr::except($treatment->rituximab->attributesToArray(), ['treatment_id', 'patient_id']),
                    'previous_treatment_name' => $names->get($treatment->rituximab->previous_treatment_id),
                ] : null,
                // تسريبة سُجّلت يوماً لهذا العلاج، ولو حُذفت لاحقاً: لا يتغير دواؤه (الخادم يرفض ذلك دائماً)
                'medication_locked' => $treatment->infusion_history_count > 0,
                'revision' => $revisions[$treatment->id],
            ])->values()->all();
        });
    }
}
