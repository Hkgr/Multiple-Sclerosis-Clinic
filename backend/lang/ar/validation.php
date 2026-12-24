<?php

// القواعد المستخدمة حالياً فقط. ما لا يوجد هنا يظهر بالإنكليزية
return [
    'required' => 'حقل :attribute مطلوب.',
    'string' => 'حقل :attribute يجب أن يكون نصاً.',
    'email' => 'صيغة :attribute غير صحيحة.',
    'boolean' => 'قيمة :attribute غير صحيحة.',
    'exists' => 'قيمة :attribute غير موجودة.',
    'unique' => ':attribute مستخدم من قبل.',
    'confirmed' => 'تأكيد :attribute غير مطابق.',
    'current_password' => 'كلمة السر الحالية غير صحيحة.',
    'max' => ['string' => 'حقل :attribute يجب ألا يتجاوز :max حرفاً.'],
    'min' => ['string' => 'حقل :attribute يجب ألا يقل عن :min أحرف.'],
    'password' => [
        'letters' => ':attribute يجب أن تحوي حرفاً واحداً على الأقل.',
        'numbers' => ':attribute يجب أن تحوي رقماً واحداً على الأقل.',
    ],
    'attributes' => [
        'name' => 'الاسم',
        'email' => 'البريد الإلكتروني',
        'phone' => 'الهاتف',
        'password' => 'كلمة السر',
        'current_password' => 'كلمة السر الحالية',
        'role' => 'الدور',
        'is_active' => 'حالة الحساب',
    ],
];
