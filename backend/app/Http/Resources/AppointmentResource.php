<?php

namespace App\Http\Resources;

use App\Models\Appointment;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Appointment */
class AppointmentResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $patient = $this->patient;

        return [
            ...$this->only(['id', 'appointment_type', 'visit_type', 'appointment_time', 'status', 'visit_id', 'infusion_id', 'notes']),
            'appointment_date' => $this->appointment_date->toDateString(),
            // يُرسل مع كل تعديل أو تغيير حالة (Appointment::revision)
            'revision' => $this->resource->revision(),
            'infusion' => $this->infusion, // لمواعيد التسريب، يضيفها AppointmentController
            'patient' => [
                ...$patient->only(['id', 'code', 'full_name', 'sex', 'birth_year', 'phone']),
                'diagnosis' => $patient->currentDiagnosis?->only(['diagnosis', 'diagnosis_other', 'phenotype']),
                // يضيفها AppointmentController
                'edss' => $this->edss,
                'edss_change' => $this->edss_change,
                'treatment' => $this->treatment,
            ],
        ];
    }
}
