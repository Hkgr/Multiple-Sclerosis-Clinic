import type { ReactNode } from 'react'
import { InlineError, Skeleton } from '../../../components/ui/PageState'

/*
 * عرض القيم السريرية بحالاتها الخمس، دون خلط بينها:
 * - لم يُسجَّل (null): «لم يُسجَّل» بلون باهت، لا «لا» ولا صفر.
 * - نفي صريح («لا»، «سلبي»): تسمية القائمة كما هي.
 * - الصفر: «0»، قيمة مسجّلة.
 * - غير معروف: خيار «غير معروف» من القائمة، يُعرض نصاً.
 * - فشل التحميل: رسالة مع إعادة المحاولة، لا فراغ.
 */

export function NotRecorded({ children = 'لم يُسجَّل' }: { children?: ReactNode }) {
  return <span className="text-navy-800/45">{children}</span>
}

/** القيمة أو «لم يُسجَّل». الصفر والنص الفارغ ليسا سواء: الصفر يُعرض */
export function Shown({ value, empty, ltr = false }: { value: ReactNode; empty?: ReactNode; ltr?: boolean }) {
  if (value === null || value === undefined || value === '') return <NotRecorded>{empty}</NotRecorded>
  return ltr ? (
    <bdi dir="ltr" className="tabular-nums">
      {value}
    </bdi>
  ) : (
    <>{value}</>
  )
}

/** تحميل أو فشل قسم واحد، دون أن يؤثر على بقية الصفحة */
export function SectionState({ pending, error, onRetry, label, children, rows = 3 }: {
  pending: boolean
  error: Error | null
  onRetry: () => void
  label: string
  children: () => ReactNode
  rows?: number
}) {
  if (pending) {
    return (
      <div role="status" aria-label={`جارٍ تحميل ${label}`} className="space-y-2.5">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    )
  }
  if (error) return <InlineError message={`تعذّر تحميل ${label}. ${error.message}`} onRetry={onRetry} />
  return <>{children()}</>
}

export function Badge({ children, tone = 'bg-navy-800/[0.06] text-navy-800/75' }: { children: ReactNode; tone?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold ${tone}`}>{children}</span>
}
