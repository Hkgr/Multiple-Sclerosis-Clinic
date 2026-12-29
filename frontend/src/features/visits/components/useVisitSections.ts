import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { UseFormReturn } from 'react-hook-form'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { SECTION_IDS, sectionOf, type SectionId, type VisitFormValues } from '../visitValues'

export const anchor = (id: string) => `visit-${id}`

export const VISIT_SECTIONS: { id: SectionId; number: string; title: string; description: string }[] = [
  { id: 'visit', number: '01', title: 'بيانات الزيارة', description: 'الموعد الذي تكمله الزيارة، والمستشفى والتاريخ والنوع والطبيب.' },
  { id: 'since', number: '02', title: 'الحالة منذ الزيارة السابقة', description: 'نعم / لا / غير معروف، وملاحظة لكل سؤال.' },
  { id: 'treatment', number: '03', title: 'العلاج والحالة العامة', description: 'العلاج وقت الزيارة والالتزام والوزن والعمل والتدخين.' },
  { id: 'neuro', number: '04', title: 'التقييم العصبي وEDSS', description: 'FS وEDSS والمشي وT25FW وSDMT وPHQ-9.' },
  { id: 'symptoms', number: '05', title: 'تقييم الأعراض والوظائف', description: 'درجة كل عرض من 0 إلى 3.' },
  { id: 'decision', number: '06', title: 'حالة المرض والقرار العلاجي', description: 'يُسجَّل القرار فقط، دون تغيير سجل العلاج.' },
  { id: 'orders', number: '07', title: 'الفحوص والإحالات المطلوبة', description: 'اختيار متعدد، وتفاصيل اختيارية لكل طلب.' },
  { id: 'notes', number: '08', title: 'الملاحظات وموعد المتابعة', description: 'الملاحظات السريرية، وموعد متابعة قادم اختياري.' },
]


/** حالة فتح الأقسام والتنقل إلى الأخطاء: في الصفحة، لأن أخطاء الخادم تُكشف من معالج الحفظ */
export function useVisitSections(form: UseFormReturn<VisitFormValues>) {
  const formRef = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(SECTION_IDS.map((id) => [id, true])) as Record<SectionId, boolean>)

  function reveal(paths: string[]) {
    flushSync(() =>
      setOpen((current) => {
        const next = { ...current }
        for (const path of paths) next[sectionOf(path)] = true
        return next
      }),
    )
    focusFirstInvalid(formRef.current)
  }

  function goTo(id: string) {
    const section = VISIT_SECTIONS.find((item) => anchor(item.id) === id)
    if (section) flushSync(() => setOpen((current) => ({ ...current, [section.id]: true })))
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true })
  }

  function focusField(path: string) {
    const section = sectionOf(path)
    flushSync(() => setOpen((current) => ({ ...current, [section]: true })))
    const root = document.getElementById(anchor(section))
    try {
      form.setFocus(path as keyof VisitFormValues)
    } catch {
      // الحقول المركّبة لا مرجع واحداً لها
    }
    let target = document.activeElement instanceof HTMLElement && root?.contains(document.activeElement) ? document.activeElement : null
    if (!target) {
      target =
        root?.querySelector<HTMLElement>('input[aria-invalid="true"]:not([type="radio"]), select[aria-invalid="true"], textarea[aria-invalid="true"], [aria-invalid="true"] input') ?? null
      target?.focus({ preventScroll: true })
    }
    target?.scrollIntoView({ block: 'center' })
  }

  // المرجع منفصل عن الدوال والحالة: الإطار يمرره إلى <form> ولا يقرأ قيمته أثناء العرض
  return { formRef, sections: { open, setOpen, reveal, goTo, focusField } }
}

export type VisitSectionsState = ReturnType<typeof useVisitSections>['sections']

