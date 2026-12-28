import { CalendarDays, CalendarPlus, Stethoscope, Syringe } from 'lucide-react'
import { countLabel, formatCount, formatTime } from '../../../lib/format'
import { APPOINTMENT_COUNT } from '../shared'
import type { Appointment } from '../api'
import { formatDay, monthGrid, sameMonth, WEEKDAYS } from '../dates'
import { AppointmentTable } from '../components/AppointmentTable'
import { secondaryButton } from '../ui'
import type { ViewProps } from './views'

/** معاينات في الخلية على الشاشات الواسعة، والباقي «+N أخرى» */
const PREVIEWS = 2

/**
 * شهر كامل: ستة أسابيع تبدأ بالأحد. كل خلية تعرض عدد مواعيد المتابعة والتسريب (أيقونة ورقم)،
 * ومعاينتين بالوقت والاسم فقط (لا هاتف ولا رقم وطني ولا تفاصيل سريرية). اختيار يوم يعرض مواعيده تحت الشبكة.
 */
export function MonthlyView({ date, selected, onSelect, rows, today, onBook, onOpenDay, ...table }: ViewProps & {
  date: string
  selected: string
  onSelect: (date: string) => void
  onOpenDay: (date: string) => void
}) {
  const days = monthGrid(date)
  const byDay = new Map<string, Appointment[]>()
  for (const row of rows) byDay.set(row.appointment_date, [...(byDay.get(row.appointment_date) ?? []), row])
  const chosen = byDay.get(selected) ?? []

  return (
    <div>
      <div role="grid" aria-label="المواعيد في الشهر" className="border-t border-navy-800/[0.06]">
        <div role="row" className="grid grid-cols-7 bg-mist-50/70 text-center text-xs font-medium text-navy-800/60">
          {WEEKDAYS.map((name) => (
            <div key={name} role="columnheader" className="py-2">
              <span className="max-sm:hidden">{name}</span>
              <span className="sm:hidden" aria-hidden="true">
                {name.replace('ال', '').slice(0, 2)}
              </span>
              <span className="sr-only sm:hidden">{name}</span>
            </div>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div key={week} role="row" className="grid grid-cols-7">
            {days.slice(week * 7, week * 7 + 7).map((day) => {
              const items = byDay.get(day) ?? []
              const inMonth = sameMonth(day, date)
              const isToday = day === today
              const isSelected = day === selected
              const followUps = items.filter((item) => item.appointment_type === 'follow_up').length
              const infusions = items.length - followUps
              return (
                <div
                  key={day}
                  role="gridcell"
                  aria-selected={isSelected}
                  className={`relative min-h-16 border-e border-b border-navy-800/[0.06] p-1 sm:min-h-28 sm:p-1.5 ${inMonth ? 'bg-white' : 'bg-mist-50/60'} ${
                    isSelected ? 'ring-2 ring-myelin-500 ring-inset' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(day)}
                    aria-label={`${formatDay(day)}${isToday ? '، اليوم' : ''}: ${items.length === 0 ? 'لا مواعيد' : countLabel(items.length, APPOINTMENT_COUNT)}`}
                    aria-current={isToday ? 'date' : undefined}
                    className="flex w-full items-center justify-between gap-1 rounded-md text-start focus-visible:outline-2 focus-visible:outline-myelin-500"
                  >
                    <span
                      className={`grid size-7 place-items-center rounded-full text-sm tabular-nums ${
                        isToday ? 'bg-navy-800 font-semibold text-white' : inMonth ? 'font-medium text-navy-800' : 'text-navy-800/40'
                      }`}
                    >
                      {Number(day.slice(8))}
                    </span>
                    {items.length > 0 && (
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-navy-800/70" aria-hidden="true">
                        {followUps > 0 && (
                          <span className="inline-flex items-center gap-0.5">
                            <Stethoscope className="size-3" />
                            {followUps}
                          </span>
                        )}
                        {infusions > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-myelin-600">
                            <Syringe className="size-3" />
                            {infusions}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                  <ul className="mt-1 hidden space-y-0.5 sm:block">
                    {items.slice(0, PREVIEWS).map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => table.onOpen('details', item)}
                          className={`flex w-full min-w-0 items-center gap-1 rounded-md px-1 py-0.5 text-start text-[11px] leading-tight hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-myelin-500 ${
                            item.appointment_type === 'infusion' ? 'bg-myelin-500/[0.08]' : 'bg-navy-800/[0.04]'
                          } ${item.status === 'cancelled' ? 'text-navy-800/45 line-through' : ''}`}
                        >
                          <span className="sr-only">{item.appointment_type === 'infusion' ? 'تسريب: ' : 'متابعة: '}</span>
                          <bdi dir="ltr" className="shrink-0 tabular-nums">
                            {formatTime(item.appointment_time) ?? '—'}
                          </bdi>
                          <span className="truncate">{item.patient.full_name}</span>
                        </button>
                      </li>
                    ))}
                    {items.length > PREVIEWS && (
                      <li>
                        <button
                          type="button"
                          onClick={() => onSelect(day)}
                          className="w-full rounded-md px-1 py-0.5 text-start text-[11px] font-semibold text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
                        >
                          +{formatCount(items.length - PREVIEWS)} أخرى
                        </button>
                      </li>
                    )}
                  </ul>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 px-5 py-2 text-xs text-navy-800/60">
        <span className="inline-flex items-center gap-1">
          <Stethoscope className="size-3.5" aria-hidden="true" /> متابعة
        </span>
        <span className="inline-flex items-center gap-1 text-myelin-600">
          <Syringe className="size-3.5" aria-hidden="true" /> تسريب
        </span>
        <span>«—» موعد بلا وقت محدد</span>
      </p>

      <section aria-labelledby="selected-day" className="border-t border-navy-800/[0.06]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <h3 id="selected-day" className="font-display text-base font-semibold">
            {formatDay(selected)}
            <span className="text-sm font-normal text-navy-800/60"> · {chosen.length === 0 ? 'لا مواعيد' : countLabel(chosen.length, APPOINTMENT_COUNT)}</span>
          </h3>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={() => onOpenDay(selected)}>
              <CalendarDays className="size-4" aria-hidden="true" />
              العرض اليومي
            </button>
            {onBook && (
              <button type="button" className={secondaryButton} onClick={() => onBook(selected)}>
                <CalendarPlus className="size-4" aria-hidden="true" />
                حجز في هذا اليوم
              </button>
            )}
          </div>
        </div>
        {chosen.length > 0 && <AppointmentTable rows={chosen} caption={`مواعيد ${formatDay(selected)}`} today={today} {...table} />}
      </section>
    </div>
  )
}
