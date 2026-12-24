<?php

use App\Enums\Permission;

// صلاحيات كل دور (roles.code). دور غير موجود هنا = بلا صلاحيات
return [
    'admin' => Permission::cases(),

    'doctor' => [
        Permission::ViewPatients,
        Permission::ManagePatients,
        Permission::ManageClinical,
        Permission::ManageCare,
        Permission::HandleAlerts,
        Permission::ViewReports,
        Permission::ExportData,
    ],

    'nurse' => [
        Permission::ViewPatients,
        Permission::ManageCare,
    ],

    'data_entry' => [
        Permission::ViewPatients,
        Permission::ManagePatients,
        Permission::ManageClinical,
        Permission::ManageCare,
    ],

    'researcher' => [
        Permission::ViewResearchData,
    ],
];
