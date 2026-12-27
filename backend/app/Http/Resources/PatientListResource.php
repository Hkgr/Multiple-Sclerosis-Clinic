<?php

namespace App\Http\Resources;

use App\Models\Patient;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Patient */
class PatientListResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            ...$this->only(['id', 'code', 'national_id', 'full_name', 'sex', 'birth_year', 'phone', 'hospital_id', 'follow_up_status']),
            'registration_date' => $this->registration_date->toDateString(),
            'registration_date_precision' => $this->registration_date_precision,
            'diagnosis' => $this->currentDiagnosis?->only(['diagnosis', 'diagnosis_other', 'phenotype']),
            'is_deleted' => $this->trashed(),
        ];
    }
}
