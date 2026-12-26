<?php

namespace App\Support;

use App\Http\Requests\FormRules;
use App\Models\Infusion;
use App\Models\Visit;
use Illuminate\Support\Arr;

class Assessments
{
    /** كل الحقول فارغة. "غير قادر على الإجراء" يُعدّ نتيجة. */
    public static function isEmpty(?array $data): bool
    {
        $values = Arr::only($data ?? [], array_keys(FormRules::assessment()));

        return collect($values)->except('t25fw_unable')->every(fn ($value) => blank($value)) && ! ($values['t25fw_unable'] ?? false);
    }

    /** t25fw_unable لا يقبل NULL */
    public static function normalize(array $data): array
    {
        return ['t25fw_unable' => (bool) ($data['t25fw_unable'] ?? false)] + $data;
    }

    /** تقييم ضمن زيارة أو تسريبة: يُنشأ أو يُعدَّل، ويُحذف إذا أُفرغ. */
    public static function save(Visit|Infusion $record, string $context, ?array $data, array $fixed): void
    {
        $assessment = $record->assessment()->first();

        if (self::isEmpty($data)) {
            $assessment?->delete();

            return;
        }

        $assessment ??= $record->assessment()->make(['patient_id' => $record->patient_id, 'context' => $context]);
        $assessment->fill([...self::normalize($data), ...$fixed])->save();
    }
}
