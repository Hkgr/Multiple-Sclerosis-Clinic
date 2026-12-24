<?php

namespace App\Http\Requests;

use Closure;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * قواعد أقسام النموذج الورقي. $p بادئة الحقول عند إرسال القسم ضمن طلب أكبر، مثل "diagnosis."
 *
 * $full = تعديل قسم موجود: يجب إرسال كل الحقول (null للفارغ)،
 * حتى لا تُمحى قيمة ولا تبقى قيمة قديمة لأن الواجهة نسيت حقلاً.
 */
class FormRules
{
    private const FINDING_CATEGORIES = ['dx_evidence', 'dis_region', 'dit_evidence', 'dx_supportive', 'exclusion_test'];

    public static function lookup(string $category): object
    {
        return Rule::exists('lookup_options', 'code')->where('category', $category);
    }

    /** 1.2 تاريخ المرض */
    public static function history(string $p = '', bool $full = false): array
    {
        return self::optional($full, [
            "{$p}first_symptom_year" => ['integer', 'between:1900,'.now()->year, "required_with:{$p}first_symptom_month"],
            "{$p}first_symptom_month" => ['integer', 'between:1,12'],
            "{$p}first_attack_severity" => [self::lookup('severity_unknown')],
            "{$p}first_attack_recovery" => [self::lookup('recovery')],
            "{$p}prior_dmt" => [self::lookup('yes_no_unknown')],
            "{$p}relapses_before_registration" => ['integer', 'between:0,1000'],
            "{$p}relapses_12m_before_registration" => ['integer', 'between:0,1000', self::notMoreThan("{$p}relapses_before_registration")],
            "{$p}symptoms" => ['array'],
        ]) + [
            "{$p}symptoms.*.neuro_system" => ['required', 'distinct', self::lookup('neuro_system')],
            "{$p}symptoms.*.details" => ['nullable', 'string', 'max:255'],
        ];
    }

    /** 1.3 و 1.4 التشخيص وأساسه */
    public static function diagnosis(string $p = '', bool $full = false): array
    {
        return [
            "{$p}diagnosis" => ['required', self::lookup('diagnosis')],
        ] + self::optional($full, [
            "{$p}diagnosis_other" => ['string', 'max:150', "required_if:{$p}diagnosis,other", "prohibited_unless:{$p}diagnosis,other"],
            "{$p}diagnosis_date" => ['date_format:Y-m-d', 'after:1900-01-01', 'before_or_equal:today'],
            "{$p}phenotype" => ["prohibited_unless:{$p}diagnosis,ms", self::lookup('phenotype')],
            "{$p}disease_activity" => [self::lookup('disease_activity')],
            "{$p}mcdonald_2024_met" => [self::lookup('yes_no_na')],
            "{$p}diagnostic_pathway" => [self::lookup('diagnostic_pathway')],
            "{$p}dis_met" => ['boolean'],
            "{$p}dit_met" => [self::lookup('dit_met')],
            "{$p}alternatives_excluded" => [self::lookup('alternatives_excluded')],
            "{$p}notes" => ['string', 'max:5000'],
            "{$p}findings" => ['array', self::validFindings()],
        ]) + [
            "{$p}diagnosis_date_precision" => ["required_with:{$p}diagnosis_date", self::lookup('date_precision')],
            "{$p}findings.*.category" => ['required', 'string'],
            "{$p}findings.*.code" => ['required', 'string'],
            "{$p}findings.*.details" => ['nullable', 'string', 'max:255'],
        ];
    }

    /** @param  array<string, list<mixed>>  $rules */
    public static function optional(bool $full, array $rules): array
    {
        return array_map(fn (array $rule) => [...($full ? ['present'] : []), 'nullable', ...$rule], $rules);
    }

    private static function notMoreThan(string $other): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) use ($other) {
            $limit = request()->input($other);

            if (is_numeric($limit) && $value > $limit) {
                $fail('validation.relapses_12m')->translate();
            }
        };
    }

    private static function validFindings(): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) {
            $key = fn ($row) => (data_get($row, 'category').'|'.data_get($row, 'code'));
            $sent = collect($value)->map($key);
            $valid = DB::table('lookup_options')->whereIn('category', self::FINDING_CATEGORIES)->get()->map($key);

            if ($sent->duplicates()->isNotEmpty() || $sent->diff($valid)->isNotEmpty()) {
                $fail('validation.findings')->translate();
            }
        };
    }
}
