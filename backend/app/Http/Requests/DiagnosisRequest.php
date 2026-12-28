<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class DiagnosisRequest extends FormRequest
{
    public function rules(): array
    {
        $correction = $this->route('diagnosis') !== null;

        // التصحيح يحمل بصمة النسخة التي فُتح عليها النموذج (Diagnosis::revision)
        return FormRules::diagnosis(full: $correction) + ($correction ? ['revision' => ['required', 'string', 'size:64']] : []);
    }
}
