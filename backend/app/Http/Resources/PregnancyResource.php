<?php

namespace App\Http\Resources;

use App\Models\Pregnancy;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Pregnancy */
class PregnancyResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing('treatment.medication');

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'patient_sex', 'created_by', 'deleted_at']),
            'treatment_name' => $this->treatment ? ($this->treatment->medication_other ?? $this->treatment->medication->name_en) : null,
            // العلاج المرتبط حُذف لاحقاً: يبقى الارتباط واسمه (سجل تاريخي)
            'treatment_deleted' => $this->treatment?->trashed() ?? false,
            'revision' => $this->resource->revision(),
        ];
    }
}
