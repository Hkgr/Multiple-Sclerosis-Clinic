import { useCallback, useState } from 'react'
import { ClipboardList, Info, RotateCw, Search, TriangleAlert, UserPlus } from 'lucide-react'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { clinicToday, formatCount } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { usePermissions } from '../auth/hooks'
import type { Appointment } from './api'
import { formatClock } from './clock'
import { formatDay } from './dates'
import { RECEPTION_REFRESH_MS, useReceptionDay, useStatusChange } from './hooks'
import { AppointmentActions, type OpenPanel } from './components/AppointmentActions'
import { AppointmentPanel } from './components/AppointmentPanel'
import { AppointmentStatusBadge, EdssValue, InfusionSummary, PatientLine, TimeText, TreatmentText, TypeTag } from './components/bits'
import { Drawer } from './components/Drawer'
import { WalkInForm } from './components/WalkInForm'
import { usePanel, useDiagnosisLabel } from './shared'
import { field, primaryButton, secondaryButton, th } from './ui'

/** البطاقات والتبويبات: الكل ثم كل حالة. «مكتمل» تأتي من حفظ الزيارة أو التسريبة فقط */
const FILTERS = [
  { key: 'all', card: 'إجمالي مواعيد اليوم', tab: 'الكل' },
  { key: 'scheduled', card: 'مجدول', tab: 'المجدولون' },
  { key: 'waiting', card: 'في الانتظار', tab: 'في الانتظار' },
  { key: 'with_doctor', card: 'عند الطبيب', tab: 'عند الطبيب' },
  { key: 'completed', card: 'مكتمل', tab: 'المكتملون' },
  { key: 'missed', card: 'لم يحضر', tab: 'لم يحضروا' },
  { key: 'cancelled', card: 'ملغى', tab: 'الملغاة' },
] as const

type Filter = (typeof FILTERS)[number]['key']

const CARD_TONE: Record<Filter, string> = {
  all: 'text-navy-800',
  scheduled: 'text-navy-800',
  waiting: 'text-[#7a5310]',
  with_doctor: 'text-myelin-600',
  completed: 'text-myelin-600',
  missed: 'text-crimson-600',
  cancelled: 'text-navy-800/60',
}

const WALK_IN_GUARD = {
  dirty: 'في نموذج الحضور دون موعد قيم لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'حُجز موعد اليوم ولم يُسجَّل الحضور بعد. أكمل تسجيل الحضور قبل المغادرة.',
  pending: 'يُحفظ الحضور الآن. انتظر حتى ينتهي.',
}

/**
 * استقبال المرضى: مواعيد اليوم كاملة من الخادم (بتوقيت دمشق)، والأعداد تُحسب منها هي نفسها.
 * تتحدّث كل 30 ثانية والشاشة ظاهرة، وفشل التحديث يُبقي آخر بيانات ناجحة مع تحذير.
 * لا يخزّن النظام وقت الوصول ولا ترتيب الانتظار: الترتيب بوقت الموعد، كما يُقال للمستخدم.
 */
export default function ReceptionPage() {
  usePageTitle('استقبال المرضى')
  const { can } = usePermissions()
  const day = useReceptionDay()
  const statusChange = useStatusChange()
  const { panel, setPanel, open } = usePanel()
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [walkIn, setWalkIn] = useState(false)
  const [walkInBusy, setWalkInBusy] = useState(false)
  const [askClose, setAskClose] = useState(false)
  const manage = can('care.manage')
  const today = clinicToday()
  const rows = day.data ?? []
  const { dialog } = useWorkGuard({ page: walkIn && walkInBusy ? 'dirty' : 'clean' })

  const counts = Object.fromEntries(FILTERS.map(({ key }) => [key, key === 'all' ? rows.length : rows.filter((row) => row.status === key).length])) as Record<Filter, number>
  const term = search.trim()
  const shown = rows.filter((row) => (filter === 'all' || row.status === filter) && (!term || row.patient.full_name.includes(term) || row.patient.code.toLowerCase().includes(term.toLowerCase())))
  const stale = day.isError && day.data !== undefined

  const onBusy = useCallback((busy: boolean) => setWalkInBusy(busy), [])
  function closeWalkIn() {
    if (walkInBusy) setAskClose(true)
    else setWalkIn(false)
  }

  return (
    <div className="mx-auto max-w-7xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
            <ClipboardList className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-semibold">استقبال المرضى</h1>
            <p className="mt-0.5 text-sm text-navy-800/65">{formatDay(today)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-navy-800/60" aria-live="polite">
            آخر تحديث {formatClock(day.dataUpdatedAt)} · يتحدّث كل {RECEPTION_REFRESH_MS / 1000} ثانية
          </p>
          <button type="button" className={secondaryButton} disabled={day.isFetching} onClick={() => void day.refetch()}>
            <RotateCw className={`size-4 ${day.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            تحديث
          </button>
          {manage && (
            <button
              type="button"
              className={primaryButton}
              onClick={() => {
                setAskClose(false)
                setWalkIn(true)
              }}
            >
              <UserPlus className="size-4" aria-hidden="true" />
              تسجيل حضور دون موعد مسبق
            </button>
          )}
        </div>
      </header>

      {stale && (
        <p role="alert" className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          تعذّر تحديث القائمة ({day.error.message}). المعروض هو آخر بيانات ناجحة من الساعة {formatClock(day.dataUpdatedAt)}، وقد لا يطابق الوضع الحالي.
        </p>
      )}

      <div role="group" aria-label="ملخص مواعيد اليوم (اختر لتصفية القائمة)" className="mt-5 grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-2.5 lg:grid-cols-7">
        {FILTERS.map(({ key, card }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-2xl bg-white px-3 py-2 text-start sm:px-4 sm:py-3 shadow-[0_1px_2px_rgb(11_42_74/0.06)] ring-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 ${
              filter === key ? 'ring-2 ring-myelin-500' : 'ring-navy-800/[0.06] hover:ring-navy-800/20'
            } ${key === 'all' ? 'col-span-3 sm:col-span-1' : ''}`}
          >
            <span className="block text-xs font-medium text-navy-800/65">{card}</span>
            <span className={`mt-0.5 block font-display text-xl font-semibold tabular-nums sm:mt-1 sm:text-2xl ${CARD_TONE[key]}`}>{day.data ? formatCount(counts[key]) : '—'}</span>
          </button>
        ))}
      </div>

      <Card className="mt-5 overflow-hidden" aria-labelledby="queue-title">
        <div className="space-y-3 px-4 pt-4 pb-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="queue-title" className="font-display text-base font-semibold">
              قائمة اليوم{filter !== 'all' && `: ${FILTERS.find((item) => item.key === filter)?.tab}`}
            </h2>
            <label className="relative w-full sm:w-64">
              <span className="sr-only">بحث في قائمة اليوم بالاسم أو الرمز</span>
              <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-navy-800/40" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="بحث في قائمة اليوم" className={`${field} ps-9`} />
            </label>
          </div>
          <div role="group" aria-label="تصفية حسب الحالة" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {FILTERS.map(({ key, tab }) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-myelin-500 ${
                  filter === key ? 'bg-navy-800 text-white' : 'text-navy-800/70 hover:bg-navy-800/5'
                }`}
              >
                {tab}
                <span className={`rounded-md px-1.5 text-xs tabular-nums ${filter === key ? 'bg-white/20' : 'bg-navy-800/[0.06]'}`}>{day.data ? formatCount(counts[key]) : '—'}</span>
              </button>
            ))}
          </div>
          <p className="flex items-start gap-1.5 text-xs text-navy-800/60">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            الترتيب حسب وقت الموعد، والمواعيد بلا وقت في آخر القائمة. لا يسجّل النظام وقت وصول المريض، فهذا ليس ترتيب الوصول.
          </p>
        </div>

        {day.isPending ? (
          <div role="status" aria-label="جارٍ تحميل مواعيد اليوم" className="space-y-2 border-t border-navy-800/[0.06] px-5 py-4">
            {[0, 1, 2, 3, 4].map((index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : day.isError && !day.data ? (
          <div className="border-t border-navy-800/[0.06]">
            <InlineError message={`تعذّر تحميل مواعيد اليوم. ${day.error.message}`} onRetry={() => void day.refetch()} />
          </div>
        ) : shown.length === 0 ? (
          <p className="border-t border-navy-800/[0.06] px-5 py-10 text-center text-sm text-navy-800/65">
            {rows.length === 0 ? 'لا مواعيد مسجّلة لليوم.' : term ? 'لا مرضى مطابقون للبحث في هذه القائمة.' : 'لا مواعيد بهذه الحالة الآن.'}
          </p>
        ) : (
          <Queue rows={shown} today={today} statusChange={statusChange} onOpen={open} />
        )}
      </Card>

      <AppointmentPanel panel={panel} onChange={setPanel} latest={(id) => rows.find((row) => row.id === id)} />
      <Drawer open={walkIn} title="تسجيل حضور دون موعد مسبق" description="ابحث عن المريض، ثم سجّل حضوره على موعده اليوم أو احجز له موعداً لليوم." onRequestClose={closeWalkIn}>
        {askClose && (
          <div role="alert" className="mb-4 space-y-3 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            <p>لم يكتمل تسجيل الحضور. إن أغلقت الآن قد يبقى موعد اليوم دون تسجيل حضور.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" autoFocus className={primaryButton} onClick={() => setAskClose(false)}>
                البقاء
              </button>
              <button
                type="button"
                className={secondaryButton}
                onClick={() => {
                  setAskClose(false)
                  setWalkIn(false)
                }}
              >
                إغلاق
              </button>
            </div>
          </div>
        )}
        {walkIn && <WalkInForm onBusyChange={onBusy} onDone={() => setWalkIn(false)} />}
      </Drawer>
      <GuardDialog open={dialog.open} work={dialog.work} messages={WALK_IN_GUARD} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}

/** جدول تشغيلي مضغوط على الشاشات الواسعة، وبطاقات على الجوال */
function Queue({ rows, today, statusChange, onOpen }: { rows: Appointment[]; today: string; statusChange: ReturnType<typeof useStatusChange>; onOpen: OpenPanel }) {
  const diagnosis = useDiagnosisLabel()
  return (
    <>
      <table className="hidden w-full text-sm lg:table">
        <caption className="sr-only">قائمة مواعيد اليوم</caption>
        <thead className="bg-mist-50/70 text-xs text-navy-800/60">
          <tr>
            <th scope="col" className={`ps-5 ${th}`}>الوقت</th>
            <th scope="col" className={th}>المريض</th>
            <th scope="col" className={th}>نوع الموعد</th>
            <th scope="col" className={th}>التشخيص</th>
            <th scope="col" className={th}>EDSS</th>
            <th scope="col" className={th}>العلاج الحالي</th>
            <th scope="col" className={th}>الحالة</th>
            <th scope="col" className={`pe-5 text-end ${th}`}>الإجراءات</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((appointment) => (
            <tr key={appointment.id} className="border-t border-navy-800/[0.06] align-top hover:bg-mist-50/60">
              <td className="py-3 ps-5 pe-3 whitespace-nowrap">
                <TimeText time={appointment.appointment_time} />
              </td>
              <th scope="row" className="max-w-52 px-3 py-3 text-start font-normal">
                <PatientLine patient={appointment.patient} details />
              </th>
              <td className="max-w-64 px-3 py-3">
                <TypeTag appointment={appointment} />
                {appointment.infusion && (
                  <div className="mt-1.5">
                    <InfusionSummary infusion={appointment.infusion} compact />
                  </div>
                )}
              </td>
              <td className="px-3 py-3 text-navy-800/80">{diagnosis(appointment.patient) ?? <span className="text-xs text-navy-800/50">لم يُسجَّل</span>}</td>
              <td className="px-3 py-3">
                <EdssValue edss={appointment.patient.edss} change={appointment.patient.edss_change} />
              </td>
              <td className="max-w-40 px-3 py-3 text-navy-800/80">
                <TreatmentText treatment={appointment.patient.treatment} />
              </td>
              <td className="px-3 py-3">
                <AppointmentStatusBadge status={appointment.status} />
              </td>
              <td className="py-2.5 ps-3 pe-4">
                <AppointmentActions appointment={appointment} today={today} statusChange={statusChange} onOpen={onOpen} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-navy-800/[0.06] border-t border-navy-800/[0.06] lg:hidden" aria-label="قائمة مواعيد اليوم">
        {rows.map((appointment) => (
          <li key={appointment.id} className="space-y-2 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="w-12 shrink-0 pt-0.5 text-sm">
                  <TimeText time={appointment.appointment_time} />
                </span>
                <PatientLine patient={appointment.patient} details />
              </div>
              <AppointmentStatusBadge status={appointment.status} />
            </div>
            <div className="space-y-1 ps-15 text-sm">
              <TypeTag appointment={appointment} />
              <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-navy-800/75">
                <span>{diagnosis(appointment.patient) ?? 'التشخيص لم يُسجَّل'}</span>
                <span>
                  EDSS: <EdssValue edss={appointment.patient.edss} change={appointment.patient.edss_change} />
                </span>
                <span>
                  <TreatmentText treatment={appointment.patient.treatment} />
                </span>
              </p>
              {appointment.infusion && <InfusionSummary infusion={appointment.infusion} compact />}
            </div>
            <div className="ps-15">
              <AppointmentActions appointment={appointment} today={today} statusChange={statusChange} onOpen={onOpen} />
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
