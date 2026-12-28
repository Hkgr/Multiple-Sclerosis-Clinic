import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { countLabel, formatEdss, formatPartialDate } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import type { EdssPoint } from './api'
import { sortEdss } from './edss'
import { signedEdss } from './format'

const HEIGHT = 220
const MARGIN = { top: 14, right: 18, bottom: 30, left: 34 }
const Y_TICKS = [0, 2, 4, 6, 8, 10]
const DAY = 86_400_000
const VALUES = { one: 'قيمة واحدة', two: 'قيمتان', few: 'قيم', many: 'قيمة', hundred: 'قيمة' }

const time = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

/** تسمية المحور: شهر/سنة بأرقام لاتينية، أو اليوم كاملاً إن كانت القيم في شهر واحد */
function tickLabel(ms: number, span: number) {
  const date = new Date(ms)
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return span < 45 * DAY ? `${String(date.getUTCDate()).padStart(2, '0')}/${month}/${date.getUTCFullYear()}` : `${month}/${date.getUTCFullYear()}`
}

/**
 * مخطط EDSS عبر الزمن: تواريخ التقييم الفعلية على المحور الأفقي، والمحور العمودي ثابت من 0 إلى 10.
 * خط واحد بين القيم المسجّلة فقط: لا قيم مفترضة بينها، والتقييم بلا EDSS لا يظهر (ليس صفراً).
 * المحور الزمني من اليسار إلى اليمين كما في المخططات الطبية، والتسميات عربية.
 * التمرير أو التركيز على نقطة يُظهر تاريخها ومصدرها وقيمتها والقيمة السابقة.
 */
export function EdssChart({ points, title = 'تطوّر EDSS' }: { points: EdssPoint[]; title?: string }) {
  const label = useLookupLabel()
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [active, setActive] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    const measure = () => setWidth(Math.max(260, Math.round(element.getBoundingClientRect().width)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const sorted = useMemo(() => sortEdss(points), [points])
  const plotWidth = width - MARGIN.left - MARGIN.right
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom

  const first = sorted.length > 0 ? time(sorted[0].date) : 0
  const last = sorted.length > 0 ? time(sorted[sorted.length - 1].date) : 0
  const span = last - first
  // نقطة واحدة في الوسط، وإلا هامش صغير على الطرفين حتى لا تلتصق النقاط بالحواف
  const padding = span === 0 ? 30 * DAY : span * 0.04
  const start = first - padding
  const end = last + padding
  const x = (ms: number) => MARGIN.left + ((ms - start) / (end - start)) * plotWidth
  const y = (edss: number) => MARGIN.top + (1 - edss / 10) * plotHeight

  const coords = sorted.map((point) => ({ point, cx: x(time(point.date)), cy: y(point.edss) }))
  const tickCount = Math.max(2, Math.min(5, Math.floor(plotWidth / 120)))
  const ticks = span === 0 ? [first] : Array.from({ length: tickCount }, (_, index) => first + (span * index) / (tickCount - 1))
  const path = coords.map(({ cx, cy }, index) => `${index === 0 ? 'M' : 'L'}${cx.toFixed(1)},${cy.toFixed(1)}`).join(' ')

  function nearest(clientX: number) {
    const box = frame.current?.getBoundingClientRect()
    if (!box || coords.length === 0) return
    const px = clientX - box.left
    let best = 0
    for (let index = 1; index < coords.length; index++) {
      if (Math.abs(coords[index].cx - px) < Math.abs(coords[best].cx - px)) best = index
    }
    setActive(best)
  }

  const shown = active === null ? null : coords[active]
  const previous = active === null || active === 0 ? null : sorted[active - 1]
  const description = `${title}: ${countLabel(sorted.length, VALUES)}، من ${formatPartialDate(sorted[0]?.date) ?? ''} إلى ${formatPartialDate(sorted.at(-1)?.date) ?? ''}. القيم كاملة في الجدول.`

  return (
    <figure className="m-0 min-w-0">
      {/* المنحنى يأخذ عرض حاويته ولا يفرض عرضاً عليها: لا تمرير أفقي على الهاتف */}
      <div ref={frame} dir="ltr" className="relative w-full min-w-0" onPointerLeave={() => setActive(null)}>
        <svg
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="group"
          aria-label={description}
          className="block touch-pan-y select-none"
          onPointerMove={(event) => nearest(event.clientX)}
          onPointerDown={(event) => nearest(event.clientX)}
        >
          {Y_TICKS.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} className="stroke-navy-800/[0.08]" strokeWidth={1} />
              <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-navy-800/55 text-[11px] tabular-nums">
                {tick}
              </text>
            </g>
          ))}
          <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(0)} y2={y(0)} className="stroke-navy-800/25" strokeWidth={1} />
          {ticks.map((tick) => (
            <text key={tick} x={x(tick)} y={HEIGHT - 8} textAnchor="middle" className="fill-navy-800/55 text-[11px] tabular-nums">
              {tickLabel(tick, span)}
            </text>
          ))}

          {shown && <line x1={shown.cx} x2={shown.cx} y1={MARGIN.top} y2={y(0)} className="stroke-navy-800/25" strokeWidth={1} strokeDasharray="3 3" />}
          {coords.length > 1 && <path d={path} fill="none" className="stroke-myelin-600" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {coords.map(({ point, cx, cy }, index) => (
            <g key={point.assessment_id}>
              {/* حلقة بلون السطح تفصل النقطة عن الخط، والهدف الشفاف أكبر من النقطة للمس والتركيز */}
              <circle cx={cx} cy={cy} r={index === active ? 6 : 4.5} className="fill-myelin-600 stroke-white" strokeWidth={2} />
              <circle
                cx={cx}
                cy={cy}
                r={14}
                fill="transparent"
                tabIndex={0}
                role="img"
                aria-label={`${formatPartialDate(point.date)}: EDSS ${formatEdss(point.edss)}، ${label('assessment_context', point.context) ?? point.context}`}
                className="cursor-pointer outline-none focus-visible:stroke-myelin-500"
                strokeWidth={2}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
              />
            </g>
          ))}
        </svg>

        {shown && (
          <div
            role="status"
            dir="rtl"
            className="pointer-events-none absolute z-10 w-max max-w-[15rem] rounded-xl bg-navy-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg"
            style={{
              top: Math.max(0, shown.cy - 72),
              left: Math.min(Math.max(0, shown.cx - 90), Math.max(0, width - 200)),
            }}
          >
            <p className="font-semibold">{formatPartialDate(shown.point.date)}</p>
            <p>
              EDSS <bdi className="font-semibold tabular-nums">{formatEdss(shown.point.edss)}</bdi>
              {previous && (
                <span className="text-white/70">
                  {' '}
                  · السابق <bdi className="tabular-nums">{formatEdss(previous.edss)}</bdi> ({<bdi dir="ltr">{signedEdss(shown.point.edss - previous.edss)}</bdi>})
                </span>
              )}
            </p>
            <p className="text-white/70">المصدر: {label('assessment_context', shown.point.context) ?? shown.point.context}</p>
          </div>
        )}
      </div>
      <figcaption className="sr-only">{description}</figcaption>
    </figure>
  )
}
