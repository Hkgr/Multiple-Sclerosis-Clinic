<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class DiagnosisRequest extends FormRequest
{
    public function rules(): array
    {
        return FormRules::diagnosis(full: $this->route('diagnosis') !== null);
    }
}
