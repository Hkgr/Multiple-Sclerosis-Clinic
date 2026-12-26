<?php

namespace App\Http\Resources;

use App\Models\Infusion;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Infusion */
class InfusionResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing([...Infusion::LISTS, 'assessment', 'nextAppointment']);

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            ...collect(Infusion::LISTS)->mapWithKeys(fn ($list) => [
                $list => $this->$list->map(fn ($row) => Arr::except($row->attributesToArray(), 'infusion_id'))->values(),
            ]),
            'assessment' => $this->assessment ? new AssessmentResource($this->assessment) : null,
            'next_appointment' => $this->nextAppointment ? Arr::only($this->nextAppointment->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'status']) : null,
        ];
    }
}
