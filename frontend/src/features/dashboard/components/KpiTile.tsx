import type { ReactNode } from 'react'
import { RotateCw, type LucideIcon } from 'lucide-react'
import { Card, Skeleton } from '../../../components/ui/PageState'
import { formatCount } from '../../../lib/format'

type KpiTileProps = {
  label: string
  icon: LucideIcon
  value: number | undefined
  detail?: ReactNode
  isPending: boolean
  isError: boolean
  onRetry: () => void
  /** alert: لون التنبيه عند وجود ما يستدعي الانتباه (مع أيقونة ونص، لا باللون وحده) */
  tone?: 'default' | 'alert'
}

export function KpiTile({ label, icon: Icon, value, detail, isPending, isError, onRetry, tone = 'default' }: KpiTileProps) {
  const alert = tone === 'alert'
  return (
    <Card className="flex flex-col gap-3 p-4 sm:p-5" aria-label={label}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] leading-snug font-medium text-navy-800/70 sm:text-sm">{label}</h2>
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-xl ${alert ? 'bg-crimson-500/10 text-crimson-600' : 'bg-myelin-500/10 text-myelin-600'}`}
        >
          <Icon className="size-[18px]" strokeWidth={1.9} aria-hidden="true" />
        </span>
      </div>

      {isPending ? (
        <div className="space-y-2" role="status" aria-label="جارٍ التحميل">
          <Skeleton className="h-8 w-16" />
          <Skeleton className="h-3.5 w-28" />
        </div>
      ) : isError ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-navy-800/65">تعذّر التحميل</p>
          <button
            type="button"
            onClick={onRetry}
            aria-label={`إعادة تحميل ${label}`}
            className="grid size-9 place-items-center rounded-lg text-navy-800/70 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-myelin-500"
          >
            <RotateCw className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div>
          <p className={`font-display text-[1.7rem] leading-tight font-semibold tabular-nums sm:text-3xl ${alert ? 'text-crimson-600' : ''}`}>
            {formatCount(value ?? 0)}
          </p>
          {detail && <p className="mt-1 text-xs leading-relaxed text-navy-800/60">{detail}</p>}
        </div>
      )}
    </Card>
  )
}
