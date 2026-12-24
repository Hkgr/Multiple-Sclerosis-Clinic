<?php

// قواعد التنبيهات. القيم الطبية تحددها العيادة
return [
    // اليوم حسب توقيت العيادة، لأن التطبيق يعمل بـ UTC
    'timezone' => 'Asia/Damascus',

    // أقصى عمر للتنبيهات قبل إعادة حسابها عند الطلب
    'refresh_minutes' => 10,

    'mri_months' => 12,

    // التسريبات خلال هذه الأيام تحتاج CBC لا يسبقها بأكثر من cbc_valid_days
    'infusion_days_ahead' => 7,
    'cbc_valid_days' => 30,

    // الانتكاسات الأقدم من ذلك لا تُنبَّه (بيانات قديمة تُدخل لاحقاً)
    'relapse_days' => 90,

    // فارغة عمداً حتى تعتمد العيادة الحدود. مثال على الشكل:
    // ['test' => 'ALC', 'below' => …, 'level' => 'warning', 'medications' => ['Fingolimod']],
    // test = lab_tests.code، وbelow أو above، وmedications اختياري (medications.name_en للعلاج الحالي)
    'lab_limits' => [],
];
