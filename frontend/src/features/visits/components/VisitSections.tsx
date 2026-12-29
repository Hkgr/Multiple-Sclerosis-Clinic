import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, Eraser } from 'lucide-react'
import { get, useFormContext, useFormState, useWatch, type FieldValues } from 'react-hook-form'
import { CheckboxChips, FieldError, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { RetryButton, Skeleton } from '../../../components/ui/PageState'
import { useFieldError } from '../../../components/form/useFieldError'
import { formatCount, formatEdss, formatPartialDate } from '../../../lib/format'
import type { Lookups } from '../../lookups/api'
import { lookupOptions, useLookupLabel } from '../../lookups/hooks'
import { assessmentGrid, assessmentSubheading, EdssField, FsScoreFields, PowerFields, T25fwAndScales, VisionFields, WalkingFields } from '../../patients/registration/AssessmentFields'
import { signedEdss } from '../../patients/workspace/format'
import type { EdssPoint } from '../../patients/workspace/api'
import type { PatientTreatment } from '../api'

const chip =
  'relative inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 py-1.5 text-sm text-navy-800/85 transition-colors select-none hover:border-navy-800/30 has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.08] has-checked:font-semibold has-checked:text-myelin-600 has-focus-visible:outline-3 has-focus-visible:outline-myelin-500/40 has-disabled:cursor-not-allowed has-disabled:opacity-50'
const clearButton =
  'inline-flex min-h-10 items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-navy-800/60 hover:bg-navy-800/5 hover:text-navy-800 focus-visible:outline-2 focus-visible:outline-myelin-500'
const grid = 'grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4'

type SectionProps = { lookups: Lookups }

const optionsOf = (lookups: Lookups, category: string): Option[] => lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))

/* ───────────── 02 الحالة منذ الزيارة السابقة ───────────── */

export function SinceLastSection({ lookups }: SectionProps) {
  const answers = lookupOptions(lookups, 'yes_no_unknown')
  return (
    <div className="divide-y divide-navy-800/[0.06]">
      <p className="pb-3 text-xs leading-relaxed text-navy-800/55">لا إجابة مختارة مسبقاً. السؤال الذي لا تُختار له إجابة لا يُرسل، وهو غير «غير معروف».</p>
      {lookupOptions(lookups, 'visit_question').map((question) => (
        <QuestionRow key={question.code} code={question.code} text={question.label_ar} answers={answers.map((answer) => ({ value: answer.code, label: answer.label_ar }))} />
      ))}
    </div>
  )
}

function QuestionRow({ code, text, answers }: { code: string; text: string; answers: Option[] }) {
  const { register, setValue } = useFormContext<FieldValues>()
  const path = `answers.${code}.answer`
  const value: unknown = useWatch({ name: path })
  const error = useFieldError(path)
  const notesError = useFieldError(`answers.${code}.notes`)
  const id = useId()

  return (
    <div className="grid gap-x-4 gap-y-2 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div role="radiogroup" aria-labelledby={`${id}-q`} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}>
        <p id={`${id}-q`} className="mb-1.5 text-sm font-medium text-navy-800">
          {text}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {answers.map((answer) => (
            <label key={answer.value} className={chip}>
              <input type="radio" value={answer.value} {...register(path)} className="size-4 accent-myelin-500" />
              {answer.label}
            </label>
          ))}
          {typeof value === 'string' && value !== '' && (
            <button type="button" className={clearButton} onClick={() => setValue(path, '', { shouldDirty: true, shouldValidate: true })}>
              <Eraser className="size-3.5" aria-hidden="true" />
              مسح الإجابة<span className="sr-only">: {text}</span>
            </button>
          )}
        </div>
        <FieldError id={`${id}-error`} message={error} />
      </div>
      <div>
        <label htmlFor={`${id}-notes`} className="mb-1.5 block text-xs font-medium text-navy-800/65">
          ملاحظة (اختياري)
        </label>
        <input
          id={`${id}-notes`}
          aria-label={`ملاحظة: ${text}`}
          aria-invalid={notesError ? true : undefined}
          aria-describedby={notesError ? `${id}-notes-error` : undefined}
          autoComplete="off"
          {...register(`answers.${code}.notes`)}
          className="block min-h-10 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm focus:border-myelin-500 focus:outline-3 focus:outline-myelin-500/25 aria-[invalid=true]:border-crimson-500 disabled:bg-mist-50"
        />
        <FieldError id={`${id}-notes-error`} message={notesError} />
      </div>
    </div>
  )
}

/* ───────────── 03 العلاج والحالة العامة ───────────── */

type TreatmentState = { pending: boolean; error: string | null; onRetry: () => void; data: PatientTreatment[] | undefined }

/** saved: العلاج المحفوظ في الزيارة المفتوحة للتعديل. إن حُذف من سجل العلاجات يبقى خياراً باسمه، فلا يُمحى من الزيارة بصمت */
export function TreatmentSection({ lookups, treatments, saved }: SectionProps & { treatments: TreatmentState; saved?: { id: number; name: string | null } | null }) {
  const options: Option[] = (treatments.data ?? []).map((treatment) => ({
    value: String(treatment.id),
    label: [treatment.medication_name, treatment.dose_regimen, treatment.is_current ? 'العلاج الحالي' : 'علاج سابق'].filter(Boolean).join(' · '),
  }))
  if (saved && treatments.data && !treatments.data.some((treatment) => treatment.id === saved.id)) {
    options.push({ value: String(saved.id), label: `${saved.name ?? `علاج رقم ${saved.id}`} · محذوف من سجل العلاجات` })
  }
  return (
    <div className={grid}>
      <div className="sm:col-span-2">
        {treatments.pending ? (
          <div role="status" aria-label="جارٍ تحميل علاجات المريض">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="mt-2 h-11 w-full rounded-xl" />
          </div>
        ) : treatments.error ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-mist-50 p-3 text-sm">
            <p role="alert">تعذّر تحميل علاجات المريض. {treatments.error}</p>
            <RetryButton onRetry={treatments.onRetry} />
          </div>
        ) : options.length === 0 ? (
          <div>
            <p className="mb-1.5 text-sm font-medium text-navy-800/85">العلاج وقت الزيارة</p>
            <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/65">لا علاجات مسجّلة لهذا المريض. يُضاف العلاج من ملف المريض، والزيارة لا تغيّر سجل العلاج.</p>
          </div>
        ) : (
          <SelectField name="treatment_id" label="العلاج وقت الزيارة" options={options} hint="من علاجات المريض المسجّلة. اختياره لا يغيّر سجل العلاج." />
        )}
      </div>
      <SelectField name="adherence" label="الالتزام بالعلاج" options={optionsOf(lookups, 'visit_adherence')} />
      <TextField name="weight_kg" label="الوزن" ltr inputMode="decimal" unit="كغ" />
      <SelectField name="employment_status" label="العمل" options={optionsOf(lookups, 'employment_status')} />
      <SelectField name="smoking_status" label="التدخين" options={optionsOf(lookups, 'smoking_status')} />
    </div>
  )
}

/* ───────────── 04 التقييم العصبي وEDSS ───────────── */

const EXAM_FIELDS = ['power_upper_right', 'power_upper_left', 'power_lower_right', 'power_lower_left', 'visual_acuity_right', 'visual_acuity_left', 'rapd', 'color_vision_right', 'color_vision_left', 'notes']

export function NeuroSection({ lookups, lastEdss }: SectionProps & { lastEdss: EdssPoint | null | undefined }) {
  const options = (category: string) => optionsOf(lookups, category)
  const today = useWatch({ name: 'assessment.edss' }) as string
  const { errors } = useFormState<FieldValues>({ name: 'assessment' })
  const examErrors = EXAM_FIELDS.filter((field) => get(errors, `assessment.${field}`)).length
  const [open, setOpen] = useState(false)
  const examOpen = open || examErrors > 0

  return (
    <div className={assessmentGrid}>
      <p className="col-span-full -mb-2 text-xs leading-relaxed text-navy-800/55">
        كل الحقول اختيارية، والصفر قيمة تُحفظ. التقييم يُحفظ مع الزيارة بتاريخها وطبيبها، ويظهر في سجل EDSS.
      </p>
      <FsScoreFields prefix="assessment." />
      <p className={assessmentSubheading}>EDSS</p>
      <EdssField prefix="assessment." />
      <div className="col-span-full -mt-2 rounded-xl bg-mist-50 px-3 py-2 text-sm text-navy-800/75">
        {lastEdss ? (
          <>
            آخر EDSS مسجّل (من السجل):{' '}
            <bdi dir="ltr" className="font-semibold tabular-nums">
              {formatEdss(lastEdss.edss)}
            </bdi>{' '}
            بتاريخ {formatPartialDate(lastEdss.date)}
            {today !== '' && today !== undefined && (
              <>
                {' · '}الفرق عن قيمة اليوم:{' '}
                <bdi dir="ltr" className="font-semibold tabular-nums">
                  {signedEdss(Number(today) - lastEdss.edss)}
                </bdi>
              </>
            )}
          </>
        ) : (
          'لا EDSS مسجّل سابقاً لهذا المريض.'
        )}
      </div>
      <p className={assessmentSubheading}>المشي</p>
      <WalkingFields prefix="assessment." options={options} />
      <p className={assessmentSubheading}>Timed 25-Foot Walk وSDMT وPHQ-9</p>
      <T25fwAndScales prefix="assessment." options={options} />

      <div className="col-span-full border-t border-navy-800/[0.06] pt-4">
        <button
          type="button"
          aria-expanded={examOpen}
          aria-controls="visit-extended-exam"
          onClick={() => setOpen((current) => !current)}
          disabled={examErrors > 0}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl px-2 text-sm font-semibold text-navy-800 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-myelin-500 disabled:cursor-default"
        >
          <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${examOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          الفحص الموسّع: القوة العضلية والبصر وملاحظات التقييم (اختياري)
          {examErrors > 0 && <span className="rounded-full bg-crimson-500/10 px-2 text-xs text-crimson-600">{formatCount(examErrors)}</span>}
        </button>
      </div>
      <div id="visit-extended-exam" hidden={!examOpen} className={`col-span-full ${assessmentGrid}`}>
        <PowerFields prefix="assessment." />
        <VisionFields prefix="assessment." options={options} />
        <TextField name="assessment.notes" label="ملاحظات التقييم" multiline className="col-span-full" />
      </div>
    </div>
  )
}

/* ───────────── 05 تقييم الأعراض والوظائف ───────────── */

/** درجة العرض كما في visit_symptoms.score */
const SCORES: Option[] = [
  { value: '0', label: 'غائب' },
  { value: '1', label: 'خفيف' },
  { value: '2', label: 'متوسط' },
  { value: '3', label: 'شديد' },
]

export function SymptomsSection({ lookups }: SectionProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-navy-800/55">لا درجة مختارة مسبقاً. العرض الذي لا تُختار له درجة لا يُرسل، وهو غير «غائب».</p>
      <div aria-hidden="true" className="hidden grid-cols-[minmax(9rem,1fr)_repeat(4,5.5rem)_6rem] gap-x-2 border-b border-navy-800/[0.06] pb-1 text-xs font-medium text-navy-800/55 md:grid">
        <span>العرض</span>
        {SCORES.map((score) => (
          <span key={score.value} className="text-center">
            <bdi dir="ltr">{score.value}</bdi> {score.label}
          </span>
        ))}
        <span />
      </div>
      <div className="divide-y divide-navy-800/[0.05]">
        {lookupOptions(lookups, 'symptom').map((symptom) => (
          <SymptomRow key={symptom.code} code={symptom.code} name={symptom.label_ar} />
        ))}
      </div>
      <TextField name="most_bothersome_symptom" label="العرض الأكثر إزعاجاً للمريض" className="max-w-xl" />
    </div>
  )
}

function SymptomRow({ code, name }: { code: string; name: string }) {
  const { register, setValue } = useFormContext<FieldValues>()
  const path = `symptoms.${code}`
  const value: unknown = useWatch({ name: path })
  const error = useFieldError(path)
  const id = useId()
  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-name`}
      aria-invalid={error ? true : undefined}
      className="grid grid-cols-2 items-center gap-x-2 gap-y-1.5 py-1.5 sm:grid-cols-4 md:grid-cols-[minmax(9rem,1fr)_repeat(4,5.5rem)_6rem]"
    >
      <span id={`${id}-name`} className="col-span-full text-sm font-medium text-navy-800 md:col-span-1">
        {name}
      </span>
      {SCORES.map((score) => (
        <label key={score.value} className={`${chip} justify-center px-2 md:min-h-9`}>
          <input type="radio" value={score.value} {...register(path)} className="size-4 accent-myelin-500" />
          <span>
            <bdi dir="ltr" className="tabular-nums">
              {score.value}
            </bdi>{' '}
            <span className="md:sr-only">{score.label}</span>
          </span>
        </label>
      ))}
      <span className="col-span-full flex md:col-span-1">
        {typeof value === 'string' && value !== '' && (
          <button type="button" className={clearButton} onClick={() => setValue(path, '', { shouldDirty: true })}>
            <Eraser className="size-3.5" aria-hidden="true" />
            مسح<span className="sr-only"> درجة {name}</span>
          </button>
        )}
      </span>
      {error && (
        <span className="col-span-full">
          <FieldError id={`${id}-error`} message={error} />
        </span>
      )}
    </div>
  )
}

/* ───────────── 06 حالة المرض والقرار العلاجي ───────────── */

export function DecisionSection({ lookups }: SectionProps) {
  const decision = useWatch({ name: 'treatment_decision' }) as string
  return (
    <div className="space-y-5">
      <RadioChips name="disease_status" legend="حالة المرض" options={optionsOf(lookups, 'disease_status')} allowClear />
      <RadioChips name="treatment_decision" legend="القرار العلاجي" options={optionsOf(lookups, 'treatment_decision')} allowClear hint="يُسجَّل القرار فقط: لا يتغيّر سجل العلاج من هنا." />
      {decision === 'other' && <TextField name="treatment_decision_other" label="توضيح القرار العلاجي" required className="max-w-xl" />}
    </div>
  )
}

/* ───────────── 07 الفحوص والإحالات المطلوبة ───────────── */

export function OrdersSection({ lookups }: SectionProps) {
  const label = useLookupLabel()
  const orders = (useWatch({ name: 'orders' }) as string[] | undefined) ?? []
  const referrals = (useWatch({ name: 'referrals' }) as string[] | undefined) ?? []
  const orderCodes = lookupOptions(lookups, 'order_type').map((option) => option.code)
  const referralCodes = lookupOptions(lookups, 'referral_specialty').map((option) => option.code)
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <CheckboxChips name="orders" legend="الفحوص المطلوبة" options={optionsOf(lookups, 'order_type')} ltrLabels />
        <Details codes={orderCodes.filter((code) => orders.includes(code))} name="order_details" label={(code) => `تفاصيل: ${label('order_type', code)}`} />
      </div>
      <div className="space-y-3">
        <CheckboxChips name="referrals" legend="الإحالات" options={optionsOf(lookups, 'referral_specialty')} />
        <Details codes={referralCodes.filter((code) => referrals.includes(code))} name="referral_details" label={(code) => `تفاصيل: ${label('referral_specialty', code)}`} />
      </div>
    </div>
  )
}

function Details({ codes, name, label }: { codes: string[]; name: string; label: (code: string) => string }) {
  if (codes.length === 0) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {codes.map((code) => (
        <TextField key={code} name={`${name}.${code}`} label={label(code)} hint="اختياري، حتى 255 محرفاً." />
      ))}
    </div>
  )
}

/* ───────────── 08 الملاحظات وموعد المتابعة ───────────── */

/**
 * next: بديل حقلي الموعد القادم حين لا يُعدَّل من هنا (عند تعديل زيارة موعدها القادم حاضر له المريض أو منتهٍ).
 * nextHint: شرح ما يفعله الحفظ بالموعد القادم.
 */
export function NotesSection({ upcoming, minNext, next, nextHint = 'يُحجز مع حفظ الزيارة فقط، ولا يُغيَّر أي موعد محجوز للمريض.' }: {
  upcoming: ReactNode
  minNext: string | undefined
  next?: ReactNode
  nextHint?: string
}) {
  const notes = (useWatch({ name: 'clinical_notes' }) as string | undefined) ?? ''
  return (
    <div className="space-y-5">
      <div>
        <TextField name="clinical_notes" label="الملاحظات السريرية وخطة المتابعة" multiline />
        <p className={`mt-1 text-xs tabular-nums ${notes.length > 10000 ? 'text-crimson-600' : 'text-navy-800/55'}`}>{formatCount(notes.length)} / 10000 محرف</p>
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-navy-800">موعد المتابعة القادم (اختياري)</legend>
        {upcoming}
        {next ?? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <TextField name="next_date" label="تاريخ الموعد القادم" type="date" min={minNext} />
            <TextField name="next_time" label="الوقت (اختياري)" type="time" />
          </div>
        )}
        <p className="text-xs text-navy-800/55">{nextHint}</p>
      </fieldset>
    </div>
  )
}
