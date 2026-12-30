import { useId, useState, type ReactNode } from 'react'
import { useController, useFormContext } from 'react-hook-form'
import { RadioChips, SelectField, TextField } from '../../../components/form/fields'
import { inputClass } from '../../../components/form/formUtils'
import { useFieldError } from '../../../components/form/useFieldError'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import type { LookupOption } from '../../lookups/api'
import { clinicToday } from '../../../lib/format'
import { DETAILS_MAX, displayValue, LINK_CONTEXT, MIN_DATE, NOT_DONE, sectionOfGroup, TEXT_MAX, type LabFormValues, type LabTestDef, type SectionId } from '../labValues'
import { QUALITATIVE_OPTIONS, TRI } from './labSections'
import type { LinkChoice } from './labFormSupport'

/**
 * رقم يقبل «لم يُجرَ» (فيتامين D، قرار المشفى): ثلاث حالات مستقلة. رقم (والصفر رقم)، أو «لم يُجرَ» (القيمة 'not_done')،
 * أو فارغ = لم يُسجّل فلا يُرسل. «لم يُجرَ» لا يصير صفراً ولا فراغاً.
 */
function NotDoneNumberField({ test }: { test: LabTestDef }) {
  const form = useFormContext<LabFormValues>()
  const name = `results.${test.code}` as const
  const {
    field: { value, onChange, onBlur, ref },
  } = useController({ name, control: form.control })
  const error = useFieldError(name)
  const id = useId()
  const notDone = value === NOT_DONE
  const label = `${test.name_ar} (${test.code})`
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800/85">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          ref={ref}
          name={name}
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={notDone}
          value={notDone ? '' : (value ?? '')}
          placeholder={notDone ? 'لم يُجرَ' : 'لم يُسجّل'}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          className={`${inputClass} text-left tabular-nums ${test.unit ? 'pe-12' : ''}`}
        />
        {test.unit && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-xs text-navy-800/50">
            {test.unit}
          </span>
        )}
      </div>
      <label className="mt-1.5 inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-navy-800/85">
        <input type="checkbox" className="size-4 accent-myelin-500" checked={notDone} aria-label={`«لم يُجرَ» لـ ${test.code}`} onChange={(event) => onChange(event.target.checked ? NOT_DONE : '')} />
        لم يُجرَ
      </label>
      <p id={`${id}-hint`} className="text-xs leading-relaxed text-navy-800/55">
        {test.name_en}. «لم يُجرَ» تُحفظ كما هي، والفارغ «لم يُسجّل» ولا يُرسل.
      </p>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-crimson-600">
          {error}
        </p>
      )}
    </div>
  )
}

/** تحليل أوقفت العيادة إدخاله (IgG الكلي): قيمته المحفوظة للقراءة فقط، وتُرسل كما هي فلا تضيع */
function RetiredField({ test }: { test: LabTestDef }) {
  const form = useFormContext<LabFormValues>()
  const value = form.watch(`results.${test.code}`)
  const error = useFieldError(`results.${test.code}`)
  const shown = displayValue(test.result_type === 'numeric' && value !== NOT_DONE && value !== '' ? Number(value) : value)
  return (
    <div role="group" aria-label={`${test.name_ar} (${test.code}): قيمة تاريخية`} className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm ring-1 ring-navy-800/10">
      <p className="font-medium text-navy-800/85">
        {test.name_ar} ({test.code})
      </p>
      <p className="mt-1">
        <bdi dir="ltr" className="tabular-nums">
          {shown}
          {test.unit && value !== NOT_DONE ? ` ${test.unit}` : ''}
        </bdi>
      </p>
      <p className="mt-1 text-xs leading-relaxed text-navy-800/60">قيمة تاريخية. أوقفت العيادة إدخال هذا التحليل، فتبقى كما حُفظت ولا تُعدَّل.</p>
      {error && <p className="mt-1.5 text-xs text-crimson-600">{error}</p>}
    </div>
  )
}

/** حقل نتيجة واحد حسب نوعه في القوائم: رقم بوحدته، أو سلبي/إيجابي/لم يُجرَ، أو نص. تحليل لا تعرفه القوائم: نص كما حُفظ */
function ResultField({ test }: { test: LabTestDef }) {
  const name = `results.${test.code}`
  const label = `${test.name_ar} (${test.code})`
  if (test.retired) return <RetiredField test={test} />
  if (test.result_type === 'numeric' && test.allows_not_done) return <NotDoneNumberField test={test} />
  if (test.result_type === 'numeric')
    return <TextField name={name} label={label} ltr inputMode="decimal" unit={test.unit ?? undefined} placeholder="لم يُسجّل" hint={test.name_en} />
  if (test.result_type === 'qualitative') return <SelectField name={name} label={label} options={QUALITATIVE_OPTIONS} placeholder="لم يُسجّل (لا يُرسل)" hint={test.name_en} />
  return <TextField name={name} label={label} placeholder="لم يُسجّل" hint={test.name_en} />
}

function ResultGrid({ tests }: { tests: LabTestDef[] }) {
  if (tests.length === 0) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {tests.map((test) => (
        <ResultField key={test.code} test={test} />
      ))}
    </div>
  )
}

type InfoProps = {
  contexts: LookupOption[]
  treatments: LinkChoice[]
  infusions: LinkChoice[]
  /** المعرّف المحفوظ (عند التعديل): يبقى خياراً ولو أُرشف، ولا يُختار محذوف جديد */
  saved: { treatment_id: string; infusion_id: string }
  notices?: ReactNode
}

/** 01: التاريخ والسياق والارتباط. تغيير السياق يمسح ارتباطاً لم يعد ينطبق بعد تأكيد صريح */
function InfoSection({ contexts, treatments, infusions, saved, notices }: InfoProps) {
  const form = useFormContext<LabFormValues>()
  // السياق حقل متحكَّم به: تغييره يمر بالتأكيد أولاً إن كان سيمسح ارتباطاً
  const {
    field: { ref: contextRef, value: context },
  } = useController({ name: 'context', control: form.control })
  const treatmentId = form.watch('treatment_id')
  const infusionId = form.watch('infusion_id')
  const contextError = useFieldError('context')
  const [pending, setPending] = useState<string | null>(null)
  const lost = (next: string) => [
    ...(next !== LINK_CONTEXT.treatment_id && treatmentId !== '' ? ['treatment_id' as const] : []),
    ...(next !== LINK_CONTEXT.infusion_id && infusionId !== '' ? ['infusion_id' as const] : []),
  ]

  function apply(next: string) {
    form.setValue('context', next, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })
    for (const key of lost(next)) form.setValue(key, '', { shouldDirty: true })
  }

  const linkOptions = (rows: LinkChoice[], current: string) => rows.filter((row) => !row.deleted || String(row.id) === current).map((row) => ({ value: String(row.id), label: row.label }))

  return (
    <div className="space-y-4">
      {notices}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name="panel_date" label="تاريخ التحليل" type="date" required min={MIN_DATE} max={clinicToday()} />
        <div>
          <label htmlFor="lab-context" className="mb-1.5 block text-sm font-medium text-navy-800/85">
            السياق
            <span aria-hidden="true" className="ms-1 text-crimson-500">
              *
            </span>
          </label>
          <select
            id="lab-context"
            name="context"
            ref={contextRef}
            value={context}
            aria-required
            aria-invalid={contextError ? true : undefined}
            aria-describedby={contextError ? 'lab-context-error' : undefined}
            className={inputClass}
            onChange={(event) => {
              const next = event.target.value
              if (lost(next).length) setPending(next)
              else apply(next)
            }}
          >
            <option value="">اختر السياق</option>
            {contexts.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label_ar}
              </option>
            ))}
          </select>
          {contextError && (
            <p id="lab-context-error" className="mt-1.5 text-xs text-crimson-600">
              {contextError}
            </p>
          )}
        </div>
        {context === LINK_CONTEXT.treatment_id && (
          <SelectField
            name="treatment_id"
            label="العلاج المرتبط"
            options={linkOptions(treatments, saved.treatment_id)}
            placeholder="بلا ربط بعلاج"
            hint="تحاليل قبل بدء علاج: اختر العلاج صراحة. لا يُختار علاج تلقائياً."
          />
        )}
        {context === LINK_CONTEXT.infusion_id && (
          <SelectField name="infusion_id" label="جلسة التسريب المرتبطة" options={linkOptions(infusions, saved.infusion_id)} placeholder="بلا ربط بجلسة" hint="الربط لا يغيّر الجلسة ولا تاريخها." />
        )}
      </div>
      <ConfirmDialog
        open={pending !== null}
        title="تغيير سياق التحليل؟"
        confirmLabel="نعم، غيّر السياق"
        onConfirm={() => {
          if (pending !== null) apply(pending)
          setPending(null)
        }}
        onCancel={() => setPending(null)}
      >
        <p>السياق الجديد لا يقبل الارتباط الحالي، فسيُزال عند الحفظ:</p>
        <ul className="list-disc ps-5">
          {pending !== null && lost(pending).map((key) => <li key={key}>{key === 'treatment_id' ? 'الربط بالعلاج' : 'الربط بجلسة التسريب'}</li>)}
        </ul>
        <p>لا يُحذف العلاج ولا الجلسة نفسها.</p>
      </ConfirmDialog>
    </div>
  )
}

/** 05: العدوى الحديثة بثلاث حالات، وتفاصيلها عند «نعم» فقط، والتحاليل الأخرى نصاً، وتحاليل المجموعات الأخرى */
function OtherSection({ tests }: { tests: LabTestDef[] }) {
  const form = useFormContext<LabFormValues>()
  const infection = form.watch('recent_infection')
  return (
    <div className="space-y-4">
      <RadioChips name="recent_infection" legend="عدوى حديثة" options={TRI} />
      {infection === 'true' && <TextField name="recent_infection_details" label="تفاصيل العدوى" hint={`حتى ${DETAILS_MAX} حرف.`} />}
      <ResultGrid tests={tests} />
      <TextField name="other_tests" label="تحاليل أخرى" multiline hint={`نتائج لا حقل لها أعلاه، نصاً كما وردت. حتى ${TEXT_MAX} حرف.`} />
    </div>
  )
}

type BodyProps = {
  id: SectionId
  tests: LabTestDef[]
  info: InfoProps
  /** رسالة «النتائج» العامة (سجل فارغ) تظهر في أول أقسام النتائج */
  emptyError?: string
}

/** محتوى قسم واحد من النموذج */
export function LabSectionBody({ id, tests, info, emptyError }: BodyProps) {
  const known = new Set(tests.map((test) => test.code))
  const form = useFormContext<LabFormValues>()
  // تحاليل محفوظة لا تعرفها القوائم: تبقى حقولاً نصية في «نتائج أخرى»، فلا تضيع عند التعديل
  const extra: LabTestDef[] = Object.keys(form.getValues('results'))
    .filter((code) => !known.has(code))
    .map((code) => ({ code, name_ar: code, name_en: code, result_type: 'unknown', group: 'other' }))
  const current = form.getValues('results')
  // الموقوف (IgG الكلي) لا حقل له إلا إن كانت له قيمة محفوظة في هذا التحليل
  const inSection = (section: SectionId) => tests.filter((test) => sectionOfGroup(test.group) === section && (!test.retired || (current[test.code] ?? '') !== ''))
  switch (id) {
    case 'info':
      return <InfoSection {...info} />
    case 'blood':
      return (
        <div className="space-y-3">
          {emptyError && (
            <p role="alert" className="rounded-xl bg-crimson-500/[0.06] px-3 py-2.5 text-sm text-crimson-600">
              {emptyError}
            </p>
          )}
          <ResultGrid tests={inSection('blood')} />
        </div>
      )
    case 'organs':
    case 'infection':
      return <ResultGrid tests={inSection(id)} />
    case 'other':
      return <OtherSection tests={[...inSection('other'), ...extra]} />
    case 'review':
      return <TextField name="interpretation" label="التفسير والمراجعة" multiline hint="يكتبه الطبيب. لا يُستنتج من النتائج تلقائياً." />
  }
}
