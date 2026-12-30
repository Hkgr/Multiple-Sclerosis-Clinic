<?php

namespace App\Http\Requests;

use App\Models\DiagnosticTest;
use App\Models\Patient;
use App\Support\Clinic;
use App\Support\Digits;
use Closure;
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
            if (is_string($this->input($field))) {
                $this->merge([$field => trim(Digits::toAscii($this->input($field)))]);
            }
        }
    }

    public function rules(): array
    {
        $patient = $this->route('patient');
        $isUpdate = $patient !== null;

        $rules = [
            // نص لا رقم: الأصفار في البداية جزء من الرقم الوطني
            'national_id' => ['required', 'string', 'max:30', self::uniqueNationalId($patient)],
            'hospital_id' => ['required', 'integer', Rule::exists('hospitals', 'id')],
            'registration_date' => [
                'required', 'date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString(),
                FormRules::matchesPrecision('registration_date_precision'),
            ],
            // جواب العيادة: يكفي الشهر والسنة. القيمة الافتراضية day
            'registration_date_precision' => [$isUpdate ? 'required' : 'sometimes', 'required', FormRules::lookup('date_precision')],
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
                // الموافقة لا تُفترض: نعم أو لا صريحة، والتاريخ مع «نعم» فقط
                'consent_date' => ['date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString(), self::onlyWithConsent()],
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

        if ($isUpdate) {
            // في التعديل: اختيارية، ومع تغييرها بصمتها كما رآها المستخدم (PatientController::guardReproductiveStatus)
            $rules['reproductive_status'] = ['sometimes', 'nullable', 'prohibited_unless:sex,female', FormRules::lookup('reproductive_status')];
            $rules['reproductive_revision'] = ['sometimes', 'nullable', 'string', 'size:64'];
            // تأكيد صريح لمسح حالة محفوظة بتصحيح الجنس إلى ذكر
            $rules['clear_reproductive_status'] = ['sometimes', 'boolean'];
        }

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

    /** الرقم الوطني فريد بين كل المرضى، والمحذوف منهم أيضاً، مع رسالة تبيّن أيهما */
    public static function uniqueNationalId(?Patient $patient): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) use ($patient) {
            $existing = Patient::withTrashed()->where('national_id', $value)
                ->when($patient, fn ($query) => $query->whereKeyNot($patient->id))->first();

            if ($existing) {
                $fail($existing->trashed() ? 'validation.national_id_deleted' : 'validation.national_id_taken')
                    ->translate(['code' => $existing->code]);
            }
        };
    }

    private static function onlyWithConsent(): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) {
            if ($value !== null && ! in_array(request()->input('research_consent'), [true, 1, '1', 'true'], true)) {
                $fail('validation.consent_date')->translate();
            }
        };
    }

    private function ownRecord(string $table): array
    {
        $patient = $this->route('patient');

        return $patient
            ? ['nullable', 'integer', 'distinct', Rule::exists($table, 'id')->where('patient_id', $patient->id)->whereNull('deleted_at')]
            : ['prohibited'];
    }
}
