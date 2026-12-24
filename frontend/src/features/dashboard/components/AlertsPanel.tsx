import { ChevronLeft, CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { formatCount } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import { ALERT_LEVELS, type AlertLevel } from '../api'
import { useAlertsSummary } from '../hooks'

// مستويات السلامة: لون + أيقونة + نص دائماً
const LEVEL_STYLE: Record<AlertLevel, { icon: LucideIcon; chip: string; iconBg: string }> = {
  critical: { icon: OctagonAlert, chip: 'bg-crimson-500/10 text-crimson-600', iconBg: 'bg-crimson-500/10 text-crimson-600' },
  warning: { icon: TriangleAlert, chip: 'bg-gold-400/20 text-[#7a5310]', iconBg: 'bg-gold-400/20 text-[#8a5d0f]' },
  info: { icon: Info, chip: 'bg-navy-600/10 text-navy-700', iconBg: 'bg-navy-600/10 text-navy-700' },
}

export function AlertsPanel() {
  const { data, isPending, isError, error, refetch } = useAlertsSummary()
  const label = useLookupLabel()

  return (
    <Card aria-labelledby="alerts-heading" className="flex flex-col">
      <div className="px-5 pt-5 pb-4">
        <h2 id="alerts-heading" className="font-display text-base font-semibold">
          تنبيهات السلامة والمتابعة
        </h2>
        <p className="mt-0.5 text-xs text-navy-800/60">مجمّعة حسب القاعدة، الأشد أولاً</p>
      </div>

      {isPending ? (
        <div role="status" aria-label="جارٍ تحميل التنبيهات" className="space-y-3 px-5 pb-5">
          <Skeleton className="h-7 w-2/3" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : isError ? (
        <InlineError message={error.message} onRetry={() => void refetch()} />
      ) : data.open === 0 ? (
        <div className="flex flex-col items-center gap-2 px-5 pt-4 pb-10 text-center">
          <CircleCheck className="size-7 text-myelin-500" aria-hidden="true" />
          <p className="text-sm text-navy-800/70">لا تنبيهات مفتوحة حالياً.</p>
        </div>
      ) : (
        <>
          <ul aria-label="عدد التنبيهات حسب المستوى" className="flex flex-wrap gap-2 px-5 pb-4">
            {ALERT_LEVELS.filter((level) => data.levels[level] > 0).map((level) => {
              const { icon: Icon, chip } = LEVEL_STYLE[level]
              return (
                <li key={level} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${chip}`}>
                  <Icon className="size-3.5" aria-hidden="true" />
                  {label('alert_level', level)}
                  <span className="tabular-nums">{formatCount(data.levels[level])}</span>
                </li>
              )
            })}
          </ul>

          <ul className="flex-1 border-t border-navy-800/[0.06]">
            {[...data.rules]
              .sort((a, b) => ALERT_LEVELS.indexOf(a.level) - ALERT_LEVELS.indexOf(b.level) || b.count - a.count)
              .map(({ rule, level, count }) => {
                const { icon: Icon, iconBg } = LEVEL_STYLE[level]
                return (
                  <li key={`${rule}-${level}`} className="border-b border-navy-800/[0.06] last:border-b-0">
                    <Link
                      to={`/alerts?rule=${encodeURIComponent(rule)}`}
                      className="flex min-h-14 items-center gap-3 px-5 py-3 transition-colors hover:bg-mist-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-myelin-500"
                    >
                      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${iconBg}`}>
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{label('alert_rule', rule)}</span>
                        <span className="block text-xs text-navy-800/55">{label('alert_level', level)}</span>
                      </span>
                      <span className="font-display text-lg font-semibold tabular-nums">{formatCount(count)}</span>
                      <ChevronLeft className="size-4 text-navy-800/35" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
          </ul>
        </>
      )}
    </Card>
  )
}
