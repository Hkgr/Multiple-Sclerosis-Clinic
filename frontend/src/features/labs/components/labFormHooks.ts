import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useForm, type FieldErrors, type Resolver, type UseFormReturn } from 'react-hook-form'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { nestErrors, sectionOf, validateLab, type LabFormValues, type LabTestDef, type SectionId, type ValidationContext } from '../labValues'
import { LAB_SECTIONS, sectionAnchor } from './labSections'

/** النموذج بقواعد LabPanelRequest نفسها (labValues)، والسياق (اليوم والتعريفات) يُقرأ لحظة التحقق */
export function useLabForm(defaults: LabFormValues, contextFor: () => ValidationContext): UseFormReturn<LabFormValues> {
  const contextRef = useRef(contextFor)
  useEffect(() => {
    contextRef.current = contextFor
  })
  const resolver: Resolver<LabFormValues> = (values) => {
    const errors = validateLab(values, contextRef.current())
    return Object.keys(errors).length ? { values: {}, errors: nestErrors(errors) as FieldErrors<LabFormValues> } : { values, errors: {} }
  }
  return useForm<LabFormValues>({ defaultValues: defaults, resolver, mode: 'onSubmit', reValidateMode: 'onChange', shouldFocusError: false })
}

/** فتح الأقسام والتنقل إلى الأخطاء (ومنها أخطاء الخادم بعد الحفظ) */
export function useLabSections(form: UseFormReturn<LabFormValues>, tests: readonly LabTestDef[]) {
  const formRef = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(LAB_SECTIONS.map(({ id }) => [id, true])) as Record<SectionId, boolean>)

  function reveal(list: string[]) {
    flushSync(() => setOpen((current) => ({ ...current, ...Object.fromEntries(list.map((path) => [sectionOf(path, tests), true])) })))
    focusFirstInvalid(formRef.current)
  }

  function goTo(id: string) {
    const section = LAB_SECTIONS.find((item) => sectionAnchor(item.id) === id)
    if (section) flushSync(() => setOpen((current) => ({ ...current, [section.id]: true })))
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true })
  }

  function focusField(path: string) {
    flushSync(() => setOpen((current) => ({ ...current, [sectionOf(path, tests)]: true })))
    try {
      form.setFocus(path as keyof LabFormValues)
    } catch {
      // «results» وحده لا مرجع له
    }
    if (path === 'results') document.getElementById(sectionAnchor('blood'))?.scrollIntoView({ block: 'start' })
    else document.activeElement?.scrollIntoView({ block: 'center' })
  }

  return { formRef, sections: { open, setOpen, reveal, goTo, focusField } }
}
