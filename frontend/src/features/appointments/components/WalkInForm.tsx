import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, LoaderCircle } from 'lucide-react'
import { toApiError } from '../../../lib/apiError'
import { clinicToday, formatTime } from '../../../lib/format'
import { formatDay } from '../dates'
import { isUncertain } from '../../patients/api'
import { lookupOptions, useLookupLabel, useLookups } from '../../lookups/hooks'
import { appointmentError } from '../actions'
import {
  appointmentKeys,
  changeStatus,
  createAppointment,
  fetchAppointments,
  fetchLatest,
  isActive,
  isStale,
  newBookingAttempt,
  refreshAfterChange,
  type Appointment,
  type BookingAttempt,
} from '../api'
import { field, primaryButton, secondaryButton } from '../ui'
import { AppointmentStatusBadge, TimeText, TypeTag } from './bits'
import { SwitchPatientPrompt } from './integrity'
import { PatientPicker, type PickedPatient } from './PatientPicker'

/**
 * - created: موعد اليوم محفوظ (أُنشئ الآن، أو تأكد أنه هذه المحاولة)، وتسجيل الحضور لم يتم: الإعادة تسجّل الحضور فقط، بمعرّفه.
 * - uncertain: الحجز لم يتأكد. المحاولة مجمّدة، ولا حجز آخر ولا تغيير للمريض حتى يُتحقق منها أو يُتخلى عنها.
 * - taken: للمريض موعد اليوم من النوع نفسه لم تحفظه هذه المحاولة: يُعرض في مواعيد اليوم، ولا يُسجَّل الحضور عليه إلا بطلب صريح.
 * - review: الموعد الذي أعاده الخادم تغيّر بعد حجزه (حضر، أو أُلغي، أو نُقل، أو اكتمل…): لا يُسجَّل الحضور عليه تلقائياً.
 */
type Step =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'created'; appointment: Appointment; message: string | null }
  | { kind: 'uncertain'; attempt: BookingAttempt; checking: boolean; failed: boolean }
  | { kind: 'taken' }
  | { kind: 'review'; appointment: Appointment; message: string }
  | { kind: 'done'; appointment: Appointment }

/**
 * حضور دون موعد مسبق: ابحث عن المريض، فإن كان له موعد اليوم يُسجَّل حضوره عليه،
 * وإلا يُحجز له موعد لليوم ثم يُسجَّل حضوره (في الانتظار).
 */
export function WalkInForm({ onDone, onBusyChange }: { onDone: () => void; onBusyChange: (busy: boolean) => void }) {
  const queryClient = useQueryClient()
  const lookups = useLookups()
  const label = useLookupLabel()
  const today = clinicToday()
  const [patient, setPatient] = useState<PickedPatient | null>(null)
  const [type, setType] = useState('')
  const [visitType, setVisitType] = useState('')
  const [time, setTime] = useState('')
  const [notes, setNotes] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [askSwitch, setAskSwitch] = useState(false)
  const sending = useRef(false)
  const arriving = useRef(false)
  // المريض المعروض الآن: جواب يصل بعد تغييره لا يُطبَّق
  const patientRef = useRef<number | null>(null)
  const pick = (next: PickedPatient | null) => {
    patientRef.current = next?.id ?? null
    setPatient(next)
  }

  const existing = useQuery({
    queryKey: appointmentKeys.query({ patient_id: patient?.id, from: today, to: today }),
    queryFn: () => fetchAppointments({ patient_id: patient?.id, from: today, to: today }),
    enabled: patient !== null,
  })
  const todays = existing.data ?? []
  const takenTypes = new Set(todays.filter((row) => isActive(row.status)).map((row) => row.appointment_type))
  const types = lookupOptions(lookups.data, 'appointment_type').filter((option) => !takenTypes.has(option.code))

  const create = useMutation({ retry: false, mutationFn: createAppointment })
  const arrive = useMutation({ retry: false, mutationFn: (appointment: Appointment) => changeStatus(appointment.id, 'waiting', appointment.revision) })
  const busy = create.isPending || arrive.isPending
  const unfinished = busy || step.kind === 'created' || step.kind === 'uncertain' || step.kind === 'taken' || step.kind === 'review'
  useEffect(() => onBusyChange(unfinished || (patient !== null && step.kind !== 'done')), [unfinished, patient, step.kind, onBusyChange])

  const current = (patientId: number) => patientRef.current === patientId

  /**
   * ما يُفعل بموعد أعاده الخادم (حجز جديد، أو إعادة محاولة بمفتاحها، أو آخر نسخة بعد 409): الحضور التلقائي
   * فقط لموعد ما زال كما قُصد (مجدول لليوم، غير مرتبط بزيارة أو تسريبة). غير ذلك يُعرض ولا يُغيَّر.
   */
  function stateOf(appointment: Appointment): { kind: 'arrive' } | { kind: 'done' } | { kind: 'review'; message: string } {
    if (appointment.visit_id || appointment.infusion_id || appointment.status === 'completed')
      return { kind: 'review', message: 'اكتمل هذا الموعد بزيارة أو تسريبة مسجّلة، فلا يتغير ولم يُسجَّل عليه حضور.' }
    if (appointment.appointment_date !== today)
      return { kind: 'review', message: `نُقل هذا الموعد من محطة أخرى إلى ${formatDay(appointment.appointment_date)}، فلم يُسجَّل الحضور. راجعه قبل أي إجراء.` }
    if (appointment.status === 'waiting' || appointment.status === 'with_doctor') return { kind: 'done' }
    if (appointment.status === 'scheduled') return { kind: 'arrive' }
    if (appointment.status === 'cancelled')
      return { kind: 'review', message: 'أُلغي هذا الموعد من محطة أخرى بعد حجزه، فلم يُسجَّل الحضور ولم يُعَد تفعيله. راجع مواعيد اليوم أعلاه.' }
    return {
      kind: 'review',
      message: `تغيّرت حالة هذا الموعد من محطة أخرى إلى «${label('appointment_status', appointment.status)}». إن كان المريض حاضراً فسجّل حضوره عليه صراحة من مواعيد اليوم أعلاه.`,
    }
  }

  /** الموعد الذي أعاده الخادم ما زال كما حُجز: المريض والتاريخ والنوع ونوع الزيارة والوقت (بعد توحيد القيم الفارغة وصيغة الوقت) */
  function matchesAttempt(appointment: Appointment, attempt: BookingAttempt) {
    const { body } = attempt
    return (
      appointment.patient.id === attempt.patientId &&
      appointment.appointment_date === body.appointment_date &&
      appointment.appointment_type === body.appointment_type &&
      (appointment.visit_type || null) === (body.visit_type || null) &&
      formatTime(appointment.appointment_time ?? null) === formatTime(body.appointment_time ?? null)
    )
  }

  /** ما صار إليه الموعد، ليراجعه المستخدم قبل أي حضور */
  function describe(appointment: Appointment) {
    return [
      label('appointment_type', appointment.appointment_type),
      appointment.visit_type ? label('visit_type', appointment.visit_type) : null,
      formatTime(appointment.appointment_time ?? null) ?? 'بلا وقت',
    ]
      .filter(Boolean)
      .join('، ')
  }

  async function markArrived(appointment: Appointment) {
    if (arriving.current) return
    arriving.current = true
    const patientId = appointment.patient.id
    try {
      const saved = await arrive.mutateAsync(appointment)
      if (current(patientId)) setStep({ kind: 'done', appointment: saved })
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError.kind === 'unauthenticated' || !current(patientId)) return
      if (isStale(apiError)) await afterStale(appointment)
      else setStep({ kind: 'created', appointment, message: `${appointmentError(apiError)} الموعد محجوز لليوم، وأعد تسجيل الحضور فقط.` })
    } finally {
      arriving.current = false
      void refreshAfterChange(queryClient, patientId)
    }
  }

  /** تغيّر الموعد قبل تسجيل الحضور (أو سُجّل حضوره بطلب لم يصل جوابه): آخر نسخة تقرر، ولا إعادة تلقائية */
  async function afterStale(appointment: Appointment) {
    try {
      const latest = await fetchLatest(appointment)
      if (!current(appointment.patient.id)) return
      if (!latest) {
        setStep({ kind: 'error', message: 'لم يعد هذا الموعد موجوداً، فلم يُسجَّل الحضور. راجع مواعيد اليوم.' })
        return
      }
      const next = stateOf(latest)
      if (next.kind === 'done') setStep({ kind: 'done', appointment: latest })
      else if (next.kind === 'review') setStep({ kind: 'review', appointment: latest, message: next.message })
      // ما زال مجدولاً لكن بنسخة أخرى: لا إعادة تلقائية، بل زر صريح على آخر نسخة
      else setStep({ kind: 'created', appointment: latest, message: 'تغيّر هذا الموعد من محطة أخرى قبل تسجيل الحضور، وما زال مجدولاً لليوم. راجعه، ثم أعد تسجيل الحضور إن كان المريض حاضراً.' })
    } catch {
      if (current(appointment.patient.id)) setStep({ kind: 'created', appointment, message: 'تغيّر هذا الموعد من محطة أخرى، وتعذّر جلب آخر حالة له. أعد المحاولة بعد مراجعته.' })
    }
  }

  /** الحجز: المحاولة الأولى أو إعادتها كما هي (المفتاح نفسه)، فلا يتكرر الموعد */
  async function book(attempt: BookingAttempt, retrying: boolean) {
    if (sending.current) return
    sending.current = true
    setStep(retrying ? { kind: 'uncertain', attempt, checking: true, failed: false } : { kind: 'idle' })
    try {
      const { record } = await create.mutateAsync(attempt)
      if (!current(attempt.patientId)) return
      // الموعد محفوظ وهو هذه المحاولة، لكن إعادة المحاولة تعيده بحالته الآن: ربما غيّرته محطة أخرى منذ حُجز
      const state = stateOf(record)
      // ما زال مجدولاً لليوم لكنه لم يعد ما حُجز (نوعه أو نوع زيارته أو وقته): يُعرض للمراجعة ولا حضور تلقائي
      const next =
        state.kind === 'arrive' && !matchesAttempt(record, attempt)
          ? {
              kind: 'review' as const,
              message: `تغيّر هذا الموعد من محطة أخرى بعد حجزه، وصار: ${describe(record)}. لم يُسجَّل الحضور؛ راجعه، وسجّل الحضور عليه صراحة من مواعيد اليوم إن كان هو المقصود.`,
            }
          : state
      if (next.kind === 'done') {
        setStep({ kind: 'done', appointment: record })
        return
      }
      if (next.kind === 'review') {
        setStep({ kind: 'review', appointment: record, message: next.message })
        void existing.refetch()
        return
      }
      // أي فشل بعد هذه اللحظة يعيد تسجيل الحضور فقط
      setStep({ kind: 'created', appointment: record, message: null })
      sending.current = false
      await markArrived(record)
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError.kind === 'unauthenticated' || !current(attempt.patientId)) return
      if (isUncertain(apiError)) setStep({ kind: 'uncertain', attempt, checking: false, failed: retrying })
      else if (apiError.kind === 'validation' && 'appointment_date' in apiError.fieldErrors) {
        // موعد آخر للمريض من النوع نفسه اليوم، لم تحفظه هذه المحاولة (لو حفظته لأعاده الخادم بمفتاحها)
        setStep({ kind: 'taken' })
        void existing.refetch()
      } else setStep({ kind: 'error', message: appointmentError(apiError) })
    } finally {
      sending.current = false
      void refreshAfterChange(queryClient, attempt.patientId)
    }
  }

  function registerNew() {
    if (!patient || sending.current) return
    if (!type) {
      setStep({ kind: 'error', message: 'اختر نوع الموعد.' })
      return
    }
    void book(
      newBookingAttempt(patient.id, {
        appointment_type: type,
        appointment_date: today,
        appointment_time: time || null,
        visit_type: type === 'follow_up' && visitType ? visitType : null,
        notes: notes.trim() || null,
      }),
      false,
    )
  }

  function clearDetails() {
    setType('')
    setVisitType('')
    setTime('')
    setNotes('')
    setStep({ kind: 'idle' })
  }

  function choosePatient(next: PickedPatient | null) {
    if (patient && next?.id !== patient.id && (notes.trim() !== '' || time !== '' || visitType !== '' || type !== '')) {
      setAskSwitch(true)
      return
    }
    clearDetails()
    pick(next)
  }

  if (step.kind === 'done') {
    return (
      <div className="space-y-4">
        <p role="status" className="flex items-start gap-2 rounded-xl bg-myelin-500/10 p-3 text-sm text-myelin-600">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            {step.appointment.patient.full_name} (<bdi>{step.appointment.patient.code}</bdi>): {label('appointment_type', step.appointment.appointment_type)}،{' '}
            {label('appointment_status', step.appointment.status)}.
          </span>
        </p>
        <div className="flex justify-end">
          <button type="button" className={primaryButton} onClick={onDone}>
            تم
          </button>
        </div>
      </div>
    )
  }

  const locked = step.kind === 'created' || step.kind === 'uncertain'
  return (
    <div className="space-y-5">
      <PatientPicker value={patient} locked={locked || busy || askSwitch} onChange={choosePatient} />
      {askSwitch && patient && (
        <SwitchPatientPrompt
          name={patient.full_name}
          cleared="نوع الموعد والوقت والملاحظات"
          onCancel={() => setAskSwitch(false)}
          onConfirm={() => {
            setAskSwitch(false)
            clearDetails()
            pick(null)
          }}
        />
      )}

      {patient && (
        <section aria-labelledby="walk-in-today" className="space-y-2">
          <h3 id="walk-in-today" className="text-sm font-semibold">
            مواعيد المريض اليوم
          </h3>
          {existing.isPending ? (
            <p role="status" className="text-sm text-navy-800/60">
              جارٍ التحقق من مواعيد اليوم…
            </p>
          ) : existing.isError ? (
            <div role="alert" className="space-y-2 text-sm text-crimson-600">
              <p>تعذّر التحقق من مواعيد اليوم، فلا يُحجز موعد قبل التحقق.</p>
              <button type="button" className={secondaryButton} onClick={() => void existing.refetch()}>
                إعادة المحاولة
              </button>
            </div>
          ) : todays.length === 0 ? (
            <p className="text-sm text-navy-800/65">لا موعد له اليوم.</p>
          ) : (
            <ul className="space-y-2">
              {todays.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 ring-1 ring-navy-800/[0.06]">
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <TimeText time={row.appointment_time} />
                    <TypeTag appointment={row} />
                    <AppointmentStatusBadge status={row.status} />
                  </span>
                  {(row.status === 'scheduled' || row.status === 'missed') && !locked && (
                    <button type="button" className={primaryButton} disabled={busy} onClick={() => { setStep({ kind: 'idle' }); void markArrived(row) }}>
                      {arrive.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                      تسجيل الحضور على هذا الموعد
                    </button>
                  )}
                  {(row.status === 'waiting' || row.status === 'with_doctor') && <span className="text-xs text-navy-800/60">المريض مسجّل الحضور بالفعل.</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {step.kind === 'created' && (
        <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
          <p>{step.message ?? 'حُجز موعد اليوم. جارٍ تسجيل الحضور…'}</p>
          {step.message && (
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void markArrived(step.appointment)}>
              {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              إعادة تسجيل الحضور
            </button>
          )}
        </div>
      )}
      {step.kind === 'uncertain' && (
        <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
          <p>
            {step.checking
              ? 'جارٍ التحقق: تُرسل المحاولة نفسها بمفتاحها، فإن كانت قد حُفظت يعيدها الخادم ولا يكرّرها…'
              : step.failed
                ? 'تعذّر التحقق من الحجز الآن. لا يُحجز موعد آخر قبل التحقق، حتى لا يتكرر.'
                : 'لم يتأكد الحجز: انقطع الاتصال قبل وصول الجواب. لا يُحجز موعد آخر قبل التحقق، حتى لا يتكرر.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => void book(step.attempt, true)}>
              {step.checking && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              التحقق من الحجز
            </button>
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => setStep({ kind: 'error', message: 'تُركت المحاولة السابقة دون تأكيد. راجع مواعيد اليوم قبل حجز جديد: إن كانت قد حُفظت فسيرفض الخادم حجزاً مكرراً.' })}
            >
              التخلي عن هذه المحاولة
            </button>
          </div>
        </div>
      )}
      {step.kind === 'review' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {step.message}
        </p>
      )}
      {step.kind === 'taken' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          لم يُحفظ حجزك: للمريض موعد اليوم من النوع نفسه حُجز بغير هذه المحاولة. راجعه في مواعيد اليوم أعلاه، وسجّل الحضور عليه إن كان هو المقصود.
        </p>
      )}
      {step.kind === 'error' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {step.message}
        </p>
      )}

      {patient && existing.data && !locked && (
        types.length === 0 ? (
          <p className="text-sm text-navy-800/65">للمريض موعد نشط اليوم من كل نوع، فلا يُحجز موعد آخر.</p>
        ) : (
          <fieldset disabled={busy || askSwitch} className="space-y-4 rounded-xl bg-white p-3 ring-1 ring-navy-800/[0.06]">
            <legend className="px-1 text-sm font-semibold">موعد جديد لليوم</legend>
            <div role="radiogroup" aria-label="نوع الموعد" className="flex flex-wrap gap-2">
              {types.map((option) => (
                <label key={option.code} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 text-sm has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.08] has-checked:font-semibold">
                  <input
                    type="radio"
                    name="walk-in-type"
                    value={option.code}
                    checked={type === option.code}
                    onChange={() => {
                      setType(option.code)
                      if (option.code !== 'follow_up') setVisitType('')
                    }}
                    className="size-4 accent-myelin-500"
                  />
                  {option.label_ar}
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {type === 'follow_up' && (
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium text-navy-800/85">نوع الزيارة</span>
                  <select className={field} value={visitType} onChange={(event) => setVisitType(event.target.value)}>
                    <option value="">غير محدد</option>
                    {lookupOptions(lookups.data, 'visit_type').map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label_ar}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-navy-800/85">وقت الموعد (اختياري)</span>
                <input type="time" dir="ltr" value={time} onChange={(event) => setTime(event.target.value)} className={`${field} text-left tabular-nums`} />
              </label>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-navy-800/85">ملاحظات</span>
              <textarea maxLength={500} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} className={`${field} py-2`} />
              <span className="mt-1 block text-xs text-navy-800/55 tabular-nums">{notes.length} / 500 حرف</span>
            </label>
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void registerNew()}>
              {create.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              حجز لليوم وتسجيل الحضور
            </button>
          </fieldset>
        )
      )}
    </div>
  )
}
