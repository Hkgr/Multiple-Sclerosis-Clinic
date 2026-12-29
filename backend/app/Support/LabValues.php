<?php

namespace App\Support;

use App\Models\LabTest;
use Closure;
use Illuminate\Support\Collection;

/**
 * قيم نتائج التحاليل وتحويلها إلى أعمدة lab_results: مشتركة بين طلب التحاليل (5.3) وتحاليل يوم التسريب ضمن التسريبة (3.3)،
 * فلا تتكرر قواعد الوحدات والقيم في مكانين. لا تفسير طبي: الحدود تكشف خطأ الوحدة فقط (LabPanel::MAX).
 */
class LabValues
{
    /**
     * @param  iterable<int|string, array{code: string, value: mixed}>  $results
     * @param  Collection<string, LabTest>  $tests  مفهرسة بالرمز
     * @param  Closure(int|string, string): void  $fail  رقم النتيجة في الطلب، والرسالة
     */
    public static function check(iterable $results, Collection $tests, Closure $fail): void
    {
        $results = collect($results);
        $failed = false;

        foreach ($results as $i => $result) {
            $test = $tests[$result['code']];
            $value = $result['value'];
            $valid = match ($test->result_type) {
                'numeric' => is_numeric($value) && $value >= 0,
                'qualitative' => in_array($value, ['negative', 'positive', 'not_done'], true),
                default => is_string($value) && mb_strlen($value) <= 255,
            };

            if (! $valid) {
                $fail($i, __('validation.lab_value', ['test' => $test->name_en]));
                $failed = true;
            } elseif ($test->result_type === 'numeric' && $value > $test->maxValue()) {
                $fail($i, __('validation.lab_unit', ['test' => $test->name_en, 'unit' => $test->unit]));
                $failed = true;
            }
        }

        // العدلات واللمفاويات جزء من الكريات البيض. الأكبر منها مكتوب غالباً بوحدة أخرى (800 بدل 0.8)
        $wbc = $results->firstWhere('code', 'WBC')['value'] ?? null;

        foreach (! $failed && $wbc !== null ? $results : [] as $i => $result) {
            if (in_array($result['code'], ['ANC', 'ALC'], true) && (float) $result['value'] > (float) $wbc) {
                $fail($i, __('validation.lab_above_wbc', ['test' => $result['code']]));
            }
        }
    }

    /**
     * النتائج بأعمدة lab_results
     *
     * @param  iterable<array{code: string, value: mixed}>  $results
     * @param  Collection<string, LabTest>  $tests
     */
    public static function rows(iterable $results, Collection $tests): array
    {
        return collect($results)->map(function (array $result) use ($tests) {
            $test = $tests[$result['code']];
            $value = $test->result_type === 'numeric' ? round((float) $result['value'], 3) : $result['value'];

            return ['test_id' => $test->id, $test->valueColumn() => $value];
        })->values()->all();
    }
}
