<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * 2.2 اللقاحات التي أخذها المريض، القائمة كاملة في كل حفظ، مع بصمة القائمة التي رآها المستخدم.
 * التفاصيل غير المرسلة للقاح محفوظ تبقى كما هي (VaccineController::keepDetails).
 */
class VaccinesRequest extends FormRequest
{
    public function rules(): array
    {
        return [
            'revision' => ['required', 'string', 'size:64'],
            'vaccines' => ['present', 'array'],
            'vaccines.*.vaccine' => ['required', 'distinct', FormRules::lookup('vaccine')],
            'vaccines.*.vaccine_other' => ['nullable', 'string', 'max:100', 'required_if:vaccines.*.vaccine,other', 'prohibited_unless:vaccines.*.vaccine,other'],
            'vaccines.*.last_dose_date' => ['nullable', ...array_slice(FormRules::pastDate(), 1)],
            'vaccines.*.dose_number' => ['nullable', 'integer', 'between:1,50'],
            'vaccines.*.reaction_notes' => ['nullable', 'string', 'max:500'],
        ];
    }
}
