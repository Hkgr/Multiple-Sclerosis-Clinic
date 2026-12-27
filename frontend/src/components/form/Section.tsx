import type { ReactNode } from 'react'
import { ChevronDown, CircleAlert } from 'lucide-react'

type SectionProps = {
  /** مرساة القسم للتنقل بين الأقسام */
  id: string
  /** رقم القسم كما في قائمة الأقسام، مثل 01 */
  number: string
  title: string
  description?: string
  /** إلزامي: فيه حقول مطلوبة. اختياري: كل حقوله اختيارية */
  kind?: 'required' | 'optional'
  open: boolean
  onToggle?: () => void
  /** عدد الأخطاء داخل القسم: يظهر على العنوان حتى لو كان القسم مطوياً */
  errorCount?: number
  children: ReactNode
}

/**
 * قسم مرقّم قابل للطي. المحتوى يبقى في الصفحة (hidden) عند الطي،
 * فلا تضيع القيم ولا يُلغى تسجيل الحقول. بلا onToggle يبقى مفتوحاً دائماً.
 */
export function Section({ id, number, title, description, kind = 'optional', open, onToggle, errorCount = 0, children }: SectionProps) {
  const heading = (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span aria-hidden="true" className="mt-0.5 font-display text-sm font-semibold text-myelin-600 tabular-nums">
        {number}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-display text-base font-semibold text-navy-800">{title}</span>
          <span
            className={`rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium ${
              kind === 'required' ? 'bg-crimson-500/10 text-crimson-600' : 'bg-navy-800/[0.05] text-navy-800/60'
            }`}
          >
            {kind === 'required' ? 'إلزامي' : 'اختياري'}
          </span>
        </span>
        {description && <span className="mt-0.5 block text-xs leading-relaxed text-navy-800/55">{description}</span>}
      </span>
    </span>
  )
  const errors =
    errorCount > 0 ? (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-crimson-500/10 px-2.5 py-1 text-xs font-semibold text-crimson-600">
        <CircleAlert className="size-3.5" aria-hidden="true" />
        {errorCount === 1 ? 'خطأ واحد' : `${errorCount} أخطاء`}
      </span>
    ) : null

  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={`scroll-mt-24 rounded-2xl bg-white ring-1 ${errorCount ? 'ring-crimson-500/40' : 'ring-navy-800/[0.07]'}`}
    >
      <h2 id={`${id}-heading`} tabIndex={-1} className="rounded-2xl focus-visible:outline-3 focus-visible:outline-myelin-500/40">
        {onToggle ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-panel`}
            onClick={onToggle}
            className="flex w-full items-center gap-3 rounded-2xl px-5 py-3.5 text-start focus-visible:outline-3 focus-visible:outline-myelin-500/40"
          >
            {heading}
            {errors}
            <ChevronDown
              aria-hidden="true"
              className={`size-5 shrink-0 text-navy-800/50 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            />
          </button>
        ) : (
          <span className="flex w-full items-center gap-3 px-5 py-3.5">
            {heading}
            {errors}
          </span>
        )}
      </h2>
      <div id={`${id}-panel`} hidden={!open} className="border-t border-navy-800/[0.06] px-5 pt-4 pb-5">
        {children}
      </div>
    </section>
  )
}
