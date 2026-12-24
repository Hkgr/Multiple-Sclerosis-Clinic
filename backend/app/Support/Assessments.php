<?php

namespace App\Support;

use App\Http\Requests\FormRules;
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
}
