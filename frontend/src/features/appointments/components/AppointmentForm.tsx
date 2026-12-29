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
import { isUncertain, type Created } from '../../patients/api'
import { appointmentError, fieldLabel } from '../actions'
import { activeOn, createAppointment, fetchLatest, isStale, newBookingAttempt, refreshAfterChange, updateAppointment, type Appointment, type AppointmentBody, type BookingAttempt } from '../api'
import { formatDay, isIsoDate } from '../dates'
import { primaryButton, secondaryButton } from '../ui'
import { LatestVersion, OtherBookings, SwitchPatientPrompt } from './integrity'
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

/**
 * - uncertain: حجز لم يتأكد (انقطاع، 5xx، جواب غير مفهوم). المحاولة مجمّدة، والنموذج لا يُعدَّل ولا يتغيّر مريضه
 *   حتى يُتحقق منها (إعادتها بالمفتاح نفسه) أو يُتخلى عنها صراحة.
 * - taken: التحقق أظهر أن للمريض موعداً آخر من النوع نفسه في ذلك اليوم لم تحفظه هذه المحاولة: لا يُقال «حُفظ».
 * - conflict: تعديل على نسخة تغيّرت بعد فتح النموذج (409). آخر نسخة تُعرض، وقيم المستخدم تبقى، ولا إعادة إلا بخيار.
 * - locked: أكملته زيارة أو تسريبة، أو حُذف مريضه: لا إرسال بعد ذلك.
 */
type Status =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'uncertain'; attempt: BookingAttempt; checking: boolean; failed: boolean }
  | { kind: 'taken'; key: string; rows: Appointment[] }
  | { kind: 'conflict'; latest: Appointment | null; loading: boolean }
  | { kind: 'locked'; message: string }

function defaultsFor(mode: FormMode): AppointmentFormValues {
  if (mode.kind === 'create') {
    return { patient: mode.patient ?? null, appointment_type: '', visit_type: '', appointment_date: mode.date ?? clinicToday(), appointment_time: '', notes: '' }
  }
  return valuesOf(mode.appointment)
}

function valuesOf(appointment: Appointment): AppointmentFormValues {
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

type Submission = { kind: 'create'; attempt: BookingAttempt } | { kind: 'update'; id: number; body: AppointmentBody; revision: string }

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
  const [askSwitch, setAskSwitch] = useState(false)
  const form = useForm<AppointmentFormValues>({ defaultValues: defaultsFor(mode), resolver: zodResolver(schema), shouldFocusError: false })
  const { control, formState, handleSubmit, setError, setValue, getValues, clearErrors, reset } = form
  const type = useWatch({ control, name: 'appointment_type' })
  const date = useWatch({ control, name: 'appointment_date' })
  // النسخة التي فُتح عليها النموذج: تحديث القائمة في الخلفية لا يغيّرها، فلا يُرسل التعديل ببصمة لم يرها المستخدم
  const [opened, setOpened] = useState<Appointment | null>(() => (mode.kind === 'create' ? null : mode.appointment))
  // المحاولة الجارية: نتيجة محاولة تُركت أو استُبدلت لا تُطبَّق
  const attemptRef = useRef<BookingAttempt | null>(null)

  // نوع الزيارة للمتابعة فقط: يُمسح عند تغيير النوع، فلا تُرسل قيمة مخفية
  useEffect(() => {
    if (type !== 'follow_up' && getValues('visit_type') !== '') setValue('visit_type', '', { shouldDirty: true })
  }, [type, getValues, setValue])

  const dirty = formState.isDirty || status.kind === 'uncertain' || status.kind === 'conflict'
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange])

  const mutation = useMutation({
    retry: false,
    mutationFn: async (submission: Submission): Promise<Created<Appointment>> =>
      submission.kind === 'create'
        ? createAppointment(submission.attempt)
        : { record: await updateAppointment(submission.id, submission.body, submission.revision), replayed: false },
  })

  function finish(saved: Appointment, message: string) {
    toast.success(message)
    void refreshAfterChange(queryClient, saved.patient.id)
    onDirtyChange?.(false)
    onSaved(saved)
  }

  function showServerErrors(fieldErrors: Record<string, string[]>) {
    const general: string[] = []
    for (const [key, messages] of Object.entries(fieldErrors)) {
      const path = SERVER_FIELDS[key]
      const message = localizeServerMessage(messages[0] ?? '', key, fieldLabel(key))
      if (path && (mode.kind !== 'reschedule' || path === 'appointment_date' || path === 'appointment_time')) setError(path, { type: 'server', message })
      else general.push(message)
    }
    focusFirstInvalid(formRef.current)
    return general
  }

  /** الحجز: المحاولة الأولى أو إعادتها كما هي. لا تُقرأ قيم النموذج عند الإعادة */
  function book(attempt: BookingAttempt, retrying: boolean) {
    attemptRef.current = attempt
    setStatus(retrying ? { kind: 'uncertain', attempt, checking: true, failed: false } : { kind: 'idle' })
    mutation.mutate(
      { kind: 'create', attempt },
      {
        onSettled: () => {
          sending.current = false
        },
        onSuccess: ({ record, replayed }) => {
          if (attemptRef.current !== attempt) return
          attemptRef.current = null
          setStatus({ kind: 'idle' })
          finish(record, !retrying ? 'حُجز الموعد.' : replayed ? 'تبيّن أن الموعد حُفظ قبل انقطاع الاتصال، ولم يُكرَّر.' : 'لم يكن الحجز قد وصل إلى الخادم، وحُجز الآن مرة واحدة.')
        },
        onError: (error) => {
          if (attemptRef.current !== attempt) return
          const apiError = toApiError(error)
          if (apiError.kind === 'unauthenticated') return
          if (isUncertain(apiError)) {
            setStatus({ kind: 'uncertain', attempt, checking: false, failed: retrying })
            return
          }
          attemptRef.current = null
          if (apiError.kind === 'validation') {
            const general = showServerErrors(apiError.fieldErrors)
            // بعد محاولة غير مؤكدة: المكرر ليس هذا الحجز (لو كان، لأعاده الخادم بمفتاحه). يُعرض للمراجعة، ولا يُنسب إليها
            if (retrying && 'appointment_date' in apiError.fieldErrors) {
              setStatus({ kind: 'taken', key: attempt.key, rows: [] })
              void activeOn(attempt.patientId, attempt.body.appointment_type, attempt.body.appointment_date)
                .then((rows) => setStatus((current) => (current.kind === 'taken' && current.key === attempt.key ? { ...current, rows } : current)))
                .catch(() => undefined)
              return
            }
            setStatus(general.length > 0 ? { kind: 'error', message: general.join(' ') } : { kind: 'idle' })
            return
          }
          setStatus({ kind: 'error', message: `${appointmentError(apiError)} قيمك باقية في النموذج.` })
        },
      },
    )
  }

  /** آخر نسخة بعد رفض الكتابة على نسخة قديمة */
  async function loadLatest(appointment: Appointment) {
    setStatus({ kind: 'conflict', latest: null, loading: true })
    try {
      const latest = await fetchLatest(appointment)
      if (!latest) {
        setStatus({ kind: 'locked', message: 'لم يعد هذا الموعد أو مريضه موجوداً. عُرضت آخر البيانات.' })
      } else if (latest.visit_id || latest.infusion_id) {
        setOpened(latest)
        setStatus({ kind: 'locked', message: 'سُجّلت زيارة أو تسريبة لهذا الموعد، فلم يعد قابلاً للتغيير. عُرضت آخر حالة له.' })
      } else {
        setStatus({ kind: 'conflict', latest, loading: false })
      }
    } catch {
      setStatus({ kind: 'conflict', latest: null, loading: false })
    } finally {
      void refreshAfterChange(queryClient, appointment.patient.id)
    }
  }

  function update(current: Appointment, values: AppointmentFormValues) {
    setStatus({ kind: 'idle' })
    mutation.mutate(
      { kind: 'update', id: current.id, body: toBody(values), revision: current.revision },
      {
        onSettled: () => {
          sending.current = false
        },
        onSuccess: ({ record }) => {
          const moved = current.appointment_date !== record.appointment_date
          finish(record, moved ? `نُقل الموعد إلى ${formatDay(record.appointment_date)}.` : 'حُفظ تعديل الموعد.')
        },
        onError: (error) => {
          const apiError = toApiError(error)
          if (apiError.kind === 'unauthenticated') return
          if (apiError.kind === 'validation') {
            const general = showServerErrors(apiError.fieldErrors)
            setStatus(general.length > 0 ? { kind: 'error', message: general.join(' ') } : { kind: 'idle' })
            return
          }
          if (isStale(apiError)) {
            void loadLatest(current)
            return
          }
          if (apiError.kind === 'conflict' || apiError.status === 404) {
            // أكملته زيارة أو تسريبة (أو حُذف مريضه) والنموذج مفتوح: لا يُعاد الإرسال، وتُعرض آخر بيانات
            setStatus({ kind: 'locked', message: appointmentError(apiError) })
            void refreshAfterChange(queryClient, current.patient.id)
            return
          }
          setStatus({ kind: 'error', message: `${appointmentError(apiError)} قيمك باقية في النموذج.` })
        },
      },
    )
  }

  function send(values: AppointmentFormValues) {
    if (sending.current || status.kind === 'locked' || status.kind === 'uncertain' || status.kind === 'conflict') return
    sending.current = true
    if (opened) {
      update(opened, values)
      return
    }
    if (!values.patient) {
      sending.current = false
      return
    }
    // محاولة جديدة بمفتاح جديد: قيم النموذج تُجمَّد لحظة الإرسال
    book(newBookingAttempt(values.patient.id, toBody(values)), false)
  }

  function verify(attempt: BookingAttempt) {
    if (sending.current) return
    sending.current = true
    book(attempt, true)
  }

  /** التخلي عن محاولة غير مؤكدة: النموذج يعود قابلاً للتعديل، والحجز التالي محاولة جديدة بمفتاح جديد */
  function abandon() {
    attemptRef.current = null
    setStatus({ kind: 'error', message: 'تُركت المحاولة السابقة دون تأكيد. إن كانت قد حُفظت فسيرفض الخادم حجزاً مكرراً من النوع نفسه في اليوم نفسه.' })
  }

  /** قيم تخص المريض المختار: تُمسح عند تغييره (التاريخ ونوع الموعد يبقيان: يخصّان اليوم المختار لا المريض) */
  const patientDetails = () => {
    const values = getValues()
    return values.notes.trim() !== '' || values.appointment_time !== '' || values.visit_type !== ''
  }

  function clearPatientDetails() {
    setValue('notes', '', { shouldDirty: true })
    setValue('appointment_time', '', { shouldDirty: true })
    setValue('visit_type', '', { shouldDirty: true })
    clearErrors()
    attemptRef.current = null
    setStatus({ kind: 'idle' })
  }

  function choosePatient(next: PickedPatient | null, apply: (value: PickedPatient | null) => void) {
    const current = getValues('patient')
    if (current && next?.id !== current.id) {
      if (patientDetails()) {
        setAskSwitch(true)
        return
      }
      clearPatientDetails()
    }
    apply(next)
  }

  const uncertain = status.kind === 'uncertain'
  const pending = mutation.isPending || (status.kind === 'conflict' && status.loading)
  const frozen = pending || uncertain || status.kind === 'locked'
  const types = lookupOptions(lookups.data, 'appointment_type').map((option) => ({ value: option.code, label: option.label_ar }))
  const visitTypes = lookupOptions(lookups.data, 'visit_type').map((option) => ({ value: option.code, label: option.label_ar }))
  const moving = opened !== null && isIsoDate(date) && date !== opened.appointment_date
  const submitLabel = mode.kind === 'create' ? 'حجز الموعد' : mode.kind === 'reschedule' ? 'نقل الموعد' : 'حفظ التعديل'
  const picked = form.getValues('patient')

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-label={mode.kind === 'create' ? 'حجز موعد جديد' : mode.kind === 'reschedule' ? 'إعادة جدولة الموعد' : 'تعديل الموعد'}
        onSubmit={(event) => void handleSubmit(send, () => focusFirstInvalid(formRef.current))(event)}
        className="space-y-5"
      >
        <fieldset disabled={frozen} className="min-w-0 space-y-5">
          <Controller
            control={control}
            name="patient"
            render={({ field, fieldState }) => (
              <PatientPicker
                value={field.value}
                onChange={(next) => choosePatient(next, field.onChange)}
                locked={lockPatient || opened !== null || askSwitch}
                error={fieldState.error?.message}
              />
            )}
          />
          {askSwitch && picked && (
            <SwitchPatientPrompt
              name={picked.full_name}
              cleared="الوقت ونوع الزيارة والملاحظات"
              onCancel={() => setAskSwitch(false)}
              onConfirm={() => {
                setAskSwitch(false)
                clearPatientDetails()
                setValue('patient', null, { shouldDirty: true })
              }}
            />
          )}

          {mode.kind === 'reschedule' && opened && (
            <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-navy-800/[0.06]">
              <p className="text-navy-800/65">الموعد الحالي</p>
              <p className="mt-0.5 font-semibold">
                {formatDay(opened.appointment_date)}
                {opened.appointment_time && (
                  <>
                    {' · '}
                    <bdi dir="ltr" className="tabular-nums">
                      {formatTime(opened.appointment_time)}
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

          {moving && opened && (
            <p className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm leading-relaxed text-[#6b480c] ring-1 ring-gold-500/30">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                من {formatDay(opened.appointment_date)} إلى {formatDay(date)}. نقل الموعد إلى يوم آخر يعيد حالته إلى «مجدول».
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
                ? 'جارٍ التحقق: تُرسل المحاولة نفسها بمفتاحها، فإن كانت قد حُفظت يعيدها الخادم ولا يكرّرها…'
                : status.failed
                  ? 'تعذّر التحقق من الحجز الآن. القيم مجمّدة كما أُرسلت. أعد التحقق، أو تخلَّ عن المحاولة لتعديل النموذج.'
                  : 'لم يتأكد الحجز: انقطع الاتصال قبل وصول الجواب. القيم مجمّدة كما أُرسلت حتى يُتحقق منها.'}
            </p>
            <p className="text-xs">التحقق يرسل المحاولة نفسها بمفتاحها: إن كانت قد حُفظت تُعرض كما هي، وإلا تُحفظ الآن مرة واحدة.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondaryButton} disabled={status.checking} onClick={() => verify(status.attempt)}>
                {status.checking && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                التحقق من الحجز
              </button>
              <button type="button" className={secondaryButton} disabled={status.checking} onClick={abandon}>
                التخلي عن هذه المحاولة
              </button>
            </div>
          </div>
        )}
        {status.kind === 'taken' && (
          <div role="alert" className="space-y-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
            <p>لم يُحفظ حجزك: للمريض موعد نشط آخر من النوع نفسه في هذا اليوم، حُجز بغير هذه المحاولة (من محطة أخرى أو قبلها). راجعه قبل أي حجز.</p>
            {status.rows.length > 0 && <OtherBookings rows={status.rows} />}
          </div>
        )}
        {status.kind === 'conflict' && (
          <div role="alert" className="space-y-3 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            <p>تغيّر هذا الموعد من محطة أخرى بعد أن فتحت النموذج، فلم يُحفظ ما أرسلته ولم يُكتب فوق التغيير. قيمك باقية في النموذج.</p>
            {status.loading ? (
              <p role="status">جارٍ جلب آخر نسخة محفوظة…</p>
            ) : status.latest ? (
              <LatestVersion appointment={status.latest}>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => {
                      const latest = status.latest
                      if (!latest) return
                      setOpened(latest)
                      reset(valuesOf(latest))
                      setStatus({ kind: 'idle' })
                    }}
                  >
                    اعتماد آخر نسخة
                  </button>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => {
                      // قيم المستخدم تبقى، وتُحفظ فوق آخر نسخة فقط حين يضغط الحفظ مجدداً
                      setOpened(status.latest)
                      setStatus({ kind: 'idle' })
                    }}
                  >
                    إبقاء قيمي على آخر نسخة
                  </button>
                </div>
              </LatestVersion>
            ) : (
              <div className="space-y-2">
                <p>تعذّر جلب آخر نسخة. لا يُحفظ شيء قبل مراجعتها.</p>
                {opened && (
                  <button type="button" className={secondaryButton} onClick={() => void loadLatest(opened)}>
                    إعادة المحاولة
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.08] pt-4">
          <button type="button" className={secondaryButton} disabled={pending} onClick={onCancel}>
            {status.kind === 'locked' ? 'إغلاق' : 'إلغاء'}
          </button>
          {status.kind !== 'locked' && (
            <button type="submit" className={primaryButton} disabled={pending || uncertain || status.kind === 'conflict'} aria-disabled={pending}>
              {mutation.isPending && !uncertain && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {mutation.isPending && !uncertain ? 'جارٍ الحفظ…' : submitLabel}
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
