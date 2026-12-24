import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function base({ size = 24, ...props }: IconProps): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...props,
  }
}

/** خلية عصبية: جسم الخلية والتغصّنات ومحور مغمّد بالميالين */
export function NeuronIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="7" cy="7.5" r="3" />
      <path d="M4.8 5.3 2.5 3M7 4.5V2M4.6 9.8 2.3 12M9.2 5.3 11 3.5" />
      <path d="M9.3 9.6 20.5 20.8" />
      <path d="M11.6 11.9l1.6 1.6M15 15.3l1.6 1.6" strokeWidth={4.2} />
      <path d="M20.5 20.8 22 19M20.5 20.8 18.6 22" />
    </svg>
  )
}

/** إشارة عصبية تقفز بين عقد رانفييه، كما في شعار العيادة */
export function NerveSignalIcon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M2 14h20" strokeWidth={1.3} />
      <path d="M4 14h3.5M10.25 14h3.5M16.5 14H20" strokeWidth={4.2} />
      <path d="M8.9 9.5 7.6 6l2.8 1.2L12 3.5" strokeWidth={1.6} />
    </svg>
  )
}
