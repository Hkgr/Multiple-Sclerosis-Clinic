<?php

namespace App\Http\Requests;

use App\Models\Medication;
use App\Models\Treatment;
use App\Support\Clinic;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/** 3.1 العلاج، ومعه ملف Rituximab (3.2) إن كان هو الدواء. */
class TreatmentRequest extends FormRequest
{
    public function rules(): array
    {
        $treatment = $this->route('treatment');
        $full = $treatment instanceof Treatment;
        $medication = is_numeric($this->input('medication_id')) ? Medication::find($this->input('medication_id'))?->name_en : null;
        $isRituximab = $medication === Medication::RITUXIMAB;
        $isOther = $medication === Medication::OTHER;
        $past = ['date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()];

        return [
            'medication_id' => ['required', 'integer', Rule::exists('medications', 'id')],
            'is_current' => ['required', 'boolean'],
            // التعديل الكامل (ومنه الإيقاف) يرسل بصمة النسخة التي فُتح عليها: TreatmentController::lockAsSeen
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
            ...FormRules::optional($full, [
                'medication_other' => ['string', 'max:150', Rule::requiredIf($isOther), Rule::prohibitedIf(! $isOther)],
                'line_number' => ['integer', 'between:1,20'],
                'dose_regimen' => ['string', 'max:150'],
                'start_date' => $past,
                'drug_source' => [FormRules::lookup('drug_source')],
                'start_reason' => [FormRules::lookup('start_reason')],
                'relapses_1y_before' => ['integer', 'between:0,100'],
                'relapses_2y_before' => ['integer', 'between:0,100'],
                'edss_at_start' => ['numeric', FormRules::edss()],
                'gd_lesions_before' => [FormRules::lookup('no_yes_unavailable')],
                'adherence' => [FormRules::lookup('adherence')],
                'effectiveness' => [FormRules::lookup('effectiveness')],
                'main_side_effect' => [FormRules::lookup('main_side_effect')],
                'stop_date' => $past,
                'stop_reason' => [FormRules::lookup('stop_reason')],
                'switch_type' => [FormRules::lookup('switch_type')],
                'notes' => ['string', 'max:5000'],
            ]),
            'rituximab' => $isRituximab ? ['required', 'array'] : [...($full ? ['present'] : []), 'prohibited'],
            ...($isRituximab ? $this->rituximab($full) : []),
        ];
    }

    private function rituximab(bool $full): array
    {
        $treatment = $this->route('treatment');
        // العلاج السابق المحفوظ يبقى مقبولاً ولو حُذف لاحقاً، فلا يتعذر تعديل الملف
        $kept = $treatment instanceof Treatment ? $treatment->rituximab()->value('previous_treatment_id') : null;

        return [
            'rituximab.target_disease' => ['required', FormRules::lookup('rituximab_target')],
            ...FormRules::optional($full, [
                'rituximab.previous_treatment_id' => ['integer', FormRules::ownedBy($this->route('patient')->id, 'treatments', $kept)->whereNot('id', $treatment->id ?? 0)],
                'rituximab.weight_at_start_kg' => ['numeric', 'between:1,400'],
                'rituximab.start_reason' => [FormRules::lookup('rituximab_reason')],
                'rituximab.initial_regimen' => [FormRules::lookup('rituximab_regimen')],
                'rituximab.initial_regimen_other' => ['string', 'max:150', 'required_if:rituximab.initial_regimen,other', 'prohibited_unless:rituximab.initial_regimen,other'],
                'rituximab.hbv_prophylaxis' => [FormRules::lookup('yes_no_na')],
            ]),
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $fail = fn (string $field, string $message) => $validator->errors()->add($field, __("validation.$message"));
            $treatment = $this->route('treatment');

            if ($this->boolean('is_current')) {
                foreach (['stop_date', 'stop_reason'] as $field) {
                    if ($this->filled($field)) {
                        $fail($field, 'current_has_stop');
                    }
                }

                $same = $this->route('patient')->treatments()->where('is_current', true)
                    ->where('medication_id', $this->input('medication_id'))
                    ->where('medication_other', $this->input('medication_other'))
                    ->whereKeyNot($treatment?->id);

                if ($same->exists()) {
                    $fail('medication_id', 'same_treatment');
                }
            }

            if ($this->filled(['start_date', 'stop_date']) && $this->input('stop_date') < $this->input('start_date')) {
                $fail('stop_date', 'stop_before_start');
            }

            if ($this->filled(['relapses_1y_before', 'relapses_2y_before']) && $this->input('relapses_1y_before') > $this->input('relapses_2y_before')) {
                $fail('relapses_1y_before', 'relapses_1y');
            }

            // التسريبة المحذوفة تبقى مؤرشفة ومرتبطة بملف Rituximab، فتمنع التغيير أيضاً
            if ($treatment && $treatment->medication_id !== $this->integer('medication_id') && $treatment->infusions()->withTrashed()->exists()) {
                $fail('medication_id', 'medication_has_infusions');
            }
        }];
    }
}
