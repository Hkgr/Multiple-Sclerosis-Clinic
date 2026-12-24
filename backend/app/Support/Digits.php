<?php

namespace App\Support;

class Digits
{
    /** يحوّل الأرقام العربية والفارسية إلى 0-9، حتى يُحفظ الرقم الوطني والهاتف بشكل واحد. */
    public static function toAscii(mixed $value): mixed
    {
        return is_string($value)
            ? strtr($value, array_combine(mb_str_split('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'), [...range(0, 9), ...range(0, 9)]))
            : $value;
    }
}
