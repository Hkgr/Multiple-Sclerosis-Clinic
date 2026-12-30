<?php

// البيانات الأساسية: الأدوار والمستشفيات والأدوية والتحاليل
return [
    'roles' => [
        ['code' => 'admin', 'name_ar' => 'مدير النظام', 'name_en' => 'Administrator'],
        ['code' => 'doctor', 'name_ar' => 'طبيب', 'name_en' => 'Doctor'],
        ['code' => 'nurse', 'name_ar' => 'ممرض/ة', 'name_en' => 'Nurse'],
        ['code' => 'data_entry', 'name_ar' => 'مدخل بيانات', 'name_en' => 'Data entry'],
        ['code' => 'researcher', 'name_ar' => 'باحث', 'name_en' => 'Researcher'],
    ],
    'hospitals' => [
        ['code' => 'idlib_national', 'name_ar' => 'مستشفى إدلب الوطني', 'name_en' => 'Idlib National Hospital'],
        ['code' => 'idlib_university', 'name_ar' => 'مستشفى إدلب الجامعي', 'name_en' => 'Idlib University Hospital'],
    ],
    'medications' => [
        ['name_en' => 'Dimethyl fumarate', 'name_ar' => 'ثنائي ميثيل فومارات', 'route' => 'oral'],
        ['name_en' => 'Fingolimod', 'name_ar' => 'فينغوليمود', 'route' => 'oral'],
        ['name_en' => 'Cladribine', 'name_ar' => 'كلادريبين', 'route' => 'oral'],
        ['name_en' => 'Teriflunomide', 'name_ar' => 'تيريفلونومايد', 'route' => 'oral'],
        ['name_en' => 'Rituximab', 'name_ar' => 'ريتوكسيماب', 'route' => 'iv'],
        ['name_en' => 'Other', 'name_ar' => 'دواء آخر', 'route' => 'other'],
    ],
    'lab_tests' => [
        ['code' => 'WBC', 'name_ar' => 'الكريات البيض', 'name_en' => 'WBC', 'unit' => '×10³/µL', 'result_type' => 'numeric', 'sort_order' => 1],
        ['code' => 'HB', 'name_ar' => 'الخضاب', 'name_en' => 'Hemoglobin', 'unit' => 'g/dL', 'result_type' => 'numeric', 'sort_order' => 2],
        ['code' => 'PLT', 'name_ar' => 'الصفيحات', 'name_en' => 'Platelets', 'unit' => '×10³/µL', 'result_type' => 'numeric', 'sort_order' => 3],
        ['code' => 'ANC', 'name_ar' => 'العدلات', 'name_en' => 'Absolute neutrophil count', 'unit' => '×10³/µL', 'result_type' => 'numeric', 'sort_order' => 4],
        ['code' => 'ALC', 'name_ar' => 'اللمفاويات', 'name_en' => 'Absolute lymphocyte count', 'unit' => '×10³/µL', 'result_type' => 'numeric', 'sort_order' => 5],
        // IgG الكلي: أوقفت العيادة إدخاله (LabTest::RETIRED). يبقى الصف لنتائج تاريخية، والإيقاف في الكود فلا يعيده هذا الملف
        ['code' => 'IGG', 'name_ar' => 'الغلوبولين المناعي IgG', 'name_en' => 'Immunoglobulin G', 'unit' => 'g/L', 'result_type' => 'numeric', 'sort_order' => 6],
        ['code' => 'ALT', 'name_ar' => 'ناقلة الأمين ALT', 'name_en' => 'ALT', 'unit' => 'U/L', 'result_type' => 'numeric', 'sort_order' => 10],
        ['code' => 'AST', 'name_ar' => 'ناقلة الأمين AST', 'name_en' => 'AST', 'unit' => 'U/L', 'result_type' => 'numeric', 'sort_order' => 11],
        ['code' => 'CREATININE', 'name_ar' => 'الكرياتينين', 'name_en' => 'Creatinine', 'unit' => 'mg/dL', 'result_type' => 'numeric', 'sort_order' => 12],
        ['code' => 'VIT_D', 'name_ar' => 'فيتامين D', 'name_en' => 'Vitamin D 25-OH', 'unit' => 'ng/mL', 'result_type' => 'numeric', 'sort_order' => 13],
        ['code' => 'VIT_B12', 'name_ar' => 'فيتامين B12', 'name_en' => 'Vitamin B12', 'unit' => 'pg/mL', 'result_type' => 'numeric', 'sort_order' => 14],
        ['code' => 'TSH', 'name_ar' => 'الهرمون المنبه للدرق', 'name_en' => 'TSH', 'unit' => 'mIU/L', 'result_type' => 'numeric', 'sort_order' => 15],
        ['code' => 'HBSAG', 'name_ar' => 'المستضد السطحي لالتهاب الكبد B', 'name_en' => 'HBsAg', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 16],
        ['code' => 'ANTI_HBC', 'name_ar' => 'أضداد لب التهاب الكبد B', 'name_en' => 'Anti-HBc', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 17],
        ['code' => 'ANTI_HBS', 'name_ar' => 'أضداد سطح التهاب الكبد B', 'name_en' => 'Anti-HBs', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 18],
        ['code' => 'HIV', 'name_ar' => 'فيروس نقص المناعة', 'name_en' => 'HIV', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 19],
        ['code' => 'HCV', 'name_ar' => 'التهاب الكبد C', 'name_en' => 'HCV', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 20],
        ['code' => 'TB_QUANTIFERON', 'name_ar' => 'فحص السل - كوانتيفيرون', 'name_en' => 'TB - QuantiFERON', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 21],
        ['code' => 'TB_TUBERCULIN', 'name_ar' => 'فحص السل - توبركولين', 'name_en' => 'TB - tuberculin test', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 22],
        ['code' => 'TB_CHEST_XRAY', 'name_ar' => 'فحص السل - صورة الصدر', 'name_en' => 'TB - chest X-ray', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 23],
        ['code' => 'VZV_IGG', 'name_ar' => 'أضداد الحماق', 'name_en' => 'VZV IgG', 'unit' => null, 'result_type' => 'qualitative', 'sort_order' => 24],
    ],
];
