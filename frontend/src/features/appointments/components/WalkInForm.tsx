import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleAlert, LoaderCircle } from 'lucide-react'
import { toApiError } from '../../../lib/apiError'
import { clinicToday } from '../../../lib/format'
import { isUncertain } from '../../patients/api'
import { lookupOptions, useLookupLabel, useLookups } from '../../lookups/hooks'
import { appointmentError } from '../actions'
import { appointmentKeys, changeStatus, createAppointment, fetchAppointments, findSaved, isActive, refreshAfterChange, type Appointment } from '../api'
import { field, primaryButton, secondaryButton } from '../ui'
import { AppointmentStatusBadge, TimeText, TypeTag } from './bits'
import { PatientPicker, type PickedPatient } from './PatientPicker'

/**
 * - created: موعد اليوم موجود (أُنشئ الآن، أو تبيّن أنه حُفظ)، وتسجيل الحضور لم يتم: الإعادة تسجّل الحضور فقط.
 * - uncertain: الحجز لم يتأكد وتعذّر التحقق: لا إنشاء قبل التحقق، فلا يتكرر الموعد.
 */
type Step =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'created'; appointment: Appointment; message: string | null }
  | { kind: 'uncertain'; type: string }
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
  const sending = useRef(false)

  const existing = useQuery({
    queryKey: appointmentKeys.query({ patient_id: patient?.id, from: today, to: today }),
    queryFn: () => fetchAppointments({ patient_id: patient?.id, from: today, to: today }),
    enabled: patient !== null,
  })
  const todays = existing.data ?? []
  const takenTypes = new Set(todays.filter((row) => isActive(row.status)).map((row) => row.appointment_type))
  const types = lookupOptions(lookups.data, 'appointment_type').filter((option) => !takenTypes.has(option.code))

  const create = useMutation({ retry: false, mutationFn: (body: Parameters<typeof createAppointment>[1]) => createAppointment(patient?.id ?? 0, body) })
  const arrive = useMutation({ retry: false, mutationFn: (id: number) => changeStatus(id, 'waiting') })
  const busy = create.isPending || arrive.isPending
  const unfinished = busy || step.kind === 'created' || step.kind === 'uncertain'
  useEffect(() => onBusyChange(unfinished || (patient !== null && step.kind !== 'done')), [unfinished, patient, step.kind, onBusyChange])

  async function markArrived(appointment: Appointment) {
    try {
      const saved = await arrive.mutateAsync(appointment.id)
      setStep({ kind: 'done', appointment: saved })
    } catch (error) {
      if (toApiError(error).kind === 'unauthenticated') return
      setStep({ kind: 'created', appointment, message: `${appointmentError(error)} الموعد محجوز لليوم، وأعد تسجيل الحضور فقط.` })
    } finally {
      void refreshAfterChange(queryClient, appointment.patient.id)
    }
  }

  /** الموعد الذي حُفظ رغم الرفض أو الانقطاع: إن وُجد يُكمل عليه، فلا يُحجز ثانية */
  async function adopt(appointmentType: string): Promise<boolean> {
    if (!patient) return false
    const saved = await findSaved(patient.id, appointmentType, today)
    if (!saved) return false
    if (saved.status === 'scheduled' || saved.status === 'missed') await markArrived(saved)
    else setStep({ kind: 'done', appointment: saved })
    return true
  }

  async function verify(appointmentType: string) {
    try {
      if (!(await adopt(appointmentType))) setStep({ kind: 'error', message: 'تحققنا من الخادم: لم يُحجز الموعد. يمكنك المحاولة مجدداً.' })
    } catch {
      setStep({ kind: 'uncertain', type: appointmentType })
    }
  }

  async function registerNew() {
    if (!patient || sending.current) return
    if (!type) {
      setStep({ kind: 'error', message: 'اختر نوع الموعد.' })
      return
    }
    sending.current = true
    setStep({ kind: 'idle' })
    try {
      const saved = await create.mutateAsync({
        appointment_type: type,
        appointment_date: today,
        appointment_time: time || null,
        visit_type: type === 'follow_up' && visitType ? visitType : null,
        notes: notes.trim() || null,
      })
      // الموعد محفوظ من هذه اللحظة: أي فشل بعدها يعيد تسجيل الحضور فقط
      setStep({ kind: 'created', appointment: saved, message: null })
      await markArrived(saved)
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError.kind === 'unauthenticated') return
      if (isUncertain(apiError) || (apiError.kind === 'validation' && 'appointment_date' in apiError.fieldErrors)) {
        await verify(type)
      } else {
        setStep({ kind: 'error', message: appointmentError(apiError) })
      }
    } finally {
      sending.current = false
      if (patient) void refreshAfterChange(queryClient, patient.id)
    }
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
      <PatientPicker
        value={patient}
        locked={locked || busy}
        onChange={(next) => {
          setPatient(next)
          setType('')
          setStep({ kind: 'idle' })
        }}
      />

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
                    <button type="button" className={primaryButton} disabled={busy} onClick={() => void markArrived(row)}>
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
          <p>لم يتأكد الحجز، وتعذّر التحقق منه الآن. لا تُعِد الحجز قبل التحقق، حتى لا يتكرر الموعد.</p>
          <button type="button" className={secondaryButton} onClick={() => void verify(step.type)}>
            التحقق مجدداً
          </button>
        </div>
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
          <fieldset disabled={busy} className="space-y-4 rounded-xl bg-white p-3 ring-1 ring-navy-800/[0.06]">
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
