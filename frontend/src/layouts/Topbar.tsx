import { Bell, Menu } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ClinicMark } from '../components/brand/ClinicMark'
import { usePermissions } from '../features/auth/hooks'
import { useAlertsSummary } from '../features/dashboard/hooks'
import { formatCount, formatLongDate } from '../lib/format'

const iconButton =
  'relative grid size-11 place-items-center rounded-xl text-navy-800/75 transition-colors hover:bg-navy-800/5 hover:text-navy-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

function AlertsBell() {
  const { data } = useAlertsSummary()
  const unread = data?.unread ?? 0
  return (
    <Link
      to="/alerts"
      className={iconButton}
      aria-label={unread > 0 ? `التنبيهات: ${formatCount(unread)} غير مقروءة` : 'التنبيهات'}
    >
      <Bell className="size-5" strokeWidth={1.9} aria-hidden="true" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-1 end-1 grid h-4 min-w-4 place-items-center rounded-full bg-crimson-500 px-1 text-[10px] leading-none font-bold text-white ring-2 ring-mist-50"
        >
          {unread > 99 ? '99+' : formatCount(unread)}
        </span>
      )}
    </Link>
  )
}

export function Topbar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { can } = usePermissions()
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-navy-800/[0.07] bg-mist-50/85 px-3 backdrop-blur-md sm:px-6 lg:px-8">
      <button type="button" onClick={onOpenMenu} aria-label="فتح القائمة" aria-haspopup="dialog" className={`${iconButton} lg:hidden`}>
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <ClinicMark tone="light" animated={false} className="size-8 lg:hidden" />

      <div className="ms-auto flex items-center gap-2 sm:gap-4">
        <p className="hidden text-sm text-navy-800/65 sm:block">{formatLongDate()}</p>
        {can('patients.view') && <AlertsBell />}
      </div>
    </header>
  )
}
