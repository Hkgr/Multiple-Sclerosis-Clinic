<?php

namespace App\Enums;

/** ما يستطيع المستخدم فعله. توزيعها على الأدوار في config/permissions.php */
enum Permission: string
{
    case ManageUsers = 'users.manage';
    case ViewAuditLog = 'audit.view';

    case ViewPatients = 'patients.view';
    case ManagePatients = 'patients.manage'; // التسجيل والبيانات الأساسية
    case DeletePatients = 'patients.delete';

    case ManageClinical = 'clinical.manage'; // التشخيص والزيارات وEDSS والعلاج والانتكاسات وMRI
    case ManageCare = 'care.manage'; // التسريبات والتحاليل واللقاحات والتثقيف والمواعيد

    case HandleAlerts = 'alerts.handle'; // إغلاق تنبيه بعد مراجعته. القراءة مع patients.view

    case ViewReports = 'reports.view';
    case ExportData = 'data.export';
    case ViewResearchData = 'research.view'; // بيانات بلا هوية، للمرضى الموافقين على البحث فقط
}
