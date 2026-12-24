import { useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, Search, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, useWatch, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { CheckboxField, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { LeaveDialog } from '../../../components/form/LeaveDialog'
import { toApiError } from '../../../lib/apiError'
import { clinicToday } from '../../../lib/format'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { useLeaveGuard } from '../../../lib/useLeaveGuard'
import type { Lookups } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { assessmentKeys, createAssessment, fetchAssessments, isUncertain, type SavedPatient } from '../api'
import {
  ASSESSMENT_LABELS,
  assessmentFormSchema,
  EDSS_VALUES,
  emptyAssessmentForm,
  FS_SCORES,
  POWER_SCORES,
  toAssessmentPayload,
  type AssessmentFormValues,
} from './assessmentValues'

const scoreOptions = (max: number): Option[] => Array.from({ length: max + 1 }, (_, value) => ({ value: String(value), label: String(value) }))
const edssOptions: Option[] = EDSS_VALUES.map((value) => ({ value, label: value === '0' ? '0' : Number(value).toFixed(1) }))
const grid = 'grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4'
const subheading = 'col-span-full mt-2 border-t border-navy-800/[0.06] pt-5 text-sm font-semibold first:mt-0 first:border-0 first:pt-0'

type Status =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'uncertain'; verified: 'no' | 'checking' | 'not-found' | 'failed'; message?: string }

type AssessmentFormProps = { patient: SavedPatient; lookups: Lookups; onSaved: () => void; onSkip: () => void }

export function AssessmentForm({ patient, lookups, onSaved, onSkip }: AssessmentFormProps) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [confirmSkip, setConfirmSkip] = useState(false)
  const options = (category: string): Option[] => lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))
  const doctors: Option[] = lookups.doctors.map((doctor) => ({ value: String(doctor.id), label: doctor.name }))

  const form = useForm<AssessmentFormValues>({
    defaultValues: emptyAssessmentForm(),
    resolver: zodResolver(assessmentFormSchema),
    shouldFocusError: false,
  })
  const unable = useWatch({ control: form.control, name: 't25fw_unable' })
  const mutation = useMutation({ mutationFn: (values: AssessmentFormValues) => createAssessment(patient.id, toAssessmentPayload(values)), retry: false })
  const blocker = useLeaveGuard(form.formState.isDirty && !mutation.isSuccess)
  const locked = status.kind === 'uncertain' && status.verified !== 'not-found'

  function done() {
    void queryClient.invalidateQueries({ queryKey: assessmentKeys.patient(patient.id) })
    void queryClient.invalidateQueries({ queryKey: ['appointments'] })
    onSaved()
  }

  function submit(values: AssessmentFormValues) {
    if (submitting.current || locked) return
    submitting.current = true
    setStatus({ kind: 'idle' })
    mutation.mutate(values, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: done,
      onError: (error) => {
        const apiError = toApiError(error)
        if (apiError.kind === 'validation') {
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = (key in ASSESSMENT_LABELS ? key : 'notes') as FieldPath<AssessmentFormValues>
            form.setError(path, { type: 'server', message: localizeServerMessage(messages[0] ?? '', key, ASSESSMENT_LABELS[key] ?? null) })
          }
          setStatus({ kind: 'error', message: 'تم تسجيل المريض، وتعذّر حفظ التقييم العصبي. راجع الحقول المعلّمة ثم أعد المحاولة.' })
          focusFirstInvalid(formRef.current)
          return
        }
        if (isUncertain(apiError)) {
          setStatus({ kind: 'uncertain', verified: 'no' })
          return
        }
        if (apiError.kind === 'unauthenticated') {
          toast.error('انتهت الجلسة. المريض مسجّل، لكن التقييم العصبي لم يُحفظ.')
          return
        }
        setStatus({ kind: 'error', message: `تم تسجيل المريض، وتعذّر حفظ التقييم العصبي. ${apiError.message}` })
      },
    })
  }

  /** قبل إعادة الإرسال بعد رد غامض: هل سُجّل تقييم أساسي بالتاريخ نفسه؟ */
  async function verify() {
    setStatus({ kind: 'uncertain', verified: 'checking' })
    try {
      const date = form.getValues('assessment_date')
      const list = await fetchAssessments(patient.id)
      if (list.some((item) => item.context === 'baseline' && item.assessment_date.slice(0, 10) === date)) {
        toast.success('وُجد التقييم العصبي في السجل: تم حفظه سابقاً.')
        done()
      } else {
        setStatus({ kind: 'uncertain', verified: 'not-found' })
      }
    } catch (error) {
      setStatus({ kind: 'uncertain', verified: 'failed', message: toApiError(error).message })
    }
  }

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-labelledby="assessment-heading"
        onSubmit={(event) => void form.handleSubmit(submit, () => focusFirstInvalid(formRef.current))(event)}
        className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-navy-800/[0.07] sm:p-6"
      >
        <div>
          <h2 id="assessment-heading" className="font-display text-lg font-semibold">
            1.5 التقييم العصبي الأساسي ودرجة EDSS
          </h2>
          <p className="mt-1 text-sm text-navy-800/60">
            للمريض <bdi className="font-semibold tabular-nums">{patient.code}</bdi>. كل الحقول اختيارية، لكن يلزم إدخال نتيجة واحدة على الأقل.
          </p>
        </div>

        {status.kind === 'error' && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {status.message}
          </div>
        )}
        {status.kind === 'uncertain' && (
          <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold">تم تسجيل المريض، وحفظ التقييم العصبي غير مؤكد.</p>
                <p>
                  {status.verified === 'not-found'
                    ? 'لم يُعثر على تقييم أساسي بهذا التاريخ، أي أنه لم يُحفظ. يمكنك الحفظ مجدداً.'
                    : 'تحقّق من التقييمات المسجلة قبل إعادة الحفظ حتى لا يتكرر.'}
                </p>
                {status.verified === 'failed' && <p>تعذّر التحقق: {status.message}</p>}
              </div>
            </div>
            {status.verified !== 'not-found' && (
              <button
                type="button"
                onClick={() => void verify()}
                disabled={status.verified === 'checking'}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
              >
                {status.verified === 'checking' ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Search className="size-4" aria-hidden="true" />}
                {status.verified === 'checking' ? 'جارٍ التحقق…' : 'التحقق من التقييمات المسجلة'}
              </button>
            )}
          </div>
        )}

        <div className={grid}>
          <TextField name="assessment_date" label="تاريخ التقييم" type="date" required min="1950-01-02" max={clinicToday()} />
          {doctors.length > 0 && <SelectField name="assessed_by" label="الفاحص" options={doctors} />}

          <p className={subheading}>درجات المنظومات الوظيفية (Kurtzke FS)</p>
          {FS_SCORES.map((score) => (
            <SelectField key={score.name} name={score.name} label={`${score.label} (0–${score.max})`} options={scoreOptions(score.max)} ltrOptions />
          ))}

          <RadioChips className="col-span-full" name="edss" legend="EDSS (درجة واحدة، يحددها الفاحص)" options={edssOptions} allowClear ltrLabels />

          <p className={subheading}>المشي والقوة العضلية</p>
          <TextField name="walking_distance_m" label="أقصى مسافة مشي بلا راحة أو مساعدة" ltr inputMode="numeric" unit="م" />
          <SelectField className="sm:col-span-1 lg:col-span-3" name="walking_aid" label="وسيلة المساعدة" options={options('walking_aid')} />
          {POWER_SCORES.map((score) => (
            <SelectField key={score.name} name={score.name} label={`القوة: ${score.label} (من 5)`} options={scoreOptions(5)} ltrOptions />
          ))}

          <p className={subheading}>البصر</p>
          <TextField name="visual_acuity_right" label="حدة البصر يمين (عشري)" ltr inputMode="decimal" hint="1.0 تعادل 6/6" />
          <TextField name="visual_acuity_left" label="حدة البصر يسار (عشري)" ltr inputMode="decimal" />
          <SelectField name="color_vision_right" label="رؤية الألوان يمين" options={options('color_vision')} />
          <SelectField name="color_vision_left" label="رؤية الألوان يسار" options={options('color_vision')} />
          <RadioChips
            name="rapd"
            legend="RAPD"
            options={[
              { value: 'yes', label: 'نعم' },
              { value: 'no', label: 'لا' },
            ]}
            allowClear
          />

          <p className={subheading}>Timed 25-Foot Walk وSDMT وPHQ-9</p>
          <div className="col-span-full">
            <CheckboxField name="t25fw_unable" label="غير قادر على إجراء T25FW" hint="يُسجَّل كنتيجة، ولا تُرسل الخطوات والأزمنة معه." />
          </div>
          {!unable && (
            <>
              <TextField name="t25fw_steps" label="عدد الخطوات" ltr inputMode="numeric" />
              <TextField name="t25fw_trial1_sec" label="المحاولة 1" ltr inputMode="decimal" unit="ث" />
              <TextField name="t25fw_trial2_sec" label="المحاولة 2" ltr inputMode="decimal" unit="ث" />
              <span className="hidden lg:block" aria-hidden="true" />
            </>
          )}
          <TextField name="sdmt_correct" label="SDMT (إجابات صحيحة)" ltr inputMode="numeric" />
          <SelectField className="lg:col-span-2" name="phq9_severity" label="PHQ-9 (إن أُجري)" options={options('phq9_severity')} />
          <TextField name="notes" label="ملاحظات" multiline className="col-span-full" />
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.06] pt-5">
          {/* إغلاق تقييم فيه قيم يحتاج تأكيداً: لا تُمسح بيانات الطبيب بصمت */}
          <button
            type="button"
            onClick={() => (form.formState.isDirty && !confirmSkip ? setConfirmSkip(true) : onSkip())}
            className={`inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 ${
              confirmSkip ? 'text-crimson-600 ring-1 ring-crimson-500/30 hover:bg-crimson-500/5' : 'text-navy-800/80 hover:bg-navy-800/5'
            }`}
          >
            {confirmSkip ? 'تأكيد الإغلاق دون حفظ التقييم' : 'لاحقاً'}
          </button>
          <button
            type="submit"
            disabled={mutation.isPending || locked}
            className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ التقييم'}
          </button>
        </div>
      </form>
      <LeaveDialog blocker={blocker} message="التقييم العصبي لم يُحفظ بعد. المريض نفسه مسجّل ولن يتأثر." />
    </FormProvider>
  )
}
