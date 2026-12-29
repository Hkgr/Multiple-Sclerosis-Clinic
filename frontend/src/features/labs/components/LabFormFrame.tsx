import type { ReactNode, RefObject } from 'react'
import { LoaderCircle } from 'lucide-react'
import { FormProvider, type FieldErrors, type UseFormReturn } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { errorPaths } from '../../../components/form/formUtils'
import { Section } from '../../../components/form/Section'
import { SectionNav } from '../../../components/form/SectionNav'
import { fieldLabel, sectionOf, type LabFormValues, type LabTestDef, type SectionId } from '../labValues'
import type { useLabSections } from './labFormHooks'
import { LAB_SECTIONS, sectionAnchor } from './labSections'

type SectionsState = ReturnType<typeof useLabSections>['sections']

type Props = {
  form: UseFormReturn<LabFormValues>
  tests: readonly LabTestDef[]
  sections: SectionsState
  formRef: RefObject<HTMLFormElement | null>
  headingId: string
  body: (id: SectionId) => ReactNode
  banner?: ReactNode
  generalErrors?: string[]
  locked: boolean
  submit: { label: string; pendingLabel: string; pending: boolean; disabled: boolean; hint: string }
  cancel: { href: string; label: string }
  onValid: (values: LabFormValues) => void
}

/** إطار نموذج التحليل: تنقل الأقسام، وملخص أخطاء قابل للنقر، والأقسام 01–06، وشريط حفظ ثابت لا يغطي الحقول */
export function LabFormFrame({ form, tests, sections, formRef, headingId, body, banner, generalErrors = [], locked, submit, cancel, onValid }: Props) {
  const { open, setOpen, reveal, goTo, focusField } = sections
  const paths = errorPaths(form.formState.errors)
  // خطأ «results» العام يظهر داخل قسم النتائج وفي الملخص، لا كحقل
  const totalErrors = paths.length + generalErrors.length
  const counts = paths.reduce<Partial<Record<SectionId, number>>>((all, path) => ({ ...all, [sectionOf(path, tests)]: (all[sectionOf(path, tests)] ?? 0) + 1 }), {})

  return (
    <FormProvider {...form}>
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
        <aside className="mb-4 lg:mb-0">
          <SectionNav
            sections={LAB_SECTIONS.map((section) => ({ id: sectionAnchor(section.id), number: section.number, title: section.title, errors: counts[section.id] ?? 0, required: section.required }))}
            onGo={goTo}
            stickyClass="lg:top-14"
          />
        </aside>
        <form
          ref={formRef}
          noValidate
          aria-labelledby={headingId}
          onSubmit={(event) => void form.handleSubmit(onValid, (errors: FieldErrors<LabFormValues>) => reveal(errorPaths(errors)))(event)}
          className="min-w-0 space-y-3 pb-2"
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
                      {fieldLabel(path, tests)}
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
          {totalErrors === 1 && generalErrors.length === 1 && (
            <p role="alert" className="rounded-2xl bg-white p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
              {generalErrors[0]}
            </p>
          )}
          <fieldset disabled={locked} className="min-w-0 space-y-3">
            <legend className="sr-only">بيانات التحليل</legend>
            {LAB_SECTIONS.map(({ id, number, title, description, required }) => (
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
                {body(id)}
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
              <Link
                to={cancel.href}
                className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
              >
                {cancel.label}
              </Link>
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
