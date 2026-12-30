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
            // التعديل كامل بالبصمة التي رآها المستخدم (LabPanel::revision)
            ...($current !== null ? ['revision' => ['required', 'string', 'size:64']] : []),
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

            // سجل جديد يحتاج نتيجة أو تحاليل أخرى أو قيمة للعدوى الحديثة (التفسير وحده لا يكفي).
            // سجل قائم بقي فيه التفسير وحده (بعد إفراغ CBC من جلسة التسريب مثلاً) يبقى قابلاً للتعديل دون فقدان محتواه
            // ونتيجة تاريخية لتحليل موقوف تبقى في السجل ولو لم تُرسل (LabPanelController::save)، فلا يكون السجل فارغاً
            $current = $this->route('lab') instanceof LabPanel ? $this->route('lab') : null;
            // نتائج السجل للتحاليل الموقوفة: استعلام واحد للتحقق، مفهرس بالتحليل. قرار الكتابة النهائي يُعاد بعد القفل (LabPanelController::save)
            $retired = $current ? $this->retiredResults($current)->keyBy('test_id') : collect();
            $existing = $current !== null && ($this->filled('interpretation') || $retired->isNotEmpty());
            if ($results->isEmpty() && ! $this->filled('other_tests') && $this->input('recent_infection') === null && ! $existing) {
                $validator->errors()->add('results', __('validation.empty_labs'));
            }

            LabValues::check($results, $this->tests(), fn ($i, string $message) => $validator->errors()->add("results.$i.value", $message));

            // تحليل موقوف (LabTest::RETIRED): لا قيمة جديدة. المحفوظ في هذا السجل يُقبل كما هو فقط، فيبقى عند تعديل غيره
            if ($validator->errors()->isEmpty()) {
                foreach ($results as $i => $result) {
                    $test = $this->tests()[$result['code']];
                    if (! $test->isRetired()) {
                        continue;
                    }
                    $stored = $retired->get($test->id);
                    if ($stored === null || ! LabValues::sameAsStored(LabValues::rows([$result], $this->tests())[0], $stored)) {
                        $validator->errors()->add("results.$i.value", __('labs.test_retired', ['test' => $test->name_en]));
                    }
                }
            }
        }];
    }

    /** النتائج بأعمدة lab_results */
    public function results(): array
    {
        return LabValues::rows($this->validated('results') ?? [], $this->tests());
    }

    /** نتائج السجل القائم لتحاليل موقوفة (IgG الكلي): تاريخية تُحفظ كما هي */
    public function retiredResults(LabPanel $panel): \Illuminate\Support\Collection
    {
        $ids = $this->tests()->filter(fn (LabTest $test) => $test->isRetired())->pluck('id');

        return $panel->results()->whereIn('test_id', $ids)->get();
    }

    /** @return Collection<string, LabTest> */
    private function tests(): Collection
    {
        return $this->tests ??= LabTest::all()->keyBy('code');
    }
}
