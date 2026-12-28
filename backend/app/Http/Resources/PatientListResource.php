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
            ...$this->only(['id', 'code', 'full_name', 'sex', 'birth_year', 'phone', 'hospital_id', 'follow_up_status']),
            // القائمة لا تحمل الرقم الوطني كاملاً: آخر 3 محارف للتمييز فقط، ولا شيء للرقم القصير.
            // البحث به يبقى على الخادم، والرقم الكامل في ملف المريض لمن يفتحه (ويُسجَّل العرض)
            'national_id_tail' => mb_strlen($this->national_id) >= 7 ? mb_substr($this->national_id, -3) : null,
            'registration_date' => $this->registration_date->toDateString(),
            'registration_date_precision' => $this->registration_date_precision,
            'diagnosis' => $this->currentDiagnosis?->only(['diagnosis', 'diagnosis_other', 'phenotype']),
            'is_deleted' => $this->trashed(),
        ];
    }
}
