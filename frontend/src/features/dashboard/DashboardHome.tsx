import { CalendarClock, ShieldAlert, Users, UserRoundCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../../components/ui/PageState'
import { NAV_GROUPS } from '../../layouts/navigation'
import { formatCount, formatLongDate } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { useCurrentUser, usePermissions } from '../auth/hooks'
import { AlertsPanel } from './components/AlertsPanel'
import { KpiTile } from './components/KpiTile'
import { TodayAppointments } from './components/TodayAppointments'
import { useAlertsSummary, usePatientsTotal, useTodayAppointments } from './hooks'

function ClinicalOverview() {
  const patients = usePatientsTotal()
  const today = useTodayAppointments()
  const alerts = useAlertsSummary()

  const list = today.data ?? []
  const done = list.filter((a) => a.status === 'completed').length
  const remaining = list.filter((a) => ['scheduled', 'waiting', 'with_doctor'].includes(a.status)).length
  const waiting = list.filter((a) => a.status === 'waiting').length
  const withDoctor = list.filter((a) => a.status === 'with_doctor').length
  const critical = alerts.data?.levels.critical ?? 0

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiTile
          label="المرضى المسجّلون"
          icon={Users}
          value={patients.data}
          detail="في سجل العيادة"
          isPending={patients.isPending}
          isError={patients.isError}
          onRetry={() => void patients.refetch()}
        />
        <KpiTile
          label="مواعيد اليوم"
          icon={CalendarClock}
          value={list.length}
          detail={`${formatCount(done)} تمّت · ${formatCount(remaining)} متبقية`}
          isPending={today.isPending}
          isError={today.isError}
          onRetry={() => void today.refetch()}
        />
        <KpiTile
          label="في الانتظار الآن"
          icon={UserRoundCheck}
          value={waiting}
          detail={`${formatCount(withDoctor)} مع الطبيب`}
          isPending={today.isPending}
          isError={today.isError}
          onRetry={() => void today.refetch()}
        />
        <KpiTile
          label="تنبيهات مفتوحة"
          icon={ShieldAlert}
          value={alerts.data?.open}
          detail={`${formatCount(critical)} حرِجة · ${formatCount(alerts.data?.unread ?? 0)} غير مقروءة`}
          tone={critical > 0 ? 'alert' : 'default'}
          isPending={alerts.isPending}
          isError={alerts.isError}
          onRetry={() => void alerts.refetch()}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(19rem,1fr)]">
        <TodayAppointments />
        <AlertsPanel />
      </div>
    </>
  )
}

/** لمن لا يطّلع على بيانات المرضى (مثل الباحث): روابط سريعة لما تسمح به صلاحياته */
function QuickLinks() {
  const { can } = usePermissions()
  const items = NAV_GROUPS.flatMap((group) => group.items).filter(
    (item) => item.to !== '/dashboard' && (!item.permission || can(item.permission)),
  )

  if (items.length === 0) {
    return (
      <Card className="p-6 text-sm leading-relaxed text-navy-800/70">
        لا توجد أقسام متاحة لحسابك بعد. تواصل مع مدير النظام لتحديد صلاحياتك.
      </Card>
    )
  }

  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map(({ to, label, icon: Icon, description }) => (
        <li key={to}>
          <Link
            to={to}
            className="flex h-full items-start gap-3 rounded-2xl bg-white p-5 ring-1 ring-navy-800/[0.06] transition hover:ring-myelin-500/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
              <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
            </span>
            <span>
              <span className="block font-semibold">{label}</span>
              {description && <span className="mt-1 block text-sm leading-relaxed text-navy-800/65">{description}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export default function DashboardHome() {
  usePageTitle('لوحة التحكم')
  const { data: user } = useCurrentUser()
  const { can } = usePermissions()

  if (!user) return null

  return (
    <div className="mx-auto max-w-7xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-sm text-myelin-600">{user.role?.name_ar ?? 'بدون دور'}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">مرحباً، {user.name}</h1>
        </div>
        <p className="text-sm text-navy-800/60 sm:hidden">{formatLongDate()}</p>
      </header>

      {can('patients.view') ? <ClinicalOverview /> : <QuickLinks />}
    </div>
  )
}
