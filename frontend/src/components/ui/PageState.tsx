import type { HTMLAttributes, ReactNode } from 'react'
import { RotateCw } from 'lucide-react'

/** تحميل صفحة داخل الهيكل: القائمة تبقى ظاهرة ويُحمَّل المحتوى فقط. */
export function PageLoader() {
  return (
    <div role="status" className="grid min-h-64 place-items-center text-sm text-navy-800/60">
      جارٍ التحميل…
    </div>
  )
}

/** كتلة رمادية نابضة بمكان المحتوى أثناء التحميل */
export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded-lg bg-navy-800/[0.07] ${className}`} />
}

export function RetryButton({ onRetry, children = 'إعادة المحاولة' }: { onRetry: () => void; children?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onRetry}
      className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3.5 text-sm font-medium text-navy-800 transition hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
    >
      <RotateCw className="size-4" aria-hidden="true" />
      {children}
    </button>
  )
}

/** خطأ داخل بطاقة: رسالة عربية آمنة من ApiError وزر إعادة المحاولة */
export function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <p role="alert" className="max-w-xs text-sm leading-relaxed text-navy-800/75">
        {message}
      </p>
      <RetryButton onRetry={onRetry} />
    </div>
  )
}

export function Card({ children, className = '', ...rest }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={`rounded-2xl bg-white shadow-[0_1px_2px_rgb(11_42_74/0.06)] ring-1 ring-navy-800/[0.06] ${className}`}>
      {children}
    </section>
  )
}
