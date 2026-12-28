<?php

namespace App\Http\Requests;

use App\Support\Clinic;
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
            "{$p}diagnosis_date" => ['date_format:Y-m-d', 'after:1900-01-01', 'before_or_equal:'.Clinic::today()->toDateString(), self::matchesPrecision("{$p}diagnosis_date_precision")],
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

    /** 1.4 نتيجة فحص تشخيصي. التوافق بين الحقول في DiagnosticTest::problems */
    public static function diagnosticTest(string $p = '', bool $full = false): array
    {
        return [
            "{$p}test_type" => ['required', self::lookup('diagnostic_test')],
        ] + self::optional($full, [
            "{$p}test_date" => ['date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()],
            "{$p}result" => [self::lookup('diagnostic_test_result')],
            "{$p}method" => [self::lookup('antibody_method')],
            "{$p}kflc_index" => ['numeric', 'between:0,99999'],
            "{$p}rnfl_right_um" => ['numeric', 'between:1,500'],
            "{$p}rnfl_left_um" => ['numeric', 'between:1,500'],
            "{$p}notes" => ['string', 'max:500'],
        ]);
    }

    /** 1.5 التقييم العصبي وEDSS */
    public static function assessment(string $p = '', bool $full = false): array
    {
        $scores = [
            'fs_pyramidal' => 6, 'fs_cerebellar' => 5, 'fs_brainstem' => 5, 'fs_sensory' => 6,
            'fs_bowel_bladder' => 6, 'fs_visual' => 6, 'fs_cerebral' => 5,
            'power_upper_right' => 5, 'power_upper_left' => 5, 'power_lower_right' => 5, 'power_lower_left' => 5,
            'sdmt_correct' => 110,
        ];
        $notWhenUnable = "prohibited_if_accepted:{$p}t25fw_unable";

        return self::optional($full, [
            ...collect($scores)->mapWithKeys(fn ($max, $field) => ["$p$field" => ['integer', "between:0,$max"]])->all(),
            "{$p}edss" => ['numeric', self::edss()],
            "{$p}walking_distance_m" => ['integer', 'between:0,60000'],
            "{$p}walking_aid" => [self::lookup('walking_aid')],
            "{$p}visual_acuity_right" => ['numeric', 'between:0,2'],
            "{$p}visual_acuity_left" => ['numeric', 'between:0,2'],
            "{$p}rapd" => ['boolean'],
            "{$p}color_vision_right" => [self::lookup('color_vision')],
            "{$p}color_vision_left" => [self::lookup('color_vision')],
            "{$p}t25fw_unable" => ['boolean'],
            "{$p}t25fw_steps" => ['integer', 'between:1,1000', $notWhenUnable],
            "{$p}t25fw_trial1_sec" => ['numeric', 'between:0.1,999', $notWhenUnable],
            "{$p}t25fw_trial2_sec" => ['numeric', 'between:0.1,999', $notWhenUnable],
            "{$p}phq9_severity" => [self::lookup('phq9_severity')],
            "{$p}notes" => ['string', 'max:5000'],
        ]);
    }

    /**
     * تاريخ بدقة الشهر أو السنة يُحفظ كأول يوم منهما، حتى لا يُقرأ يوماً معروفاً.
     * يُستخدم لتاريخ التسجيل وتاريخ التشخيص.
     */
    public static function matchesPrecision(string $precisionField): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) use ($precisionField) {
            $precision = request()->input($precisionField);

            if (! is_string($value) || ! preg_match('/^\d{4}-(\d{2})-(\d{2})$/', $value, $parts)) {
                return;
            }

            if (($precision === 'month' && $parts[2] !== '01') || ($precision === 'year' && $parts[1].$parts[2] !== '0101')) {
                $fail('validation.date_precision')->translate();
            }
        };
    }

    /** سجل يخص المريض نفسه وغير محذوف. $current: القيمة المحفوظة تبقى مقبولة ولو حُذف سجلها، فلا يتعذر التعديل */
    public static function ownedBy(int $patientId, string $table, ?int $current = null): object
    {
        return Rule::exists($table, 'id')->where('patient_id', $patientId)
            ->where(fn ($query) => $query->where(fn ($q) => $q->whereNull('deleted_at')->orWhere('id', $current)));
    }

    /** الموعد القادم ضمن زيارة أو تسريبة */
    public static function nextAppointment(): array
    {
        return [
            'next_appointment.appointment_date' => ['required_with:next_appointment', 'date_format:Y-m-d'],
            'next_appointment.appointment_time' => ['nullable', 'date_format:H:i'],
        ];
    }

    /** تاريخ حدث طبي مضى */
    public static function pastDate(): array
    {
        return ['required', 'date_format:Y-m-d', 'after:1950-01-01', 'before_or_equal:'.Clinic::today()->toDateString()];
    }

    public static function doctor(): object
    {
        return Rule::exists('users', 'id');
    }

    /** 0 ثم من 1 إلى 10 بخطوة 0.5 */
    public static function edss(): Closure
    {
        return function (string $attribute, mixed $value, Closure $fail) {
            if (is_numeric($value) && $value != 0 && ($value < 1 || $value > 10 || fmod($value * 2, 1) != 0)) {
                $fail('validation.edss')->translate();
            }
        };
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
