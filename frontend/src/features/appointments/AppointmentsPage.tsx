import { useState } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight, Plus, RotateCw, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { clinicToday, countLabel } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { usePermissions } from '../auth/hooks'
import { lookupOptions, useLookups } from '../lookups/hooks'
import type { AppointmentQuery } from './api'
import { MonthlyView } from './calendar/MonthlyView'
import { periodOf, periodTitle, rangeError, readState, shift, STEP_LABELS, VIEWS, writeState, type CalendarState, type View } from './calendar/period'
import { DailyView, ListView, WeeklyView } from './calendar/views'
import { AppointmentPanel } from './components/AppointmentPanel'
import { APPOINTMENT_COUNT, usePanel } from './shared'
import { PatientPicker, type PickedPatient } from './components/PatientPicker'
import { useAppointments, useStatusChange } from './hooks'
import { field, primaryButton, secondaryButton } from './ui'
import { formatClock } from './clock'
import { addDays, diffDays } from './dates'

/**
 * إدارة المواعيد: يومي وأسبوعي وشهري وقائمة. العرض والتاريخ والفلاتر في الرابط (الرجوع والتقدّم وإعادة
 * التحميل تحافظ عليها)، والمريض المختار للفلترة في ذاكرة الصفحة فقط فلا يظهر في الرابط.
 */
export default function AppointmentsPage() {
  usePageTitle('إدارة المواعيد')
  const { can } = usePermissions()
  const lookups = useLookups()
  const [params, setParams] = useSearchParams()
  const state = readState(params)
  const [patient, setPatient] = useState<PickedPatient | null>(null)
  // اليوم المختار في الشهر: يعود إلى التاريخ الحالي عند التنقل بين الأشهر
  const [picked, setPicked] = useState<{ base: string; day: string } | null>(null)
  const selected = picked && picked.base === state.date ? picked.day : state.date
  const { panel, setPanel, open } = usePanel()
  const statusChange = useStatusChange()
  const today = clinicToday()
  const manage = can('care.manage')

  const period = periodOf(state)
  const invalid = state.view === 'list' ? rangeError(state.from, state.to) : null
  const query: AppointmentQuery = { ...period, type: state.type || undefined, status: state.status || undefined, patient_id: patient?.id }
  const appointments = useAppointments(query, invalid === null)
  const rows = appointments.data ?? []

  function go(next: Partial<CalendarState>, replace = false) {
    setParams(writeState({ ...state, ...next }), { replace })
  }

  const filtered = state.type !== '' || state.status !== '' || patient !== null
  const book = manage ? (date: string) => setPanel({ kind: 'create', date }) : undefined
  const viewProps = { rows, today, statusChange, onOpen: open, onBook: book }

  return (
    <div className="mx-auto max-w-7xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
            <CalendarClock className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-semibold">إدارة المواعيد</h1>
            <p className="mt-0.5 text-sm text-navy-800/65">مواعيد المتابعة والتسريب بتوقيت العيادة (دمشق).</p>
          </div>
        </div>
        {manage && (
          <button type="button" className={primaryButton} onClick={() => setPanel({ kind: 'create', date: state.view === 'month' ? selected : state.date })}>
            <Plus className="size-4" aria-hidden="true" />
            حجز موعد جديد
          </button>
        )}
      </header>

      <Card className="mt-6 overflow-hidden" aria-labelledby="period-title">
        <div className="space-y-3 px-4 pt-4 pb-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={secondaryButton} onClick={() => go(state.view === 'list' ? { from: today, to: addDays(today, diffDays(state.from, state.to)) } : { date: today })}>
                اليوم
              </button>
              <div className="flex">
                <button type="button" aria-label={STEP_LABELS[state.view].previous} className={`${secondaryButton} rounded-e-none px-2.5`} onClick={() => go(shift(state, -1))}>
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
                <button type="button" aria-label={STEP_LABELS[state.view].next} className={`${secondaryButton} -ms-px rounded-s-none px-2.5`} onClick={() => go(shift(state, 1))}>
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
              </div>
              <h2 id="period-title" aria-live="polite" className="font-display text-lg font-semibold">
                {periodTitle(state)}
              </h2>
            </div>
            <div role="group" aria-label="طريقة العرض" className="flex rounded-xl bg-navy-800/[0.05] p-1">
              {VIEWS.map((view) => (
                <button
                  key={view.key}
                  type="button"
                  aria-pressed={state.view === view.key}
                  onClick={() => go({ view: view.key as View, ...(view.key === 'list' ? { from: state.date, to: '' } : {}) })}
                  className={`min-h-9 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-myelin-500 ${
                    state.view === view.key ? 'bg-white text-navy-800 shadow-sm' : 'text-navy-800/65 hover:text-navy-800'
                  }`}
                >
                  {view.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
            {state.view === 'list' ? (
              <>
                <DateInput label="من تاريخ" value={state.from} onChange={(from) => go({ from }, true)} />
                <DateInput label="إلى تاريخ" value={state.to} onChange={(to) => go({ to }, true)} />
              </>
            ) : (
              <DateInput label="الانتقال إلى تاريخ" value={state.date} onChange={(date) => go({ date })} />
            )}
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-navy-800/85">نوع الموعد</span>
              <select className={field} value={state.type} onChange={(event) => go({ type: event.target.value }, true)}>
                <option value="">كل الأنواع</option>
                {lookupOptions(lookups.data, 'appointment_type').map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label_ar}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-navy-800/85">الحالة</span>
              <select className={field} value={state.status} onChange={(event) => go({ status: event.target.value }, true)}>
                <option value="">كل الحالات</option>
                {lookupOptions(lookups.data, 'appointment_status').map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label_ar}
                  </option>
                ))}
              </select>
            </label>
            <div className={state.view === 'list' ? '' : 'lg:col-span-2'}>
              <PatientPicker value={patient} onChange={setPatient} label="مريض محدد" filter />
            </div>
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-1">
              {filtered && (
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() => {
                    setPatient(null)
                    go({ type: '', status: '' }, true)
                  }}
                >
                  <X className="size-4" aria-hidden="true" />
                  مسح الفلاتر
                </button>
              )}
              <button type="button" className={secondaryButton} disabled={appointments.isFetching || invalid !== null} onClick={() => void appointments.refetch()}>
                <RotateCw className={`size-4 ${appointments.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
                تحديث
              </button>
            </div>
          </div>

          <p className="text-xs text-navy-800/60" role="status">
            {invalid
              ? null
              : appointments.isPending
                ? 'جارٍ التحميل…'
                : appointments.data
                  ? `${rows.length === 0 ? 'لا مواعيد' : countLabel(rows.length, APPOINTMENT_COUNT)}${filtered ? ' مطابقة للفلاتر' : ''} · آخر تحديث ${formatClock(appointments.dataUpdatedAt)}`
                  : null}
          </p>
        </div>

        {invalid ? (
          <p role="alert" className="border-t border-navy-800/[0.06] px-5 py-6 text-sm text-crimson-600">
            {invalid}
          </p>
        ) : appointments.isPending ? (
          <div role="status" aria-label="جارٍ تحميل المواعيد" className="space-y-2 border-t border-navy-800/[0.06] px-5 py-4">
            {[0, 1, 2, 3, 4].map((index) => (
              <Skeleton key={index} className="h-11 w-full" />
            ))}
          </div>
        ) : appointments.isError && !appointments.data ? (
          <div className="border-t border-navy-800/[0.06]">
            <InlineError message={`تعذّر تحميل المواعيد. ${appointments.error.message}`} onRetry={() => void appointments.refetch()} />
          </div>
        ) : state.view === 'month' ? (
          <MonthlyView
            {...viewProps}
            date={state.date}
            selected={selected}
            onSelect={(day) => setPicked({ base: state.date, day })}
            onOpenDay={(date) => go({ view: 'day', date })}
          />
        ) : state.view === 'week' ? (
          <WeeklyView {...viewProps} date={state.date} onOpenDay={(date) => go({ view: 'day', date })} />
        ) : state.view === 'day' ? (
          <DailyView {...viewProps} date={state.date} />
        ) : (
          <ListView {...viewProps} />
        )}
      </Card>

      <AppointmentPanel panel={panel} onChange={setPanel} latest={(id) => rows.find((row) => row.id === id)} />
    </div>
  )
}

function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-navy-800/85">{label}</span>
      <input
        type="date"
        dir="ltr"
        value={value}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value)
        }}
        className={`${field} text-left tabular-nums`}
      />
    </label>
  )
}
