import { useId, type CSSProperties } from 'react'
import {
  MARK_CENTER,
  MARK_NODE_POINTS,
  MARK_RADIUS,
  MARK_SEGMENTS,
  MARK_SPIKE,
} from './markGeometry'

type ClinicMarkProps = {
  /** dark: للخلفيات الكحلية — light: للخلفيات الفاتحة */
  tone?: 'dark' | 'light'
  animated?: boolean
  className?: string
  style?: CSSProperties
  title?: string
}

const SEGMENT_STOPS = {
  dark: ['#7fdedf', '#0e8c93'],
  light: ['#0e8c93', '#0b2a4a'],
} as const

const idx = (i: number) => ({ '--i': i }) as CSSProperties

export function ClinicMark({
  tone = 'dark',
  animated = true,
  className = '',
  style,
  title = 'شعار عيادة التصلب المتعدد',
}: ClinicMarkProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const ringId = `ring-${uid}`
  const glowId = `glow-${uid}`
  const [from, to] = SEGMENT_STOPS[tone]
  const signalY = MARK_CENTER - MARK_RADIUS

  return (
    <svg
      viewBox="0 0 120 120"
      role="img"
      aria-label={title}
      style={style}
      className={`clinic-mark ${animated ? 'is-animated' : ''} ${className}`}
    >
      <defs>
        <linearGradient id={ringId} x1="14" y1="14" x2="106" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
        <radialGradient id={glowId}>
          <stop offset="0" stopColor="#f7d58a" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#f0bf55" stopOpacity="0.35" />
          <stop offset="1" stopColor="#f0bf55" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* غمد الميالين */}
      <g fill="none" stroke={`url(#${ringId})`} strokeWidth={9} strokeLinecap="round">
        {MARK_SEGMENTS.map((d, i) => (
          <path key={i} d={d} pathLength={1} className="mark-seg" style={idx(i)} />
        ))}
      </g>

      {/* عقد رانفييه */}
      <g fill="#e0a33a">
        {MARK_NODE_POINTS.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={1.9} className="mark-node" style={idx(i)} opacity={0.75} />
        ))}
      </g>

      {/* جهد الفعل */}
      <path
        d={MARK_SPIKE}
        pathLength={1}
        fill="none"
        stroke="#d62839"
        strokeWidth={6}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mark-spike"
      />

      {animated && (
        <>
          {/* لحظة إطلاق الإشارة عند اكتمال كل دورة */}
          <path
            d={MARK_SPIKE}
            pathLength={1}
            fill="none"
            stroke="#f7d58a"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="mark-fire"
          />

          <g fill="none" stroke="#f0bf55" strokeWidth={1}>
            {MARK_NODE_POINTS.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={4} className="mark-ping" style={idx(i)} />
            ))}
          </g>
        </>
      )}

      {/* الإشارة العصبية */}
      <g className={animated ? 'mark-signal' : undefined}>
        <circle cx={MARK_CENTER} cy={signalY} r={11} fill={`url(#${glowId})`} />
        <circle cx={MARK_CENTER} cy={signalY} r={3.6} fill="#fff4d6" />
      </g>
    </svg>
  )
}
