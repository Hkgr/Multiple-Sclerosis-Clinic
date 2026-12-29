import { useEffect, useState } from 'react'
import { CircleAlert } from 'lucide-react'

export type NavSection = {
  id: string
  number: string
  title: string
  errors?: number
  required?: boolean
  /** قسم غير متاح بعد، مثل التقييم الأساسي قبل حفظ المريض */
  note?: string
}

type SectionNavProps = {
  sections: NavSection[]
  /** يفتح القسم إن كان مطوياً قبل الانتقال إليه */
  onGo: (id: string) => void
  /** موضع التثبيت على الشاشات الكبيرة، تحت شريط ثابت في الصفحة إن وُجد */
  stickyClass?: string
}

/**
 * قائمة الأقسام: عمود ثابت على الشاشات الكبيرة، وشريط أفقي قابل للتمرير على الجوال.
 * القسم الظاهر حالياً يحمل aria-current.
 */
export function SectionNav({ sections, onGo, stickyClass = 'lg:top-6' }: SectionNavProps) {
  const [current, setCurrent] = useState(sections[0]?.id)
  const ids = sections.map((section) => section.id).join(' ')

  useEffect(() => {
    const targets = ids.split(' ').map((id) => document.getElementById(id)).filter((element) => element !== null)
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) setCurrent(visible[0].target.id)
      },
      { rootMargin: '-15% 0px -60% 0px' },
    )
    for (const target of targets) observer.observe(target)
    return () => observer.disconnect()
  }, [ids])

  return (
    <nav aria-label="أقسام النموذج" className={`lg:sticky ${stickyClass}`}>
      <ol className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-0">
        {sections.map((section) => {
          const active = section.id === current
          return (
            <li key={section.id} className="shrink-0">
              <a
                href={`#${section.id}`}
                aria-current={active ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault()
                  setCurrent(section.id)
                  onGo(section.id)
                }}
                className={`flex min-h-10 items-center gap-2 rounded-xl px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-myelin-500 ${
                  active ? 'bg-white font-semibold text-navy-800 shadow-sm ring-1 ring-navy-800/[0.07]' : 'text-navy-800/70 hover:bg-white/70'
                }`}
              >
                <span aria-hidden="true" className="font-display text-xs font-semibold text-myelin-600 tabular-nums">
                  {section.number}
                </span>
                <span className="whitespace-nowrap lg:whitespace-normal">
                  {section.title}
                  {section.required && <span className="sr-only"> (فيه حقول مطلوبة)</span>}
                </span>
                {section.required && (
                  <span aria-hidden="true" className="text-crimson-500">
                    *
                  </span>
                )}
                {section.errors ? (
                  <span className="ms-auto inline-flex items-center gap-0.5 rounded-full bg-crimson-500/10 px-1.5 text-xs font-semibold text-crimson-600">
                    <CircleAlert className="size-3" aria-hidden="true" />
                    <span className="tabular-nums">{section.errors}</span>
                    <span className="sr-only">{section.errors === 1 ? 'خطأ' : 'أخطاء'}</span>
                  </span>
                ) : null}
                {section.note && <span className="ms-auto hidden text-[0.7rem] text-navy-800/45 lg:inline">{section.note}</span>}
              </a>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
