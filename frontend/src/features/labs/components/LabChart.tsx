import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDay } from '../../appointments/dates'
import { axisFor, numberText, type ChartPoint, type LabTestDef } from '../labValues'

const HEIGHT = 240
const MARGIN = { top: 14, right: 18, bottom: 30, left: 48 }
const DAY = 86_400_000

const time = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

function tickLabel(ms: number, span: number) {
  const date = new Date(ms)
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return span < 45 * DAY ? `${String(date.getUTCDate()).padStart(2, '0')}/${month}/${date.getUTCFullYear()}` : `${month}/${date.getUTCFullYear()}`
}

/**
 * مخطط تحليل رقمي واحد عبر الزمن (على نمط EdssChart): تواريخ التحاليل الفعلية أفقياً، ومحور عمودي واحد بوحدة التحليل
 * من القيم نفسها (لا مدى مرجعي ولا خط حدّ ولا توقع). خط بين القيم المسجّلة فقط: الغائب و«لم يُجرَ» ليسا صفراً.
 * المؤشر أو اللمس أو التركيز يُظهر التاريخ والقيمة والسابقة، وEnter يفتح تفاصيل التحليل. لون واحد محايد، لا ألوان طبية.
 */
export function LabChart({ points, test, patientId, contextLabel }: { points: ChartPoint[]; test: LabTestDef; patientId: number; contextLabel: (code: string) => string }) {
  const navigate = useNavigate()
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [active, setActive] = useState<number | null>(null)
  const [cursor, setCursor] = useState(0)
  // آخر نقطة اختيرت (بالنقر أو اللمس أو التركيز): زر فتح تحليلها يبقى بعد خروج المؤشر
  const [picked, setPicked] = useState<number | null>(null)
  const targets = useRef<(SVGCircleElement | null)[]>([])

  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    const measure = () => setWidth(Math.max(260, Math.round(element.getBoundingClientRect().width)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const axis = useMemo(() => axisFor(points.map((point) => point.value)), [points])
  const plotWidth = width - MARGIN.left - MARGIN.right
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const first = points.length ? time(points[0].date) : 0
  const last = points.length ? time(points[points.length - 1].date) : 0
  const span = last - first
  const padding = span === 0 ? 30 * DAY : span * 0.04
  const start = first - padding
  const end = last + padding
  const x = (ms: number) => MARGIN.left + ((ms - start) / (end - start)) * plotWidth
  const y = (value: number) => MARGIN.top + (1 - (value - axis.min) / (axis.max - axis.min || 1)) * plotHeight
  const coords = points.map((point) => ({ point, cx: x(time(point.date)), cy: y(point.value) }))
  const tickCount = Math.max(2, Math.min(5, Math.floor(plotWidth / 120)))
  const ticks = span === 0 ? [first] : Array.from({ length: tickCount }, (_, index) => first + (span * index) / (tickCount - 1))
  const path = coords.map(({ cx, cy }, index) => `${index === 0 ? 'M' : 'L'}${cx.toFixed(1)},${cy.toFixed(1)}`).join(' ')
  const unit = test.unit ?? ''
  const together = (a: number, b: number) => Math.abs(coords[a].cx - coords[b].cx) < 1 && Math.abs(coords[a].cy - coords[b].cy) < 1

  function pick(event: PointerEvent<SVGSVGElement>, cycle: boolean) {
    const box = event.currentTarget.getBoundingClientRect()
    if (coords.length === 0 || box.width === 0) return
    const px = ((event.clientX - box.left) * width) / box.width
    const py = ((event.clientY - box.top) * HEIGHT) / box.height
    let best = 0
    let bestDistance = Infinity
    coords.forEach(({ cx, cy }, index) => {
      const distance = Math.hypot(cx - px, cy - py)
      if (distance < bestDistance - 0.5) {
        best = index
        bestDistance = distance
      }
    })
    if (cycle && active !== null && together(active, best)) {
      const group = coords.map((_, index) => index).filter((index) => together(index, best))
      best = group[(group.indexOf(active) + 1) % group.length]
    }
    setActive(best)
    setCursor(best)
    if (cycle) setPicked(best)
  }

  function onKey(event: KeyboardEvent<SVGCircleElement>, index: number) {
    if (event.key === 'Enter') {
      event.preventDefault()
      void navigate(`/patients/${patientId}/labs/${coords[index].point.panelId}`)
      return
    }
    if (event.key === 'Escape') {
      setActive(null)
      return
    }
    const moves: Record<string, number> = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: coords.length - 1 }
    const next = moves[event.key]
    if (next === undefined) return
    event.preventDefault()
    const target = Math.min(coords.length - 1, Math.max(0, next))
    setCursor(target)
    setActive(target)
    setPicked(target)
    targets.current[target]?.focus()
  }

  const shown = active === null ? null : (coords[active] ?? null)
  const chosen = picked === null ? null : (points[picked] ?? null)
  const previous = active === null || active === 0 ? null : points[active - 1]
  const description = `${test.name_ar} (${test.code}) بوحدة ${unit}: ${points.length} قيمة، من ${points[0] ? formatDay(points[0].date, { weekday: false }) : ''} إلى ${points.at(-1) ? formatDay(points.at(-1)?.date ?? '', { weekday: false }) : ''}. تنقّل بين القيم بالأسهم، وEnter يفتح التحليل. القيم كاملة في الجدول.`
  const sameDayText = (point: ChartPoint) => (point.sameDay ? `، التحليل ${point.sameDay.index} من ${point.sameDay.of} في هذا اليوم` : '')

  return (
    <figure className="m-0 min-w-0">
      <div ref={frame} dir="ltr" className="relative w-full min-w-0" onPointerLeave={(event) => event.pointerType === 'mouse' && setActive(null)}>
        <svg
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="group"
          aria-label={description}
          className="block touch-pan-y select-none"
          onPointerMove={(event) => event.pointerType === 'mouse' && pick(event, false)}
          onPointerDown={(event) => pick(event, true)}
        >
          {axis.ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} className="stroke-navy-800/[0.08]" strokeWidth={1} />
              <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-navy-800/55 text-[11px] tabular-nums">
                {numberText(tick)}
              </text>
            </g>
          ))}
          <text x={4} y={10} className="fill-navy-800/55 text-[10px]">
            {unit}
          </text>
          {ticks.map((tick) => (
            <text key={tick} x={x(tick)} y={HEIGHT - 8} textAnchor="middle" className="fill-navy-800/55 text-[11px] tabular-nums">
              {tickLabel(tick, span)}
            </text>
          ))}
          {shown && <line x1={shown.cx} x2={shown.cx} y1={MARGIN.top} y2={MARGIN.top + plotHeight} className="stroke-navy-800/25" strokeWidth={1} strokeDasharray="3 3" />}
          {coords.length > 1 && <path d={path} fill="none" className="stroke-navy-600" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {coords.map(({ cx, cy, point }, index) => {
            const group = coords.filter((_, other) => together(other, index)).length
            const leader = coords.findIndex((_, other) => together(other, index)) === index
            return (
              <g key={point.panelId}>
                <circle cx={cx} cy={cy} r={index === active ? 6 : 4.5} className="fill-navy-600 stroke-white" strokeWidth={2} />
                {group > 1 && leader && (
                  <text x={cx + 8} y={cy - 8} className="fill-navy-800/70 text-[10px] font-semibold tabular-nums">
                    ×{group}
                  </text>
                )}
              </g>
            )
          })}
          {coords.map(({ point, cx, cy }, index) => (
            <circle
              key={point.panelId}
              ref={(element) => {
                targets.current[index] = element
              }}
              cx={cx}
              cy={cy}
              r={9}
              fill="transparent"
              tabIndex={index === Math.min(cursor, coords.length - 1) ? 0 : -1}
              role="img"
              aria-label={`${formatDay(point.date, { weekday: false })}: ${test.code} ${numberText(point.value)} ${unit}، ${contextLabel(point.context)}${sameDayText(point)}. القيمة ${index + 1} من ${coords.length}.`}
              className="pointer-events-none outline-none focus-visible:stroke-myelin-500"
              strokeWidth={2}
              onFocus={() => {
                setCursor(index)
                setActive(index)
                setPicked(index)
              }}
              onBlur={(event) => {
                if (!targets.current.includes(event.relatedTarget as SVGCircleElement)) setActive(null)
              }}
              onKeyDown={(event) => onKey(event, index)}
            />
          ))}
        </svg>
        {shown && (
          <div
            role="status"
            dir="rtl"
            className="pointer-events-none absolute z-10 w-max max-w-[16rem] rounded-xl bg-navy-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg"
            style={{ top: Math.max(0, shown.cy - 76), left: Math.min(Math.max(0, shown.cx - 90), Math.max(0, width - 210)) }}
          >
            <p className="font-semibold">{formatDay(shown.point.date, { weekday: false })}</p>
            <p>
              {test.code}{' '}
              <bdi dir="ltr" className="font-semibold tabular-nums">
                {numberText(shown.point.value)} {unit}
              </bdi>
              {previous && (
                <span className="text-white/70">
                  {' '}
                  · السابقة{' '}
                  <bdi dir="ltr" className="tabular-nums">
                    {numberText(previous.value)}
                  </bdi>
                </span>
              )}
            </p>
            <p className="text-white/70">
              {contextLabel(shown.point.context)}
              {shown.point.sameDay ? ` · التحليل ${shown.point.sameDay.index} من ${shown.point.sameDay.of} في هذا اليوم` : ''}
            </p>
          </div>
        )}
      </div>
      {chosen && (
        <p className="mt-2 text-sm">
          <button
            type="button"
            className="inline-flex min-h-11 items-center font-medium text-myelin-600 underline-offset-2 hover:underline"
            onClick={() => void navigate(`/patients/${patientId}/labs/${chosen.panelId}`)}
          >
            فتح تحليل {formatDay(chosen.date, { weekday: false })}
            {chosen.sameDay ? ` (${chosen.sameDay.index} من ${chosen.sameDay.of})` : ''}
          </button>
        </p>
      )}
      <figcaption className="sr-only">{description}</figcaption>
    </figure>
  )
}
