<?php

namespace App\Http\Requests;

use App\Models\Pregnancy;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

/** 2.3 الحمل. للإناث فقط، ولا حقل إلزامي سوى أن السجل ليس فارغاً. */
class PregnancyRequest extends FormRequest
{
    private const EXPOSURE = ['exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3'];

    public function rules(): array
    {
        $pregnancy = $this->route('pregnancy');
        $current = $pregnancy instanceof Pregnancy ? $pregnancy : null;
        $past = array_slice(FormRules::pastDate(), 1);

        return [
            // التعديل كامل بالبصمة التي رآها المستخدم (Pregnancy::revision)
            ...($current !== null ? ['revision' => ['required', 'string', 'size:64']] : []),
            ...$this->fields($current, $past),
        ];
    }

    private function fields(?Pregnancy $current, array $past): array
    {
        return FormRules::optional($current !== null, [
            'pregnancy_start_date' => $past,
            'treatment_id' => ['integer', FormRules::ownedBy($this->route('patient')->id, 'treatments', $current?->treatment_id)],
            'treatment_stop_date' => $past,
            ...array_fill_keys(self::EXPOSURE, ['boolean']),
            'outcome' => [FormRules::lookup('pregnancy_outcome')],
            // بعد الولادة: لا معنى لهما والحمل مستمر
            'relapse_12m_postpartum' => [FormRules::lookup('yes_no_unknown'), 'prohibited_if:outcome,'.Pregnancy::ONGOING],
            'treatment_resume_date' => [...$past, 'prohibited_if:outcome,'.Pregnancy::ONGOING],
            'notes' => ['string', 'max:5000'],
        ]);
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $fail = fn (string $field, string $message) => $validator->errors()->add($field, __("validation.$message"));
            $patient = $this->route('patient');

            if ($patient->sex !== 'female') {
                $fail('patient', 'pregnancy_female');
            }

            if (collect($validator->getRules())->keys()->reject(fn ($field) => $field === 'revision')->every(fn ($field) => $this->input($field) === null)) {
                $fail('outcome', 'empty_pregnancy');
            }

            $resume = $this->input('treatment_resume_date');

            foreach (['pregnancy_start_date' => 'resume_before_pregnancy', 'treatment_stop_date' => 'resume_before_stop'] as $field => $message) {
                if ($resume && $this->filled($field) && $resume < $this->input($field)) {
                    $fail('treatment_resume_date', $message);
                }
            }

            if ($this->input('outcome') === Pregnancy::ONGOING
                && $patient->pregnancies()->where('outcome', Pregnancy::ONGOING)->whereKeyNot($this->route('pregnancy')?->id)->exists()) {
                $fail('outcome', 'second_ongoing');
            }
        }];
    }
}
