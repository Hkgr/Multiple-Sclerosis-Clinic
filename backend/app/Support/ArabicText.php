<?php

namespace App\Support;

/** بحث يتجاهل اختلاف كتابة الحروف: أحمد = احمد، فاطمة = فاطمه، ليلى = ليلي */
class ArabicText
{
    private const VARIANTS = ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', 'ؤ' => 'و', 'ئ' => 'ي'];

    public static function normalize(string $text): string
    {
        // حذف التشكيل والتطويل ثم توحيد الحروف
        return strtr(preg_replace('/[\x{064B}-\x{0652}\x{0640}]/u', '', $text), self::VARIANTS);
    }

    /** نفس التوحيد داخل SQL. $column اسم عمود من الكود، وليس من المستخدم. */
    public static function sqlNormalize(string $column): string
    {
        foreach (self::VARIANTS as $from => $to) {
            $column = "REPLACE($column, '$from', '$to')";
        }

        return $column;
    }
}
