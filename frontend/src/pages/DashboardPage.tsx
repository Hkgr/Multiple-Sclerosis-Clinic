import { LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { ClinicLockup } from '../components/brand/ClinicLockup'
import { useCurrentUser, useLogout } from '../features/auth/hooks'

/** صفحة محمية مؤقتة للتحقق من المصادقة؛ لوحة التحكم الكاملة لاحقاً. */
export default function DashboardPage() {
  const { data: user } = useCurrentUser()
  const logout = useLogout()

  if (!user) return null

  return (
    <main className="min-h-svh bg-mist-50 px-5 py-8 text-navy-800 sm:px-8">
      <div className="mx-auto flex max-w-3xl flex-col gap-8">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <ClinicLockup tone="light" className="text-sm" />
          <button
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate(undefined, { onError: (error) => toast.error(error.message) })}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 font-medium transition hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
          >
            <LogOut className="size-4 -scale-x-100" aria-hidden="true" />
            {logout.isPending ? 'جارٍ تسجيل الخروج...' : 'تسجيل الخروج'}
          </button>
        </header>

        <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-navy-800/5 sm:p-8">
          <p className="text-sm text-myelin-600">تم تسجيل الدخول بنجاح</p>
          <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">مرحباً، {user.name}</h1>
          <dl className="mt-6 grid gap-4 text-sm sm:grid-cols-2">
            <div className="rounded-2xl bg-mist-50 p-4">
              <dt className="text-navy-800/65">الدور الوظيفي</dt>
              <dd className="mt-1 font-medium">{user.role?.name_ar ?? 'بدون دور'}</dd>
            </div>
            <div className="rounded-2xl bg-mist-50 p-4">
              <dt className="text-navy-800/65">البريد الإلكتروني</dt>
              <dd dir="ltr" className="mt-1 text-end font-medium">
                {user.email}
              </dd>
            </div>
          </dl>
          <p className="mt-6 text-sm leading-relaxed text-navy-800/65">
            هذه صفحة مؤقتة للتحقق من تسجيل الدخول، ولوحة التحكم الكاملة قيد البناء.
          </p>
        </section>
      </div>
    </main>
  )
}
