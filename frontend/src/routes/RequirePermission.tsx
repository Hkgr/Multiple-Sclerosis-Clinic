import { Lock } from 'lucide-react'
import { Link, Outlet } from 'react-router-dom'
import { usePermissions } from '../features/auth/hooks'
import type { Permission } from '../features/auth/types'

/**
 * إخفاء الصفحة عمّن لا يملك صلاحيتها (حسب permissions القادمة من الخادم).
 * هذا للعرض فقط: الخادم يرفض الطلب بـ 403 على أي حال.
 * مسار تخطيطي (layout route): يُحمَّل عند الحاجة ويعرض <Outlet/> لمن يملك الصلاحية.
 */
export default function RequirePermission({ permission }: { permission?: Permission | Permission[] }) {
  const { can } = usePermissions()
  // مصفوفة = كل الصلاحيات مطلوبة معاً (مثل تسجيل مريض: patients.manage و clinical.manage)
  const required = permission === undefined ? [] : Array.isArray(permission) ? permission : [permission]
  if (required.every(can)) return <Outlet />

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-navy-800/5 text-navy-800/70">
        <Lock className="size-6" aria-hidden="true" />
      </span>
      <h1 className="font-display text-xl font-semibold">لا تملك صلاحية الوصول إلى هذه الصفحة</h1>
      <p className="text-sm leading-relaxed text-navy-800/65">إذا كنت تحتاجها في عملك، تواصل مع مدير النظام.</p>
      <Link
        to="/dashboard"
        className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-5 text-sm font-medium text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
      >
        العودة إلى لوحة التحكم
      </Link>
    </div>
  )
}
