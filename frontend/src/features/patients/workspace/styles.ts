import { Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react'

/** مستوى التنبيه: لون وأيقونة ونص معاً دائماً، لا اللون وحده */
export const ALERT_STYLE: Record<'critical' | 'warning' | 'info', { icon: LucideIcon; tone: string; ring: string }> = {
  critical: { icon: OctagonAlert, tone: 'bg-crimson-500/[0.07] text-crimson-600', ring: 'ring-crimson-500/25' },
  warning: { icon: TriangleAlert, tone: 'bg-gold-400/15 text-[#6b480c]', ring: 'ring-gold-500/40' },
  info: { icon: Info, tone: 'bg-navy-600/[0.07] text-navy-700', ring: 'ring-navy-600/20' },
}

/** أزرار الإجراءات الصغيرة داخل اللوحات */
export const smallAction =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-navy-800/15 bg-white px-3 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-50'

export const primaryAction =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60'

export const quietAction =
  'inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

export const iconDanger =
  'grid size-9 place-items-center rounded-lg text-navy-800/55 hover:bg-crimson-500/10 hover:text-crimson-600 focus-visible:outline-2 focus-visible:outline-crimson-500'
