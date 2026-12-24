import { useLookupLabel } from '../../lookups/hooks'

// الحالة تُقرأ من النص والنقطة معاً، لا من اللون وحده
const STYLES: Record<string, string> = {
  scheduled: 'bg-navy-800/[0.06] text-navy-800/80 [--dot:var(--color-navy-600)]',
  waiting: 'bg-gold-400/20 text-[#7a5310] [--dot:var(--color-gold-500)]',
  with_doctor: 'bg-myelin-500/12 text-myelin-600 [--dot:var(--color-myelin-500)]',
  completed: 'bg-myelin-600/10 text-myelin-600 [--dot:var(--color-myelin-600)]',
  missed: 'bg-crimson-500/10 text-crimson-600 [--dot:var(--color-crimson-500)]',
  cancelled: 'bg-navy-800/[0.04] text-navy-800/55 line-through [--dot:var(--color-navy-800)]',
}

export function AppointmentStatus({ status }: { status: string }) {
  const label = useLookupLabel()
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${STYLES[status] ?? STYLES.scheduled}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-(--dot)" />
      {label('appointment_status', status)}
    </span>
  )
}
