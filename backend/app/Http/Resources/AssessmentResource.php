<?php

namespace App\Http\Resources;

use App\Models\NeuroAssessment;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin NeuroAssessment */
class AssessmentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing('assessor:id,name');

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'created_at', 'updated_at', 'deleted_at']),
            // اسم الفاحص للعرض، وsource_locked: مرتبط بزيارة أو تسريبة أو انتكاسة، فلا يُعدَّل من هنا
            'assessor' => $this->assessor?->only(['id', 'name']),
            'source_locked' => $this->resource->isLinked(),
        ];
    }
}
