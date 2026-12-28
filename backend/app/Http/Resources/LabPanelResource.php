<?php

namespace App\Http\Resources;

use App\Models\LabPanel;
use App\Models\LabResult;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin LabPanel */
class LabPanelResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing('results.test');

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            'results' => $this->results->sortBy('test.sort_order')->map(fn (LabResult $result) => [
                'code' => $result->test->code,
                'value' => $result->{$result->test->valueColumn()},
            ])->values(),
        ];
    }
}
