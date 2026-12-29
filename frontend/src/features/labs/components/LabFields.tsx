import { useState, type ReactNode } from 'react'
import { useController, useFormContext } from 'react-hook-form'
import { RadioChips, SelectField, TextField } from '../../../components/form/fields'
import { inputClass } from '../../../components/form/formUtils'
import { useFieldError } from '../../../components/form/useFieldError'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import type { LookupOption } from '../../lookups/api'
import { clinicToday } from '../../../lib/format'
import { DETAILS_MAX, LINK_CONTEXT, MIN_DATE, sectionOfGroup, TEXT_MAX, type LabFormValues, type LabTestDef, type SectionId } from '../labValues'
import { QUALITATIVE_OPTIONS, TRI } from './labSections'
import type { LinkChoice } from './labFormSupport'

/** حقل نتيجة واحد حسب نوعه في القوائم: رقم بوحدته، أو سلبي/إيجابي/لم يُجرَ، أو نص. تحليل لا تعرفه القوائم: نص كما حُفظ */
function ResultField({ test }: { test: LabTestDef }) {
  const name = `results.${test.code}`
  const label = `${test.name_ar} (${test.code})`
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
  const inSection = (section: SectionId) => tests.filter((test) => sectionOfGroup(test.group) === section)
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
