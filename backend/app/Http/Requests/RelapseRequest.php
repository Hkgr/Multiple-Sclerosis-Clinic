<?php

namespace App\Http\Requests;

use App\Models\Relapse;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

/**
 * 5.1 الانتكاسة. الإلزامي تاريخ البدء وحده: الانتكاسة تُسجَّل قبل اكتمال تقييمها، وكل ما عداه يُستكمل لاحقاً.
 * الفارغ null (غير مسجّل)، ولا يُعدّ «لا». التعديل كامل (كل الحقول والقوائم) بالبصمة التي رآها المستخدم.
 */
class RelapseRequest extends FormRequest
{
    /** وسائل لا تنطبق عليها وحدة ملغ/يوم (قرار تنفيذي: لا تُفرض على PLEX ولا IVIG) */
    public const NO_DOSE_UNIT = ['plex', 'ivig'];

    public function rules(): array
    {
        $relapse = $this->route('relapse');
        $current = $relapse instanceof Relapse ? $relapse : null;
        $full = $current !== null;
        $past = array_slice(FormRules::pastDate(), 1);

        return [
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
            'onset_date' => FormRules::pastDate(),
            ...FormRules::optional($full, [
                // EDSS أثناء الانتكاسة يُسجَّل في تقييم عصبي بتاريخ التقييم: تاريخه لازم معه، والتاريخ وحده مقبول
                'assessment_date' => [...$past, 'required_with:edss_during'],
                'new_symptoms' => ['string', 'max:5000'],
                'objective_signs' => ['string', 'max:5000'],
                'lasted_24h' => [FormRules::lookup('yes_no_unknown')],
                'pseudo_relapse' => [FormRules::lookup('yes_no_unclear')],
                'severity' => [FormRules::lookup('severity')],
                'affected_daily_activities' => ['boolean'],
                'hospitalized' => ['boolean'],
                'treatment_id' => ['integer', FormRules::ownedBy($this->route('patient')->id, 'treatments', $current?->treatment_id)],
                'treatment_response' => [FormRules::lookup('relapse_response')],
                'sequelae_3m' => [FormRules::lookup('yes_no_unknown')],
                'improvement_date' => $past,
                'recovery_date' => $past,
                'edss_before' => ['numeric', FormRules::edss()],
                'edss_during' => ['numeric', FormRules::edss()],
                'mri_done' => ['boolean'],
                'notes' => ['string', 'max:5000'],
                'systems' => ['array'],
                'triggers' => ['array'],
                'therapies' => ['array'],
            ]),
            'systems.*.neuro_system' => ['required', 'distinct', FormRules::lookup('neuro_system')],
            'systems.*.details' => ['nullable', 'string', 'max:255'],
            'triggers.*.trigger_factor' => ['required', 'distinct', FormRules::lookup('relapse_trigger')],
            'triggers.*.details' => ['nullable', 'string', 'max:255'],
            'therapies.*.therapy' => ['required', 'distinct', FormRules::lookup('relapse_therapy')],
            // حدود أعمدة القاعدة: decimal(8,1) unsigned و smallint unsigned
            'therapies.*.dose_mg_per_day' => ['nullable', 'numeric', 'between:0,9999999.9', 'decimal:0,1'],
            'therapies.*.duration_days' => ['nullable', 'integer', 'between:0,65535'],
            'therapies.*.details' => ['nullable', 'string', 'max:255'],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $fail = fn (string $field, string $message) => $validator->errors()->add($field, __("validation.$message"));

            // «لا يوجد» حصري: لا يُجمع مع خيار آخر (عدم الاختيار = غير مسجّل)
            foreach (['triggers' => 'trigger_factor', 'therapies' => 'therapy'] as $list => $key) {
                $codes = collect($this->input($list, []))->pluck($key);
                if ($codes->contains(Relapse::NONE) && $codes->count() > 1) {
                    $fail($list, 'relapse_none_exclusive');
                }
            }

            $stored = $this->storedTherapies();
            foreach ($this->input('therapies', []) as $index => $row) {
                $therapy = $row['therapy'];
                if ($therapy === Relapse::NONE && collect(['dose_mg_per_day', 'duration_days', 'details'])->contains(fn ($field) => ($row[$field] ?? null) !== null)) {
                    $fail("therapies.$index.therapy", 'relapse_none_details');
                }
                // الوحدة لا تنطبق: لا جرعة جديدة. قيمة محفوظة سابقاً كما هي تبقى مقبولة، فلا تضيع بيانات تاريخية
                $dose = $row['dose_mg_per_day'] ?? null;
                if (in_array($therapy, self::NO_DOSE_UNIT, true) && $dose !== null && (float) $dose !== ($stored[$therapy] ?? null)) {
                    $fail("therapies.$index.dose_mg_per_day", 'relapse_dose_unit');
                }
            }

            $onset = $this->input('onset_date');
            foreach (['improvement_date' => 'improvement_before_onset', 'recovery_date' => 'recovery_before_onset'] as $field => $message) {
                if ($this->filled($field) && $this->input($field) < $onset) {
                    $fail($field, $message);
                }
            }
        }];
    }

    /** @return array<string, float> جرعات العلاجات المحفوظة في السجل الذي يُعدَّل */
    private function storedTherapies(): array
    {
        $relapse = $this->route('relapse');

        return $relapse instanceof Relapse
            ? $relapse->therapies()->whereNotNull('dose_mg_per_day')->get()->mapWithKeys(fn ($row) => [$row->therapy => $row->dose_mg_per_day])->all()
            : [];
    }
}
