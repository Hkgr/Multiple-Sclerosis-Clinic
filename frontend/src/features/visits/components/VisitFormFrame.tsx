import type { ReactNode, RefObject } from 'react'
import { LoaderCircle } from 'lucide-react'
import { FormProvider, type FieldErrors, type UseFormReturn } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { errorPaths } from '../../../components/form/formUtils'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { Section } from '../../../components/form/Section'
import { SectionNav, type NavSection } from '../../../components/form/SectionNav'
import type { Work } from '../../../lib/useWorkGuard'
import { useLookupLabel } from '../../lookups/hooks'
import { labelForPath, SECTION_IDS, sectionOf, type SectionId, type VisitFormValues } from '../visitValues'
import { anchor, VISIT_SECTIONS, type VisitSectionsState } from './useVisitSections'

/*
 * إطار نموذج الزيارة المشترك بين الإنشاء (VisitForm) والتعديل (VisitEditForm): الأقسام الثمانية وتنقّلها،
 * وملخص الأخطاء والانتقال إلى الحقل، وشريط الحفظ الثابت، وتحذير المغادرة. ما يختلف (القسم 01، والموعد القادم،
 * والحفظ والتعارض) يأتي من الصفحة.
 */

type Props = {
  form: UseFormReturn<VisitFormValues>
  sections: VisitSectionsState
  formRef: RefObject<HTMLFormElement | null>
  /** عنوان الصفحة (h1) الذي يسمّي النموذج */
  headingId: string
  /** وصف القسم 01 حين يختلف (التعديل لا يختار موعداً) */
  visitDescription?: string
  bodies: Record<SectionId, ReactNode>
  /** تنبيهات أعلى النموذج: الرفض، وعدم التأكد، والتعارض */
  banner: ReactNode
  generalErrors: string[]
  /** القيم مقفلة (أثناء الحفظ، أو غير مؤكد، أو بعد الحفظ) */
  locked: boolean
  submit: { label: string; pendingLabel: string; pending: boolean; disabled: boolean; hint: string }
  cancel: { href: string; label: string }
  onValid: (values: VisitFormValues) => void
  guard: { open: boolean; work: Work; stay: () => void; leave: () => void; messages: Record<'dirty' | 'uncertain' | 'pending', string> }
}

export function VisitFormFrame({ form, sections, formRef, headingId, visitDescription, bodies, banner, generalErrors, locked, submit, cancel, onValid, guard }: Props) {
  const label = useLookupLabel()
  const paths = errorPaths(form.formState.errors)
  const sectionErrors = paths.reduce<Record<SectionId, number>>(
    (counts, path) => ({ ...counts, [sectionOf(path)]: counts[sectionOf(path)] + 1 }),
    Object.fromEntries(SECTION_IDS.map((id) => [id, 0])) as Record<SectionId, number>,
  )
  const totalErrors = paths.length + generalErrors.length
  const nav: NavSection[] = VISIT_SECTIONS.map((section) => ({
    id: anchor(section.id),
    number: section.number,
    title: section.title,
    errors: sectionErrors[section.id],
    required: section.id === 'visit',
  }))

  return (
    <FormProvider {...form}>
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
        <aside className="mb-4 lg:mb-0">
          <SectionNav sections={nav} onGo={sections.goTo} stickyClass="lg:top-14" />
        </aside>

        <form
          ref={formRef}
          noValidate
          aria-labelledby={headingId}
          onSubmit={(event) => void form.handleSubmit(onValid, (errors: FieldErrors<VisitFormValues>) => sections.reveal(errorPaths(errors)))(event)}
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
                      onClick={() => sections.focusField(path)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-crimson-500/[0.06] px-2.5 text-crimson-600 hover:bg-crimson-500/10 focus-visible:outline-2 focus-visible:outline-crimson-500"
                    >
                      <span className="text-xs tabular-nums opacity-70">{VISIT_SECTIONS.find((section) => section.id === sectionOf(path))?.number}</span>
                      {labelForPath(path, label)}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {/* أثناء الحفظ أو عدم التأكد: القيم مقفلة حتى لا يختلف المحفوظ عما يظهر */}
          <fieldset disabled={locked} className="min-w-0 space-y-3">
            <legend className="sr-only">بيانات الزيارة</legend>
            {VISIT_SECTIONS.map(({ id, number, title, description }) => (
              <Section
                key={id}
                id={anchor(id)}
                number={number}
                title={title}
                description={id === 'visit' && visitDescription ? visitDescription : description}
                kind={id === 'visit' ? 'required' : 'optional'}
                open={sections.open[id]}
                onToggle={id === 'visit' ? undefined : () => sections.setOpen((current) => ({ ...current, [id]: !current[id] }))}
                errorCount={sectionErrors[id]}
              >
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
      <GuardDialog open={guard.open} work={guard.work} onStay={guard.stay} onLeave={guard.leave} messages={guard.messages} />
    </FormProvider>
  )
}

