<?php

namespace App\Http\Requests;

use App\Models\DiagnosticTest;
use App\Support\Clinic;
use App\Support\Digits;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/** 1.1 البيانات الأساسية. عند التسجيل يُرسل معها التشخيص (إلزامي) وتاريخ المرض (اختياري). */
class PatientRequest extends FormRequest
{
    protected function prepareForValidation(): void
    {
        foreach (['national_id', 'phone', 'relative_phone'] as $field) {
            if ($this->has($field)) {
                $this->merge([$field => Digits::toAscii($this->input($field))]);
            }
        }
    }

    public function rules(): array
    {
        $patient = $this->route('patient');
        $isUpdate = $patient !== null;

        $rules = [
            'national_id' => ['required', 'string', 'max:30', Rule::unique('patients')->ignore($patient)],
            'hospital_id' => ['required', 'integer', Rule::exists('hospitals', 'id')],
            'registration_date' => ['required', 'date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()],
            'full_name' => ['required', 'string', 'max:150'],
            'sex' => ['required', FormRules::lookup('sex')],
            'follow_up_status' => [$isUpdate ? 'required' : 'sometimes', 'required', FormRules::lookup('follow_up_status')],
            ...FormRules::optional($isUpdate, [
                'phone' => ['string', 'max:30'],
                'relative_phone' => ['string', 'max:30'],
                'governorate' => [FormRules::lookup('governorate')],
                'area_type' => [FormRules::lookup('area_type')],
                'birth_year' => ['integer', 'between:1900,'.now()->year, 'required_with:birth_month'],
                'birth_month' => ['integer', 'between:1,12'],
                'marital_status' => [FormRules::lookup('marital_status')],
                'education_level' => [FormRules::lookup('education_level')],
                'occupation' => ['string', 'max:100'],
                'employment_status' => [FormRules::lookup('employment_status')],
                'smoking_status' => [FormRules::lookup('smoking_status')],
                'pack_years' => ['numeric', 'between:0,300'],
                'height_cm' => ['numeric', 'between:30,250'],
                'weight_kg' => ['numeric', 'between:1,400'],
                'ebv_history' => [FormRules::lookup('yes_no_unknown')],
                'family_history_ms' => [FormRules::lookup('yes_no_unknown')],
                'research_consent' => ['boolean'],
                'consent_date' => ['date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()],
                'no_comorbidities' => ['boolean'],
                'no_known_allergies' => ['boolean'],
                'reproductive_status' => ['prohibited_unless:sex,female', FormRules::lookup('reproductive_status')],
                'follow_up_status_date' => ['date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()],
                'notes' => ['string', 'max:5000'],
                'comorbidities' => ['array', 'prohibited_if_accepted:no_comorbidities'],
                'allergies' => ['array', 'prohibited_if_accepted:no_known_allergies'],
                'medications' => ['array'],
            ]),
            'comorbidities.*.comorbidity' => ['required', 'distinct', FormRules::lookup('comorbidity')],
            'comorbidities.*.details' => ['nullable', 'string', 'max:255'],
            'allergies.*.id' => $this->ownRecord('patient_allergies'),
            'allergies.*.allergen' => ['required', 'string', 'max:150'],
            'allergies.*.reaction' => ['nullable', 'string', 'max:255'],
            'medications.*.id' => $this->ownRecord('patient_medications'),
            'medications.*.drug_name' => ['required', 'string', 'max:150'],
            'medications.*.dose' => ['nullable', 'string', 'max:150'],
            'medications.*.is_current' => ['sometimes', 'required', 'boolean'],
        ];

        return $isUpdate ? $rules : $rules + [
            'diagnosis' => ['required', 'array'],
            ...FormRules::diagnosis('diagnosis.'),
            'history' => ['nullable', 'array'],
            ...FormRules::history('history.'),
            'diagnostic_tests' => ['nullable', 'array'],
            ...FormRules::diagnosticTest('diagnostic_tests.*.'),
            'diagnostic_tests.*.test_type' => ['required', 'distinct', FormRules::lookup('diagnostic_test')],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            $patient = $this->route('patient');

            if (! $patient && $validator->errors()->isEmpty()) {
                foreach ($this->input('diagnostic_tests') ?? [] as $index => $test) {
                    foreach (DiagnosticTest::problems($test) as $field => $message) {
                        $validator->errors()->add("diagnostic_tests.$index.$field", __("validation.$message"));
                    }
                }
            }

            // القاعدة ترفض ذلك أيضاً، وهنا نعطي رسالة مفهومة
            if ($patient && $this->input('sex') === 'male'
                && DB::table('pregnancies')->where('patient_id', $patient->id)->exists()) {
                $validator->errors()->add('sex', __('validation.has_pregnancies'));
            }
        }];
    }

    private function ownRecord(string $table): array
    {
        $patient = $this->route('patient');

        return $patient
            ? ['nullable', 'integer', 'distinct', Rule::exists($table, 'id')->where('patient_id', $patient->id)->whereNull('deleted_at')]
            : ['prohibited'];
    }
}
