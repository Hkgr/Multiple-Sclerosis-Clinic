<?php

namespace App\Http\Resources;

use App\Models\Visit;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Visit */
class VisitResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing([...Visit::LISTS, 'assessment', 'nextAppointment', 'doctor']);

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            'doctor_name' => $this->doctor?->name,
            ...collect(Visit::LISTS)->mapWithKeys(fn ($list) => [
                $list => $this->$list->map(fn ($row) => Arr::except($row->attributesToArray(), 'visit_id'))->values(),
            ]),
            'assessment' => $this->assessment ? new AssessmentResource($this->assessment) : null,
            'next_appointment' => $this->nextAppointment ? Arr::only($this->nextAppointment->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'status']) : null,
        ];
    }
}
