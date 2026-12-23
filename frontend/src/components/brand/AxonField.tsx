import { useEffect, useRef, type CSSProperties } from 'react'

/** محاور عصبية مغمّدة بالميالين تعبر الخلفية، وتسري فيها إشارات ذهبية */
const AXONS = [
  {
    d: 'M-80 660 C 180 540, 360 780, 640 660 S 1060 480, 1260 570 S 1480 720, 1560 640',
    sheath: 13,
    opacity: 0.34,
    dur: '7s',
    delay: '0.6s',
  },
  {
    d: 'M-60 210 C 220 300, 420 110, 720 190 S 1140 340, 1520 170',
    sheath: 9,
    opacity: 0.22,
    dur: '9s',
    delay: '3s',
  },
  {
    d: 'M180 980 C 320 830, 540 880, 780 810 S 1200 720, 1540 860',
    sheath: 7,
    opacity: 0.16,
    dur: '11s',
    delay: '5.5s',
  },
]

/* نقاط عائمة بتوزيع ثابت (بدون عشوائية عند كل تحميل) */
const PARTICLES = Array.from({ length: 26 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1
  return {
    left: `${r(1) * 100}%`,
    top: `${r(2) * 100}%`,
    size: 2 + r(3) * 3,
    gold: r(4) > 0.7,
    style: {
      '--dx': `${(r(5) - 0.5) * 60}px`,
      '--dy': `${(r(6) - 0.5) * 60}px`,
      '--dur': `${6 + r(7) * 8}s`,
      '--delay': `${-r(8) * 8}s`,
    } as CSSProperties,
  }
})

export function AxonField() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg
        className="absolute inset-0 size-full"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        {AXONS.map((a, i) => (
          <g key={i} strokeLinecap="round" opacity={a.opacity * 2.4}>
            <path d={a.d} stroke="#36bcc0" strokeWidth={1.4} opacity={0.5} />
            <path
              d={a.d}
              stroke="#0e8c93"
              strokeWidth={a.sheath}
              strokeDasharray={`${a.sheath * 4.4} ${a.sheath * 2.4}`}
              opacity={0.55}
            />
            <path
              d={a.d}
              pathLength={1000}
              stroke="#f0bf55"
              strokeWidth={a.sheath + 10}
              opacity={0.18}
              className="axon-pulse"
              style={{ '--dur': a.dur, '--delay': a.delay } as CSSProperties}
            />
            <path
              d={a.d}
              pathLength={1000}
              stroke="#fff1c9"
              strokeWidth={2.5}
              className="axon-pulse"
              style={{ '--dur': a.dur, '--delay': a.delay } as CSSProperties}
            />
          </g>
        ))}
      </svg>

      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className={`particle absolute rounded-full ${p.gold ? 'bg-gold-300/70' : 'bg-myelin-300/50'}`}
          style={{ left: p.left, top: p.top, width: p.size, height: p.size, ...p.style }}
        />
      ))}
    </div>
  )
}

/** إضاءة ناعمة تتبع المؤشر */
export function Spotlight() {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        ref.current?.style.setProperty('--x', `${e.clientX}px`)
        ref.current?.style.setProperty('--y', `${e.clientY}px`)
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
    }
  }, [])

  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed inset-0 [--x:50vw] [--y:35vh]"
      style={{
        background:
          'radial-gradient(520px circle at var(--x) var(--y), rgb(54 188 192 / 0.10), transparent 65%)',
      }}
    />
  )
}
