<?php

namespace App\Http\Resources;

use App\Models\DiagnosticTest;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin DiagnosticTest */
class DiagnosticTestResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'created_at', 'updated_at', 'deleted_at']);
    }
}
