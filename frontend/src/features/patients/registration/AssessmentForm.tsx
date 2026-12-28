import { useEffect, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, useWatch, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { CheckboxField, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { toApiError } from '../../../lib/apiError'
import { clinicToday } from '../../../lib/format'
import { localizeServerMessage } from '../../../lib/serverMessages'
import type { Work } from '../../../lib/useWorkGuard'
import type { Lookups } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { createAssessment, isUncertain, newAttemptKey, type JsonBody } from '../api'
import { refreshPatient, updateAssessment, type AssessmentRecord } from '../workspace/api'
import {
  ASSESSMENT_LABELS,
  assessmentFormSchema,
  EDSS_VALUES,
  emptyAssessmentForm,
  FS_SCORES,
  POWER_SCORES,
  STANDALONE_CONTEXTS,
  toAssessmentPayload,
  toAssessmentUpdate,
  valuesFromAssessment,
  type AssessmentFormValues,
} from './assessmentValues'
import type { UpdateBody } from './patientValues'

const scoreOptions = (max: number): Option[] => Array.from({ length: max + 1 }, (_, value) => ({ value: String(value), label: String(value) }))
const edssOptions: Option[] = EDSS_VALUES.map((value) => ({ value, label: value === '0' ? '0' : Number(value).toFixed(1) }))
const grid = 'grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4'
const subheading = 'col-span-full mt-2 border-t border-navy-800/[0.06] pt-5 text-sm font-semibold first:mt-0 first:border-0 first:pt-0'

type Status =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  /** الطلب أُرسل ولم يصل جواب مؤكد: يُعاد بالمفتاح نفسه، فلا يتكرر التقييم */
  | { kind: 'uncertain'; checking: boolean; again?: boolean }

/** إنشاء بمفتاح محاولة ثابت (يُعاد بعد انقطاع دون تكرار)، أو تعديل بكل الحقول (PUT، إعادته لا تغيّر شيئاً) */
type Attempt = { key: string; payload: JsonBody } | { key: null; payload: UpdateBody }

/**
 * registration: التقييم الأساسي في آخر التسجيل.
 * create: تقييم مستقل جديد من ملف المريض (أساسي أو آخر).
 * edit: تعديل تقييم مستقل محفوظ. تقييمات الزيارات والتسريبات والانتكاسات لا تُعدَّل هنا.
 */
export type AssessmentMode = 'registration' | 'create' | 'edit'

const COPY: Record<AssessmentMode, { title: string; save: string; skip: string; failed: string; session: string }> = {
  registration: {
    title: '08 · التقييم العصبي الأساسي ودرجة EDSS',
    save: 'حفظ التقييم',
    skip: 'لاحقاً',
    failed: 'المريض مسجّل، وتعذّر حفظ التقييم العصبي.',
    session: 'انتهت الجلسة. المريض مسجّل، لكن التقييم العصبي لم يُحفظ.',
  },
  create: {
    title: 'إضافة تقييم عصبي',
    save: 'حفظ التقييم',
    skip: 'إلغاء',
    failed: 'تعذّر حفظ التقييم العصبي.',
    session: 'انتهت الجلسة، فلم يُحفظ التقييم. سجّل الدخول ثم أعد المحاولة.',
  },
  edit: {
    title: 'تعديل التقييم العصبي',
    save: 'حفظ التعديل',
    skip: 'إلغاء',
    failed: 'تعذّر حفظ تعديل التقييم.',
    session: 'انتهت الجلسة، فلم يُحفظ التعديل. سجّل الدخول ثم أعد المحاولة.',
  },
}

type AssessmentFormProps = {
  patient: { id: number; code: string }
  lookups: Lookups
  mode?: AssessmentMode
  /** التقييم المحفوظ في وضع edit */
  record?: AssessmentRecord
  onSaved: (replayed: boolean) => void
  /** «لاحقاً» أو «إلغاء»: الصفحة تقرر هل يحتاج الإغلاق تأكيداً، حسب onWorkChange */
  onSkip: () => void
  /** حالة العمل لحماية الصفحة: قيم لم تُحفظ، أو إرسال جارٍ، أو حفظ غير مؤكد */
  onWorkChange: (work: Work) => void
}

export function AssessmentForm({ patient, lookups, mode = 'registration', record, onSaved, onSkip, onWorkChange }: AssessmentFormProps) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const attempt = useRef<Attempt | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const options = (category: string): Option[] => lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))
  const editing = mode === 'edit' && record ? record : null
  const copy = COPY[editing ? 'edit' : mode]
  const doctors: Option[] = lookups.doctors.map((doctor) => ({ value: String(doctor.id), label: doctor.name }))
  // الفاحص المحفوظ يبقى خياراً ولو لم يعد في قائمة الأطباء، فلا يُمسح بصمت عند التعديل
  if (editing?.assessor && !doctors.some((doctor) => doctor.value === String(editing.assessor?.id))) {
    doctors.unshift({ value: String(editing.assessor.id), label: editing.assessor.name })
  }
  const contexts: Option[] = options('assessment_context').filter((option) => STANDALONE_CONTEXTS.includes(option.value))

  const form = useForm<AssessmentFormValues>({
    defaultValues: editing ? valuesFromAssessment(editing) : emptyAssessmentForm(),
    resolver: zodResolver(assessmentFormSchema),
    shouldFocusError: false,
  })
  const unable = useWatch({ control: form.control, name: 't25fw_unable' })
  const mutation = useMutation({
    retry: false,
    mutationFn: async (current: Attempt) => {
      if (current.key === null) {
        await updateAssessment(patient.id, editing?.id ?? 0, current.payload)
        return { replayed: false }
      }
      return createAssessment(patient.id, current.payload, current.key)
    },
  })
  const uncertain = status.kind === 'uncertain'
  const pending = mutation.isPending || (status.kind === 'uncertain' && status.checking)
  const work: Work = pending ? 'pending' : uncertain ? 'uncertain' : form.formState.isDirty && !mutation.isSuccess ? 'dirty' : 'clean'

  useEffect(() => onWorkChange(work), [work, onWorkChange])
  // عند إغلاق النموذج لا يبقى شيء يحتاج حماية
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  function send(current: Attempt) {
    if (submitting.current) return
    submitting.current = true
    mutation.mutate(current, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: ({ replayed }) => {
        attempt.current = null
        // التقييمات والملخص (EDSS في الرأس والنظرة العامة) والتنبيهات والمواعيد
        void refreshPatient(queryClient, patient.id)
        onSaved(replayed)
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (current.key !== null && isUncertain(apiError)) {
          setStatus((previous) => ({ kind: 'uncertain', checking: false, again: previous.kind === 'uncertain' }))
          return
        }
        attempt.current = null
        if (apiError.kind === 'validation') {
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = (key in ASSESSMENT_LABELS ? key : 'notes') as FieldPath<AssessmentFormValues>
            form.setError(path, { type: 'server', message: localizeServerMessage(messages[0] ?? '', key, ASSESSMENT_LABELS[key] ?? null) })
          }
          setStatus({ kind: 'error', message: `${copy.failed} راجع الحقول المعلّمة ثم أعد المحاولة.` })
          focusFirstInvalid(formRef.current)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          // لا يبقى التحقق معلّقاً: الطلب رُفض قبل الحفظ
          setStatus({ kind: 'idle' })
          toast.error(copy.session)
          return
        }
        if (apiError.kind === 'conflict' && editing) {
          setStatus({ kind: 'error', message: 'هذا التقييم مرتبط بزيارة أو تسريبة أو انتكاسة، ويُعدَّل من مصدره.' })
          return
        }
        if (apiError.status === 404 && editing) {
          setStatus({ kind: 'error', message: 'لم يعد هذا التقييم موجوداً، ربما حُذف. أغلق النموذج وحدّث السجل.' })
          void refreshPatient(queryClient, patient.id)
          return
        }
        if (apiError.kind === 'conflict') {
          setStatus({
            kind: 'error',
            message: 'تبيّن أن هذا التقييم حُفظ في المحاولة السابقة ثم حُذف بعد ذلك، فلم يُحفظ من جديد. احفظه مجدداً إن كان مطلوباً.',
          })
          return
        }
        setStatus({ kind: 'error', message: `${copy.failed} ${apiError.message}` })
      },
    })
  }

  function submit(values: AssessmentFormValues) {
    if (submitting.current || uncertain) return
    setStatus({ kind: 'idle' })
    attempt.current = editing ? { key: null, payload: toAssessmentUpdate(values) } : { key: newAttemptKey(), payload: toAssessmentPayload(values) }
    send(attempt.current)
  }

  function confirmAttempt() {
    if (!attempt.current) return
    setStatus({ kind: 'uncertain', checking: true })
    send(attempt.current)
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
            {copy.title}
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
                <p className="font-semibold">المريض مسجّل، وحفظ التقييم العصبي غير مؤكد.</p>
                <p>«التحقق وإكمال الحفظ» يرسل التقييم نفسه: إن كان قد حُفظ يعيده الخادم ولا يكرره. المريض لا يُسجَّل مرة أخرى.</p>
                {status.again && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={confirmAttempt}
              disabled={status.checking}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
            >
              {status.checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
              {status.checking ? 'جارٍ التحقق…' : 'التحقق وإكمال الحفظ'}
            </button>
          </div>
        )}

        <fieldset disabled={mutation.isPending || uncertain} className={`min-w-0 ${grid}`}>
          <legend className="sr-only">قيم التقييم العصبي</legend>
          {mode !== 'registration' && contexts.length > 0 && (
            <RadioChips className="sm:col-span-2" name="context" legend="مصدر التقييم" required options={contexts} />
          )}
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
          <SelectField className="lg:col-span-2" name="phq9_severity" label="PHQ-9: شدة الأعراض (إن أُجري)" options={options('phq9_severity')} ltrOptions />
          <TextField name="notes" label="ملاحظات" multiline className="col-span-full" />
        </fieldset>

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.06] pt-5">
          {/* إغلاق تقييم فيه قيم أو حفظ لم يكتمل يمر بتأكيد الصفحة: لا تُمسح بيانات الطبيب بصمت */}
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
          >
            {copy.skip}
          </button>
          <button
            type="submit"
            disabled={mutation.isPending || uncertain}
            className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {mutation.isPending ? 'جارٍ الحفظ…' : copy.save}
          </button>
        </div>
      </form>
    </FormProvider>
  )
}
