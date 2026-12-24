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
        return Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'created_at', 'updated_at', 'deleted_at']);
    }
}
