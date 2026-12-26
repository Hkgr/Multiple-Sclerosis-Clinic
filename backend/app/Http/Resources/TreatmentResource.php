<?php

namespace App\Http\Resources;

use App\Models\Treatment;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Treatment */
class TreatmentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing(['medication', 'rituximab'])->loadCount('infusions');

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            'medication_name' => $this->medication_other ?? $this->medication->name_en,
            'rituximab' => $this->rituximab ? Arr::except($this->rituximab->attributesToArray(), ['treatment_id', 'patient_id']) : null,
        ];
    }
}
