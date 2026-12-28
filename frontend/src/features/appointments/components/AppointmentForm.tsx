import { useEffect, useId, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CircleAlert, Info, LoaderCircle } from 'lucide-react'
import { Controller, FormProvider, useForm, useFormContext, useWatch, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { FieldError, RadioChips, SelectField, TextField } from '../../../components/form/fields'
import { focusFirstInvalid, inputClass } from '../../../components/form/formUtils'
import { useFieldError } from '../../../components/form/useFieldError'
import { toApiError } from '../../../lib/apiError'
import { clinicToday, formatTime } from '../../../lib/format'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { lookupOptions, useLookups } from '../../lookups/hooks'
import { isUncertain } from '../../patients/api'
import { appointmentError, fieldLabel } from '../actions'
import { createAppointment, findSaved, refreshAfterChange, updateAppointment, type Appointment, type AppointmentBody } from '../api'
import { formatDay, isIsoDate } from '../dates'
import { primaryButton, secondaryButton } from '../ui'
import { PatientPicker, type PickedPatient } from './PatientPicker'

export const NOTES_MAX = 500

const schema = z
  .object({
    patient: z.object({ id: z.number(), code: z.string(), full_name: z.string() }).nullable(),
    appointment_type: z.string().min(1, 'اختر نوع الموعد.'),
    visit_type: z.string(),
    appointment_date: z
      .string()
      .min(1, 'أدخل تاريخ الموعد.')
      .refine((value) => isIsoDate(value) && value > '1950-01-01', 'تاريخ غير صحيح.'),
    appointment_time: z.string().refine((value) => value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'وقت غير صحيح.'),
    notes: z.string().max(NOTES_MAX, `الملاحظات أطول من ${NOTES_MAX} حرف.`),
  })
  .refine((values) => values.patient !== null, { path: ['patient'], message: 'اختر المريض.' })

export type AppointmentFormValues = z.infer<typeof schema>

/**
 * create: حجز جديد (المريض يُختار، أو مقفل من ملفه). edit: كل الحقول عدا المريض.
 * reschedule: التاريخ والوقت فقط، مع الموعد الحالي والمقترح.
 */
export type FormMode =
  | { kind: 'create'; patient?: PickedPatient; date?: string }
  | { kind: 'edit'; appointment: Appointment }
  | { kind: 'reschedule'; appointment: Appointment }

type Status = { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'uncertain'; checking: boolean; failed: boolean } | { kind: 'locked'; message: string }

function defaultsFor(mode: FormMode): AppointmentFormValues {
  if (mode.kind === 'create') {
    return { patient: mode.patient ?? null, appointment_type: '', visit_type: '', appointment_date: mode.date ?? clinicToday(), appointment_time: '', notes: '' }
  }
  const { appointment } = mode
  return {
    patient: { id: appointment.patient.id, code: appointment.patient.code, full_name: appointment.patient.full_name },
    appointment_type: appointment.appointment_type,
    visit_type: appointment.visit_type ?? '',
    appointment_date: appointment.appointment_date,
    appointment_time: formatTime(appointment.appointment_time) ?? '',
    notes: appointment.notes ?? '',
  }
}

/** الجسم كما يقبله الخادم: نوع الزيارة للمتابعة فقط، والفارغ null */
function toBody(values: AppointmentFormValues): AppointmentBody {
  return {
    appointment_type: values.appointment_type,
    appointment_date: values.appointment_date,
    appointment_time: values.appointment_time || null,
    visit_type: values.appointment_type === 'follow_up' && values.visit_type ? values.visit_type : null,
    notes: values.notes.trim() || null,
  }
}

const SERVER_FIELDS: Record<string, FieldPath<AppointmentFormValues>> = {
  patient_id: 'patient',
  appointment_type: 'appointment_type',
  visit_type: 'visit_type',
  appointment_date: 'appointment_date',
  appointment_time: 'appointment_time',
  notes: 'notes',
}

export function AppointmentForm({ mode, lockPatient = false, onSaved, onCancel, onDirtyChange }: {
  mode: FormMode
  /** من ملف المريض: المريض محدد ولا يتغير */
  lockPatient?: boolean
  onSaved: (appointment: Appointment) => void
  onCancel: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const queryClient = useQueryClient()
  const lookups = useLookups()
  const formRef = useRef<HTMLFormElement>(null)
  const sending = useRef(false)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const form = useForm<AppointmentFormValues>({ defaultValues: defaultsFor(mode), resolver: zodResolver(schema), shouldFocusError: false })
  const { control, formState, handleSubmit, setError, setValue, getValues } = form
  const type = useWatch({ control, name: 'appointment_type' })
  const date = useWatch({ control, name: 'appointment_date' })
  const existing = mode.kind === 'create' ? null : mode.appointment

  // نوع الزيارة للمتابعة فقط: يُمسح عند تغيير النوع، فلا تُرسل قيمة مخفية
  useEffect(() => {
    if (type !== 'follow_up' && getValues('visit_type') !== '') setValue('visit_type', '', { shouldDirty: true })
  }, [type, getValues, setValue])

  const dirty = formState.isDirty || status.kind === 'uncertain'
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange])

  const mutation = useMutation({
    retry: false,
    mutationFn: (values: AppointmentFormValues) => {
      const body = toBody(values)
      if (existing) return updateAppointment(existing.id, body)
      if (!values.patient) throw new Error('patient required')
      return createAppointment(values.patient.id, body)
    },
  })

  function finish(saved: Appointment, message: string) {
    toast.success(message)
    void refreshAfterChange(queryClient, saved.patient.id)
    onDirtyChange?.(false)
    onSaved(saved)
  }

  /** حجز لم يتأكد: يُبحث عنه على الخادم قبل السماح بأي إعادة، فلا يتكرر */
  async function verify(values: AppointmentFormValues) {
    if (!values.patient) return
    setStatus({ kind: 'uncertain', checking: true, failed: false })
    try {
      const saved = await findSaved(values.patient.id, values.appointment_type, values.appointment_date)
      if (saved) {
        setStatus({ kind: 'idle' })
        finish(saved, 'تبيّن أن الموعد حُفظ قبل انقطاع الاتصال.')
      } else {
        setStatus({ kind: 'error', message: 'تحققنا من الخادم: الموعد لم يُحفظ. قيمك باقية، ويمكنك الحفظ مجدداً.' })
      }
    } catch {
      setStatus({ kind: 'uncertain', checking: false, failed: true })
    }
  }

  function send(values: AppointmentFormValues) {
    if (sending.current || status.kind === 'locked' || status.kind === 'uncertain') return
    sending.current = true
    setStatus({ kind: 'idle' })
    mutation.mutate(values, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: (saved) => {
        const moved = existing && existing.appointment_date !== saved.appointment_date
        finish(saved, existing ? (moved ? `نُقل الموعد إلى ${formatDay(saved.appointment_date)}.` : 'حُفظ تعديل الموعد.') : 'حُجز الموعد.')
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (apiError.kind === 'unauthenticated') return
        if (!existing && isUncertain(apiError)) {
          void verify(values)
          return
        }
        if (apiError.kind === 'validation') {
          const general: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = SERVER_FIELDS[key]
            const message = localizeServerMessage(messages[0] ?? '', key, fieldLabel(key))
            if (path && (mode.kind !== 'reschedule' || path === 'appointment_date' || path === 'appointment_time')) setError(path, { type: 'server', message })
            else general.push(message)
          }
          setStatus(general.length > 0 ? { kind: 'error', message: general.join(' ') } : { kind: 'idle' })
          focusFirstInvalid(formRef.current)
          return
        }
        if (existing && (apiError.kind === 'conflict' || apiError.status === 404)) {
          // أكملته زيارة أو تسريبة (أو حُذف مريضه) والنموذج مفتوح: لا يُعاد الإرسال، وتُعرض آخر بيانات
          setStatus({ kind: 'locked', message: appointmentError(apiError) })
          void refreshAfterChange(queryClient, existing.patient.id)
          return
        }
        setStatus({ kind: 'error', message: `${appointmentError(apiError)} قيمك باقية في النموذج.` })
      },
    })
  }

  const pending = mutation.isPending || (status.kind === 'uncertain' && status.checking)
  const types = lookupOptions(lookups.data, 'appointment_type').map((option) => ({ value: option.code, label: option.label_ar }))
  const visitTypes = lookupOptions(lookups.data, 'visit_type').map((option) => ({ value: option.code, label: option.label_ar }))
  const moving = existing !== null && isIsoDate(date) && date !== existing.appointment_date
  const submitLabel = mode.kind === 'create' ? 'حجز الموعد' : mode.kind === 'reschedule' ? 'نقل الموعد' : 'حفظ التعديل'

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-label={mode.kind === 'create' ? 'حجز موعد جديد' : mode.kind === 'reschedule' ? 'إعادة جدولة الموعد' : 'تعديل الموعد'}
        onSubmit={(event) => void handleSubmit(send, () => focusFirstInvalid(formRef.current))(event)}
        className="space-y-5"
      >
        <fieldset disabled={pending || status.kind === 'locked'} className="min-w-0 space-y-5">
          <Controller
            control={control}
            name="patient"
            render={({ field, fieldState }) => (
              <PatientPicker value={field.value} onChange={field.onChange} locked={lockPatient || existing !== null} error={fieldState.error?.message} />
            )}
          />

          {mode.kind === 'reschedule' && existing && (
            <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-navy-800/[0.06]">
              <p className="text-navy-800/65">الموعد الحالي</p>
              <p className="mt-0.5 font-semibold">
                {formatDay(existing.appointment_date)}
                {existing.appointment_time && (
                  <>
                    {' · '}
                    <bdi dir="ltr" className="tabular-nums">
                      {formatTime(existing.appointment_time)}
                    </bdi>
                  </>
                )}
              </p>
            </div>
          )}

          {mode.kind !== 'reschedule' && (
            <>
              <RadioChips name="appointment_type" legend="نوع الموعد" options={types} required />
              {type === 'follow_up' && <SelectField name="visit_type" label="نوع الزيارة" options={visitTypes} placeholder="غير محدد" hint="للمتابعة فقط. اختياري." />}
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="appointment_date" label={mode.kind === 'reschedule' ? 'التاريخ الجديد' : 'تاريخ الموعد'} type="date" required />
            <TimeField />
          </div>

          {moving && existing && (
            <p className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm leading-relaxed text-[#6b480c] ring-1 ring-gold-500/30">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                من {formatDay(existing.appointment_date)} إلى {formatDay(date)}. نقل الموعد إلى يوم آخر يعيد حالته إلى «مجدول».
              </span>
            </p>
          )}

          {mode.kind !== 'reschedule' && <NotesField />}
        </fieldset>

        {status.kind === 'error' && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {status.message}
          </p>
        )}
        {status.kind === 'locked' && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {status.message}
          </p>
        )}
        {status.kind === 'uncertain' && (
          <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            <p>
              {status.checking
                ? 'انقطع الاتصال قبل تأكيد الحجز. جارٍ التحقق من الخادم هل حُفظ الموعد…'
                : 'لم يتأكد الحجز، وتعذّر التحقق منه الآن. لا تُعِد الحجز قبل التحقق، حتى لا يتكرر.'}
            </p>
            {status.failed && (
              <button type="button" className={secondaryButton} onClick={() => void verify(getValues())}>
                التحقق مجدداً
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.08] pt-4">
          <button type="button" className={secondaryButton} disabled={pending} onClick={onCancel}>
            {status.kind === 'locked' ? 'إغلاق' : 'إلغاء'}
          </button>
          {status.kind !== 'locked' && (
            <button type="submit" className={primaryButton} disabled={pending || status.kind === 'uncertain'} aria-disabled={pending}>
              {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ الحفظ…' : submitLabel}
            </button>
          )}
        </div>
      </form>
    </FormProvider>
  )
}

/** الوقت اختياري: الموعد بلا وقت يظهر في آخر اليوم */
function TimeField() {
  const { register } = useFormContext<AppointmentFormValues>()
  const error = useFieldError('appointment_time')
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800/85">
        وقت الموعد
      </label>
      <input
        id={id}
        type="time"
        dir="ltr"
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        {...register('appointment_time')}
        className={`${inputClass} text-left tabular-nums`}
      />
      <p id={`${id}-hint`} className="mt-1.5 text-xs text-navy-800/55">
        اختياري. اتركه فارغاً لموعد بلا وقت محدد.
      </p>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}

function NotesField() {
  const { register, control } = useFormContext<AppointmentFormValues>()
  const notes = useWatch({ control, name: 'notes' })
  const error = useFieldError('notes')
  const id = useId()
  const over = notes.length > NOTES_MAX
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800/85">
        ملاحظات
      </label>
      <textarea
        id={id}
        rows={3}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-count${error ? ` ${id}-error` : ''}`}
        {...register('notes')}
        className={`${inputClass} min-h-24 py-2.5 leading-relaxed`}
      />
      <p id={`${id}-count`} className={`mt-1.5 text-xs tabular-nums ${over ? 'font-semibold text-crimson-600' : 'text-navy-800/55'}`}>
        {notes.length} / {NOTES_MAX} حرف
      </p>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}
