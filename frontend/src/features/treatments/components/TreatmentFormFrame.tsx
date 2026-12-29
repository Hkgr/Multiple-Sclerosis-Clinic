import { useEffect, type ReactNode, type RefObject } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import { FormProvider, useWatch, type FieldErrors, type UseFormReturn } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { errorPaths } from '../../../components/form/formUtils'
import { Section } from '../../../components/form/Section'
import { SectionNav } from '../../../components/form/SectionNav'
import type { Medication } from '../../lookups/api'
import { FIELD_LABELS, hasRituximabContent, medicationKind, sectionOf, type SectionId, type TreatmentFormValues } from '../treatmentValues'
import type { useTreatmentSections } from './treatmentFormHooks'
import { sectionAnchor, TREATMENT_SECTIONS } from './TreatmentFormSections'

/**
 * يتبع اختيار الدواء: اسم «الدواء الآخر» لا ينتقل إلى دواء معروف (يُمحى)، وملف Rituximab يبقى في الصفحة دون أن يُرسل
 * مع دواء آخر، مع تنبيه إن كان فيه ما أدخله المستخدم.
 */
function MedicationWatch({ form, medications }: { form: UseFormReturn<TreatmentFormValues>; medications: readonly Medication[] }) {
  const [medicationId, other, profile] = useWatch({ control: form.control, name: ['medication_id', 'medication_other', 'rituximab'] })
  const kind = medicationKind(medications, medicationId)
  useEffect(() => {
    if (kind !== 'other' && other !== '') form.setValue('medication_other', '', { shouldDirty: true })
  }, [kind, other, form])
  if (kind === 'rituximab' || kind === null || !hasRituximabContent(profile)) return null
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      في ملف Rituximab معلومات أدخلتها، ولن تُرسل مع هذا الدواء (يُحفظ العلاج بلا ملف Rituximab). تعود إن أعدت اختيار Rituximab قبل الحفظ.
    </p>
  )
}

type SectionsState = ReturnType<typeof useTreatmentSections>['sections']

type Props = {
  form: UseFormReturn<TreatmentFormValues>
  sections: SectionsState
  formRef: RefObject<HTMLFormElement | null>
  medications: readonly Medication[]
  headingId: string
  bodies: Record<SectionId, ReactNode>
  banner?: ReactNode
  generalErrors?: string[]
  /** القيم مقفلة (أثناء الحفظ، أو غير مؤكد، أو تعارض قيد المراجعة) */
  locked: boolean
  submit: { label: string; pendingLabel: string; pending: boolean; disabled: boolean; hint: string }
  cancel: { href?: string; label: string; onClick?: () => void }
  onValid: (values: TreatmentFormValues) => void
}

export function TreatmentFormFrame({ form, sections, formRef, medications, headingId, bodies, banner, generalErrors = [], locked, submit, cancel, onValid }: Props) {
  const { open, setOpen, reveal, goTo, focusField } = sections
  const paths = errorPaths(form.formState.errors)
  const totalErrors = paths.length + generalErrors.length
  const shown = TREATMENT_SECTIONS.filter((section) => bodies[section.id] !== null)
  const counts = paths.reduce<Partial<Record<SectionId, number>>>((all, path) => ({ ...all, [sectionOf(path)]: (all[sectionOf(path)] ?? 0) + 1 }), {})

  return (
    <FormProvider {...form}>
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
        <aside className="mb-4 lg:mb-0">
          <SectionNav
            sections={shown.map((section) => ({ id: sectionAnchor(section.id), number: section.number, title: section.title, errors: counts[section.id] ?? 0, required: section.required }))}
            onGo={goTo}
            stickyClass="lg:top-14"
          />
        </aside>
        <form
          ref={formRef}
          noValidate
          aria-labelledby={headingId}
          onSubmit={(event) => void form.handleSubmit(onValid, (errors: FieldErrors<TreatmentFormValues>) => reveal(errorPaths(errors)))(event)}
          className="min-w-0 space-y-3"
        >
          {banner}
          {totalErrors > 1 && (
            <nav aria-label="ملخص الأخطاء" className="rounded-2xl bg-white p-4 text-sm ring-1 ring-crimson-500/25">
              <p className="mb-2 font-semibold text-crimson-600">{totalErrors} حقول تحتاج مراجعة:</p>
              <ul className="flex flex-wrap gap-2">
                {paths.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      onClick={() => focusField(path)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-crimson-500/[0.06] px-2.5 text-crimson-600 hover:bg-crimson-500/10 focus-visible:outline-2 focus-visible:outline-crimson-500"
                    >
                      {FIELD_LABELS[path] ?? path}
                    </button>
                  </li>
                ))}
              </ul>
              {generalErrors.map((message) => (
                <p key={message} className="mt-2 text-crimson-600">
                  {message}
                </p>
              ))}
            </nav>
          )}
          <fieldset disabled={locked} className="min-w-0 space-y-3">
            <legend className="sr-only">بيانات العلاج</legend>
            {shown.map(({ id, number, title, description, required }) => (
              <Section
                key={id}
                id={sectionAnchor(id)}
                number={number}
                title={title}
                description={description}
                kind={required ? 'required' : 'optional'}
                open={open[id]}
                onToggle={required ? undefined : () => setOpen((current) => ({ ...current, [id]: !current[id] }))}
                errorCount={counts[id] ?? 0}
              >
                {id === 'drug' && <MedicationWatch form={form} medications={medications} />}
                {bodies[id]}
              </Section>
            ))}
          </fieldset>
          <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-t-xl lg:px-4">
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
              <p className="me-auto text-xs text-navy-800/60">
                {totalErrors > 0 ? (
                  <span className="text-sm font-medium text-crimson-600" aria-live="polite">
                    {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
                  </span>
                ) : (
                  submit.hint
                )}
              </p>
              {cancel.href ? (
                <Link
                  to={cancel.href}
                  className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
                >
                  {cancel.label}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={cancel.onClick}
                  className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
                >
                  {cancel.label}
                </button>
              )}
              <button
                type="submit"
                disabled={submit.disabled}
                className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submit.pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                {submit.pending ? submit.pendingLabel : submit.label}
              </button>
            </div>
          </div>
        </form>
      </div>
    </FormProvider>
  )
}
