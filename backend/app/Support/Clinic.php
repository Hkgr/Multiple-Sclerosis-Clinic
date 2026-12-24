<?php

namespace App\Support;

use Illuminate\Support\Carbon;

class Clinic
{
    /** اليوم في العيادة. التطبيق يعمل بـ UTC، فلا تستخدم today() مباشرة */
    public static function today(): Carbon
    {
        return today(config('alerts.timezone'));
    }
}
