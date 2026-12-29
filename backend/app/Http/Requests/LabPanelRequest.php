<?php

namespace App\Http\Requests;

use App\Models\LabPanel;
use App\Models\LabTest;
use App\Support\LabValues;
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

            LabValues::check($results, $this->tests(), fn ($i, string $message) => $validator->errors()->add("results.$i.value", $message));
        }];
    }

    /** النتائج بأعمدة lab_results */
    public function results(): array
    {
        return LabValues::rows($this->validated('results') ?? [], $this->tests());
    }

    /** @return Collection<string, LabTest> */
    private function tests(): Collection
    {
        return $this->tests ??= LabTest::all()->keyBy('code');
    }
}
