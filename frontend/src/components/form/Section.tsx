import { useId, type ReactNode } from 'react'
import { ChevronDown, CircleAlert } from 'lucide-react'

type SectionProps = {
  title: string
  description?: string
  open: boolean
  onToggle: () => void
  /** عدد الأخطاء داخل القسم: يظهر على العنوان حتى لو كان القسم مطوياً */
  errorCount?: number
  /** ملخص قصير لما أُدخل، مثل «3 حقول» */
  summary?: string
  children: ReactNode
}

/**
 * قسم قابل للطي. المحتوى يبقى في الصفحة (hidden) عند الطي،
 * فلا تضيع القيم ولا يُلغى تسجيل الحقول.
 */
export function Section({ title, description, open, onToggle, errorCount = 0, summary, children }: SectionProps) {
  const id = useId()
  return (
    <section className={`rounded-2xl bg-white ring-1 transition-shadow ${errorCount ? 'ring-crimson-500/40' : 'ring-navy-800/[0.07]'}`}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={onToggle}
          className="flex w-full items-center gap-3 rounded-2xl px-5 py-4 text-start focus-visible:outline-3 focus-visible:outline-myelin-500/40"
        >
          <span className="min-w-0 flex-1">
            <span className="block font-display text-base font-semibold text-navy-800">{title}</span>
            {description && <span className="mt-0.5 block text-xs leading-relaxed text-navy-800/55">{description}</span>}
          </span>
          {errorCount > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-crimson-500/10 px-2.5 py-1 text-xs font-semibold text-crimson-600">
              <CircleAlert className="size-3.5" aria-hidden="true" />
              {errorCount === 1 ? 'خطأ واحد' : `${errorCount} أخطاء`}
            </span>
          ) : (
            summary && <span className="shrink-0 rounded-full bg-myelin-500/10 px-2.5 py-1 text-xs font-medium text-myelin-600">{summary}</span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`size-5 shrink-0 text-navy-800/50 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </h2>
      <div id={`${id}-panel`} role="region" aria-label={title} hidden={!open} className="border-t border-navy-800/[0.06] px-5 pt-5 pb-6">
        {children}
      </div>
    </section>
  )
}
