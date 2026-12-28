<?php

namespace App\Http\Requests;

use App\Models\LabPanel;
use App\Models\LabTest;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * 2.1 و 5.3 التحاليل. كل نتيجة: رمز التحليل وقيمته، ونوع القيمة حسب lab_tests.
 */
class LabPanelRequest extends FormRequest
{
    private ?Collection $tests = null;

    public function rules(): array
    {
        $panel = $this->route('lab');
        $current = $panel instanceof LabPanel ? $panel : null;
        $patient = $this->route('patient')->id;
        $infection = $this->input('recent_infection') !== null && $this->boolean('recent_infection');

        return [
            'panel_date' => FormRules::pastDate(),
            'context' => ['required', FormRules::lookup('lab_context')],
            ...FormRules::optional($current !== null, [
                'treatment_id' => ['integer', 'prohibited_unless:context,pre_treatment', FormRules::ownedBy($patient, 'treatments', $current?->treatment_id)],
                'infusion_id' => ['integer', 'prohibited_unless:context,infusion', FormRules::ownedBy($patient, 'infusions', $current?->infusion_id)],
                'recent_infection' => ['boolean'],
                'recent_infection_details' => [Rule::prohibitedIf(! $infection), 'string', 'max:255'],
                'other_tests' => ['string', 'max:5000'],
                'interpretation' => ['string', 'max:5000'],
                'results' => ['array'],
            ]),
            'results.*.code' => ['required', 'distinct', Rule::in($this->tests()->keys())],
            'results.*.value' => ['required'],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $results = collect($this->input('results'));

            if ($results->isEmpty() && ! $this->filled('other_tests') && $this->input('recent_infection') === null) {
                $validator->errors()->add('results', __('validation.empty_labs'));
            }

            foreach ($results as $i => $result) {
                $test = $this->tests()[$result['code']];
                $value = $result['value'];
                $valid = match ($test->result_type) {
                    'numeric' => is_numeric($value) && $value >= 0,
                    'qualitative' => in_array($value, ['negative', 'positive', 'not_done'], true),
                    default => is_string($value) && mb_strlen($value) <= 255,
                };

                if (! $valid) {
                    $validator->errors()->add("results.$i.value", __('validation.lab_value', ['test' => $test->name_en]));
                } elseif ($test->result_type === 'numeric' && $value > $test->maxValue()) {
                    $validator->errors()->add("results.$i.value", __('validation.lab_unit', ['test' => $test->name_en, 'unit' => $test->unit]));
                }
            }

            // العدلات واللمفاويات جزء من الكريات البيض. الأكبر منها مكتوب غالباً بوحدة أخرى (800 بدل 0.8)
            $wbc = $results->firstWhere('code', 'WBC')['value'] ?? null;

            foreach ($validator->errors()->isEmpty() && $wbc !== null ? $results : [] as $i => $result) {
                if (in_array($result['code'], ['ANC', 'ALC'], true) && (float) $result['value'] > (float) $wbc) {
                    $validator->errors()->add("results.$i.value", __('validation.lab_above_wbc', ['test' => $result['code']]));
                }
            }
        }];
    }

    /** النتائج بأعمدة lab_results */
    public function results(): array
    {
        return collect($this->validated('results'))->map(function (array $result) {
            $test = $this->tests()[$result['code']];
            $value = $test->result_type === 'numeric' ? round((float) $result['value'], 3) : $result['value'];

            return ['test_id' => $test->id, $test->valueColumn() => $value];
        })->all();
    }

    /** @return Collection<string, LabTest> */
    private function tests(): Collection
    {
        return $this->tests ??= LabTest::all()->keyBy('code');
    }
}
