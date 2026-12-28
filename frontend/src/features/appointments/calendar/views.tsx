import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarPlus } from 'lucide-react'
import { countLabel, formatCount } from '../../../lib/format'
import type { Appointment } from '../api'
import { formatDay, weekDays } from '../dates'
import type { useStatusChange } from '../hooks'
import type { OpenPanel } from '../components/AppointmentActions'
import { AppointmentTable } from '../components/AppointmentTable'
import { APPOINTMENT_COUNT, splitByTime } from '../shared'
import { secondaryButton } from '../ui'

export type ViewProps = {
  rows: Appointment[]
  today: string
  statusChange: ReturnType<typeof useStatusChange>
  onOpen: OpenPanel
  /** حجز في يوم محدد، لمن يملك care.manage */
  onBook?: (date: string) => void
}

function UntimedHeading({ count }: { count: number }) {
  return (
    <h4 className="border-t border-navy-800/[0.06] bg-mist-50/70 px-5 py-2 text-xs font-semibold text-navy-800/70">
      بلا وقت محدد ({formatCount(count)}): تظهر بعد المواعيد المحددة الوقت
    </h4>
  )
}

/** يوم واحد بالترتيب الزمني، ثم المواعيد بلا وقت */
export function DailyView({ date, rows, onBook, ...table }: ViewProps & { date: string }) {
  const { timed, untimed } = splitByTime(rows)
  if (rows.length === 0) return <Empty text={`لا مواعيد في ${formatDay(date)}.`} action={onBook && <BookButton onClick={() => onBook(date)} />} />
  return (
    <div className="border-t border-navy-800/[0.06]">
      {timed.length > 0 && <AppointmentTable rows={timed} caption={`مواعيد ${formatDay(date)}`} {...table} />}
      {untimed.length > 0 && (
        <>
          <UntimedHeading count={untimed.length} />
          <AppointmentTable rows={untimed} caption={`مواعيد بلا وقت في ${formatDay(date)}`} {...table} />
        </>
      )}
    </div>
  )
}

/** الأسبوع يوماً بيوم: كل يوم بمواعيده المرتبة بالوقت، ثم بلا وقت. لا ساعات عمل ولا مدد مفترضة */
export function WeeklyView({ date, rows, onBook, onOpenDay, ...table }: ViewProps & { date: string; onOpenDay: (date: string) => void }) {
  return (
    <div className="border-t border-navy-800/[0.06]">
      {weekDays(date).map((day) => {
        const items = rows.filter((row) => row.appointment_date === day)
        const { timed, untimed } = splitByTime(items)
        const isToday = day === table.today
        return (
          <section key={day} aria-labelledby={`week-${day}`} className="border-b border-navy-800/[0.06] last:border-b-0">
            <div className={`flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 ${isToday ? 'bg-myelin-500/[0.06]' : 'bg-mist-50/50'}`}>
              <h3 id={`week-${day}`} className="text-sm font-semibold">
                <button type="button" className="rounded-md hover:underline focus-visible:outline-2 focus-visible:outline-myelin-500" onClick={() => onOpenDay(day)}>
                  {formatDay(day, { year: false })}
                </button>
                {isToday && <span className="ms-2 rounded-md bg-navy-800 px-1.5 py-0.5 text-[11px] text-white">اليوم</span>}
                <span className="ms-2 text-xs font-normal text-navy-800/60">{items.length === 0 ? 'لا مواعيد' : countLabel(items.length, APPOINTMENT_COUNT)}</span>
              </h3>
              {onBook && (
                <button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500" onClick={() => onBook(day)}>
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                  حجز<span className="sr-only"> في {formatDay(day)}</span>
                </button>
              )}
            </div>
            {timed.length > 0 && <AppointmentTable rows={timed} caption={`مواعيد ${formatDay(day)}`} {...table} />}
            {untimed.length > 0 && (
              <>
                <UntimedHeading count={untimed.length} />
                <AppointmentTable rows={untimed} caption={`مواعيد بلا وقت في ${formatDay(day)}`} {...table} />
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}

type Sort = { column: 'date' | 'patient'; direction: 'asc' | 'desc' }

/**
 * كل مواعيد الفترة (الخادم يرجعها كاملة، بلا صفحات)، فالترتيب هنا على النتيجة الكاملة لا على جزء منها.
 * الافتراضي ترتيب الخادم: التاريخ ثم الوقت، وبلا وقت في آخر اليوم.
 */
export function ListView({ rows, onBook, ...table }: ViewProps) {
  const [sort, setSort] = useState<Sort>({ column: 'date', direction: 'asc' })
  if (rows.length === 0) return <Empty text="لا مواعيد مطابقة في هذه الفترة." action={onBook && <BookButton onClick={() => onBook(table.today)} />} />

  const sorted =
    sort.column === 'date'
      ? sort.direction === 'asc'
        ? rows
        : [...rows].reverse()
      : [...rows].sort((a, b) => a.patient.full_name.localeCompare(b.patient.full_name, 'ar') * (sort.direction === 'asc' ? 1 : -1))

  const header = (column: Sort['column'], label: string) => {
    const active = sort.column === column
    const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown
    return (
      <button
        type="button"
        aria-label={`ترتيب حسب ${label}${active ? (sort.direction === 'asc' ? '، تصاعدي' : '، تنازلي') : ''}`}
        onClick={() => setSort({ column, direction: active && sort.direction === 'asc' ? 'desc' : 'asc' })}
        className="inline-flex items-center gap-1 rounded-md font-medium hover:text-navy-800 focus-visible:outline-2 focus-visible:outline-myelin-500"
      >
        {label}
        <Icon className="size-3.5" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="border-t border-navy-800/[0.06]">
      <AppointmentTable rows={sorted} caption="قائمة المواعيد" withDate sortHeader={header} {...table} />
    </div>
  )
}

function BookButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={secondaryButton} onClick={onClick}>
      <CalendarPlus className="size-4" aria-hidden="true" />
      حجز موعد
    </button>
  )
}

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 border-t border-navy-800/[0.06] px-5 pt-8 pb-10 text-center">
      <p className="text-sm text-navy-800/65">{text}</p>
      {action}
    </div>
  )
}
