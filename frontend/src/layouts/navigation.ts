import {
  Brain,
  CalendarClock,
  ChartColumn,
  FlaskConical,
  LayoutDashboard,
  ScrollText,
  ShieldAlert,
  Syringe,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react'
import type { Permission } from '../features/auth/types'

export type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  /** بلا صلاحية = لكل مستخدم مسجّل. الإظهار فقط؛ الخادم يتحقق في كل طلب. */
  permission?: Permission
  /** وصف قصير لصفحة «قيد البناء» إلى أن تُبنى الصفحة الفعلية */
  description?: string
  /** أزرار تظهر في صفحة القسم لمن يملك كل صلاحياتها */
  actions?: NavAction[]
}

export type NavAction = { to: string; label: string; permissions: Permission[] }

export type NavGroup = { label: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'العمل اليومي',
    items: [
      { to: '/dashboard', label: 'لوحة التحكم', icon: LayoutDashboard },
      {
        to: '/appointments',
        label: 'المواعيد والزيارات',
        icon: CalendarClock,
        permission: 'patients.view',
        description: 'جدول المواعيد وغرفة الانتظار، وتسجيل الزيارات والتقييم العصبي.',
      },
      {
        to: '/alerts',
        label: 'تنبيهات السلامة',
        icon: ShieldAlert,
        permission: 'patients.view',
        description: 'قائمة التنبيهات المفتوحة، وتعليمها كمقروءة أو تمت مراجعتها.',
      },
    ],
  },
  {
    label: 'السجل السريري',
    items: [
      {
        to: '/patients',
        label: 'المرضى',
        icon: Users,
        permission: 'patients.view',
        description: 'البحث في سجل المرضى، وتسجيل مريض جديد، وملف المريض الكامل.',
        // التسجيل يتضمن التشخيص، لذلك يحتاج الصلاحيتين كما في الخادم
        actions: [{ to: '/patients/new', label: 'إضافة مريض', permissions: ['patients.manage', 'clinical.manage'] }],
      },
      {
        to: '/treatments',
        label: 'العلاج والتسريبات',
        icon: Syringe,
        permission: 'patients.view',
        description: 'العلاجات المعدّلة لسير المرض وجدول التسريب ومتابعة الجرعات.',
      },
      {
        to: '/investigations',
        label: 'الرنين والتحاليل',
        icon: Brain,
        permission: 'patients.view',
        description: 'صور الرنين المغناطيسي والتحاليل المخبرية ومتابعة نتائجها.',
      },
    ],
  },
  {
    label: 'التحليل',
    items: [
      {
        to: '/reports',
        label: 'التقارير',
        icon: ChartColumn,
        permission: 'reports.view',
        description: 'مؤشرات العيادة: توزّع EDSS، والعلاجات، والانتكاسات عبر الزمن.',
      },
      {
        to: '/research',
        label: 'البحث العلمي',
        icon: FlaskConical,
        permission: 'research.view',
        description: 'بيانات مجهّلة الهوية لأغراض البحث العلمي.',
      },
    ],
  },
  {
    label: 'الإدارة',
    items: [
      {
        to: '/users',
        label: 'المستخدمون والأدوار',
        icon: UserCog,
        permission: 'users.manage',
        description: 'إضافة المستخدمين وتعديل أدوارهم وإيقاف الحسابات.',
      },
      {
        to: '/audit',
        label: 'سجل العمليات',
        icon: ScrollText,
        permission: 'audit.view',
        description: 'من اطّلع على ماذا ومتى، ومن عدّل أي سجل.',
      },
    ],
  },
]

/** الصفحات التي لم تُبنَ بعد: كل عنصر له وصف */
export const PLACEHOLDER_ITEMS = NAV_GROUPS.flatMap((group) => group.items).filter(
  (item): item is NavItem & { description: string } => item.description !== undefined,
)
