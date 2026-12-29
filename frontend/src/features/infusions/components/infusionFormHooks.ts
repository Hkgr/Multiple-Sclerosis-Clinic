import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useForm, type FieldErrors, type Resolver, type UseFormReturn } from 'react-hook-form'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { nestErrors, sectionOf, validateInfusion, type InfusionFormValues, type SectionId, type ValidationContext } from '../infusionValues'
import { INFUSION_SECTIONS, sectionAnchor } from './sectionMeta'

/** النموذج بقواعد InfusionRequest نفسها (infusionValues)، والسياق (العلاج المختار وحدود التحاليل) يُقرأ لحظة التحقق */
export function useInfusionForm(defaults: InfusionFormValues, contextFor: (values: InfusionFormValues) => ValidationContext): UseFormReturn<InfusionFormValues> {
  const contextRef = useRef(contextFor)
  useEffect(() => {
    contextRef.current = contextFor
  })
  const resolver: Resolver<InfusionFormValues> = (values) => {
    const errors = validateInfusion(values, contextRef.current(values))
    return Object.keys(errors).length ? { values: {}, errors: nestErrors(errors) as FieldErrors<InfusionFormValues> } : { values, errors: {} }
  }
  return useForm<InfusionFormValues>({ defaultValues: defaults, resolver, mode: 'onSubmit', reValidateMode: 'onChange', shouldFocusError: false })
}

/** فتح الأقسام والتنقل إلى الأخطاء (ومنها أخطاء الخادم بعد الحفظ) */
export function useInfusionSections(form: UseFormReturn<InfusionFormValues>) {
  const formRef = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(INFUSION_SECTIONS.map(({ id }) => [id, true])) as Record<SectionId, boolean>)

  function reveal(list: string[]) {
    flushSync(() => setOpen((current) => ({ ...current, ...Object.fromEntries(list.map((path) => [sectionOf(path), true])) })))
    focusFirstInvalid(formRef.current)
  }

  function goTo(id: string) {
    const section = INFUSION_SECTIONS.find((item) => sectionAnchor(item.id) === id)
    if (section) flushSync(() => setOpen((current) => ({ ...current, [section.id]: true })))
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true })
  }

  function focusField(path: string) {
    flushSync(() => setOpen((current) => ({ ...current, [sectionOf(path)]: true })))
    try {
      form.setFocus(path as keyof InfusionFormValues)
    } catch {
      // الحقول المركّبة لا مرجع واحداً لها
    }
    document.activeElement?.scrollIntoView({ block: 'center' })
  }

  return { formRef, sections: { open, setOpen, reveal, goTo, focusField } }
}

