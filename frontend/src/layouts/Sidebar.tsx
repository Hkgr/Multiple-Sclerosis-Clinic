import { useId } from 'react'
import { LogOut, X } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { toast } from 'sonner'
import { ClinicLockup } from '../components/brand/ClinicLockup'
import { useCurrentUser, useLogout, usePermissions } from '../features/auth/hooks'
import { NAV_GROUPS } from './navigation'

type SidebarProps = {
  /** يُستدعى بعد اختيار صفحة (لإغلاق القائمة على الجوال) */
  onNavigate?: () => void
  /** يظهر زر الإغلاق عند تمريره (نسخة الجوال) */
  onClose?: () => void
}

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-300'

export function Sidebar({ onNavigate, onClose }: SidebarProps) {
  const { data: user } = useCurrentUser()
  const { can } = usePermissions()
  const logout = useLogout()
  const id = useId()

  // كل مستخدم يرى ما تسمح به صلاحياته فقط، ومجموعة فارغة لا تظهر
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.permission || can(item.permission)),
  })).filter((group) => group.items.length > 0)

  return (
    <div className="flex h-full flex-col bg-navy-900 text-mist-50">
      <div className="flex items-start justify-between gap-3 px-5 pt-6 pb-5">
        <ClinicLockup tone="dark" className="text-[13px]" />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق القائمة"
            className={`-me-2 grid size-10 shrink-0 place-items-center rounded-xl text-mist-50/80 hover:bg-white/10 hover:text-white ${focusRing}`}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label="القائمة الرئيسية" className="flex-1 overflow-y-auto px-3 pb-4">
        {groups.map((group, index) => (
          <div key={group.label} className={index > 0 ? 'mt-5' : undefined}>
            <p id={`${id}-${index}`} className="px-3 pb-1.5 text-[11px] font-semibold text-mist-50/50">
              {group.label}
            </p>
            <ul aria-labelledby={`${id}-${index}`} className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    end={to === '/dashboard'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      `relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition-colors ${focusRing} ${
                        isActive
                          ? 'bg-white/10 font-semibold text-white before:absolute before:inset-y-2.5 before:start-0 before:w-[3px] before:rounded-full before:bg-myelin-400'
                          : 'text-mist-50/75 hover:bg-white/5 hover:text-white'
                      }`
                    }
                  >
                    <Icon className="size-[18px] shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {user && (
        <div className="border-t border-white/10 p-3">
          <div className="flex items-center gap-3 rounded-xl px-2 py-2">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-full bg-myelin-500/25 font-display text-sm font-semibold text-myelin-300 ring-1 ring-myelin-400/30"
            >
              {user.name.trim().charAt(0)}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-semibold text-white">{user.name}</p>
              <p className="mt-0.5 truncate text-xs text-mist-50/60">{user.role?.name_ar ?? 'بدون دور'}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate(undefined, { onError: (error) => toast.error(error.message) })}
            className={`mt-1 flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm text-mist-50/75 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-wait disabled:opacity-70 ${focusRing}`}
          >
            <LogOut className="size-[18px] -scale-x-100" strokeWidth={1.9} aria-hidden="true" />
            {logout.isPending ? 'جارٍ تسجيل الخروج...' : 'تسجيل الخروج'}
          </button>
        </div>
      )}
    </div>
  )
}
