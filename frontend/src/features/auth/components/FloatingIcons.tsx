import { motion, useReducedMotion, useTransform } from 'framer-motion'
import {
  Activity,
  Brain,
  BrainCircuit,
  ClipboardList,
  ClipboardPlus,
  Dna,
  Eye,
  FlaskConical,
  Footprints,
  HeartPulse,
  Hospital,
  Microscope,
  Pill,
  Scan,
  ShieldPlus,
  Stethoscope,
  Syringe,
  TestTube,
  type LucideIcon,
} from 'lucide-react'
import type { ComponentType } from 'react'
import type { MousePosition } from './AnimatedBackground'
import { NerveSignalIcon, NeuronIcon } from './NeuroIcons'
import styles from '../login.module.css'

type IconComponent = LucideIcon | ComponentType<{ size?: number; strokeWidth?: number }>

// المواضع والأحجام والشفافية والإيقاع كما في المرجع وبنفس الترتيب؛ الأيقونات عصبية/طبية للعيادة.
const icons: { Icon: IconComponent; size: number; x: number; y: number; op: number; c: number; dur: number; del: number; ry: number; rx: number }[] = [
  { Icon: Stethoscope, size: 40, x: 7, y: 10, op: 0.2, c: 0, dur: 13, del: 0, ry: 28, rx: 22 },
  { Icon: ClipboardList, size: 26, x: 86, y: 16, op: 0.15, c: 1, dur: 16, del: 2.5, ry: -24, rx: 30 },
  { Icon: HeartPulse, size: 46, x: 91, y: 54, op: 0.13, c: 2, dur: 20, del: 5, ry: 32, rx: -28 },
  { Icon: FlaskConical, size: 28, x: 11, y: 74, op: 0.16, c: 0, dur: 15, del: 1.5, ry: -30, rx: 26 },
  { Icon: Microscope, size: 34, x: 74, y: 84, op: 0.14, c: 1, dur: 17, del: 7, ry: 22, rx: -32 },
  { Icon: Syringe, size: 24, x: 4, y: 42, op: 0.17, c: 0, dur: 12, del: 3.5, ry: 26, rx: 20 },
  { Icon: Pill, size: 30, x: 33, y: 6, op: 0.14, c: 2, dur: 14, del: 6, ry: -22, rx: -28 },
  { Icon: Brain, size: 38, x: 64, y: 4, op: 0.12, c: 1, dur: 22, del: 2, ry: 20, rx: 25 },
  { Icon: Scan, size: 32, x: 93, y: 28, op: 0.15, c: 0, dur: 18, del: 8, ry: -28, rx: 22 },
  { Icon: ShieldPlus, size: 36, x: 2, y: 22, op: 0.13, c: 2, dur: 16, del: 4, ry: 24, rx: -20 },
  { Icon: NeuronIcon, size: 28, x: 50, y: 93, op: 0.16, c: 0, dur: 13, del: 9, ry: -26, rx: 24 },
  { Icon: Hospital, size: 42, x: 19, y: 90, op: 0.11, c: 1, dur: 24, del: 1, ry: 22, rx: -24 },
  { Icon: Dna, size: 30, x: 80, y: 40, op: 0.14, c: 2, dur: 15, del: 10, ry: 28, rx: 18 },
  { Icon: ClipboardPlus, size: 26, x: 47, y: 3, op: 0.17, c: 0, dur: 12, del: 3, ry: -24, rx: -26 },
  { Icon: BrainCircuit, size: 36, x: 21, y: 52, op: 0.12, c: 1, dur: 21, del: 6.5, ry: 18, rx: 28 },
  { Icon: Activity, size: 30, x: 58, y: 80, op: 0.14, c: 2, dur: 17, del: 2.5, ry: -30, rx: -18 },
  { Icon: NerveSignalIcon, size: 22, x: 39, y: 97, op: 0.19, c: 0, dur: 14, del: 5.5, ry: 24, rx: 20 },
  { Icon: Eye, size: 20, x: 97, y: 68, op: 0.18, c: 2, dur: 11, del: 0.5, ry: -20, rx: 22 },
  { Icon: Footprints, size: 34, x: 14, y: 32, op: 0.11, c: 1, dur: 23, del: 7.5, ry: 26, rx: -22 },
  { Icon: TestTube, size: 28, x: 70, y: 60, op: 0.13, c: 2, dur: 16, del: 4.5, ry: -24, rx: 20 },
]

const COLORS = ['var(--ms-primary)', 'var(--ms-action)', 'var(--ms-accent)']

type Item = (typeof icons)[number]

function FloatingIcon({ item, index, mouseX, mouseY }: MousePosition & { item: Item; index: number }) {
  const reduced = useReducedMotion()
  const x = useTransform(mouseX, (value) => value * (0.015 + (index % 4) * 0.006))
  const y = useTransform(mouseY, (value) => value * (0.015 + (index % 3) * 0.007))
  const { Icon } = item
  return (
    <motion.div className={styles.floatingIcon} style={{ x, y, left: `${item.x}%`, top: `${item.y}%` }}>
      <motion.div
        initial={reduced ? false : { opacity: 0, scale: 0, rotate: -20 }}
        animate={{
          opacity: item.op,
          scale: 1,
          rotate: 0,
          y: reduced ? 0 : [0, item.ry, item.ry * 0.3, -item.ry * 0.5, 0],
          x: reduced ? 0 : [0, item.rx * 0.4, item.rx, item.rx * 0.2, 0],
        }}
        transition={{
          opacity: { duration: reduced ? 0 : 1.2, delay: reduced ? 0 : item.del * 0.4 },
          scale: { duration: 0.9, delay: item.del * 0.4, ease: [0.16, 1, 0.3, 1] },
          rotate: { duration: 0.9, delay: item.del * 0.4 },
          y: { duration: item.dur, repeat: Infinity, ease: 'easeInOut', delay: item.del },
          x: { duration: item.dur * 1.4, repeat: Infinity, ease: 'easeInOut', delay: item.del + 0.5 },
        }}
        style={{ color: COLORS[item.c], display: 'flex' }}
      >
        <Icon size={item.size} strokeWidth={2.25} />
      </motion.div>
    </motion.div>
  )
}

export default function FloatingIcons(props: MousePosition) {
  return icons.map((item, index) => <FloatingIcon key={index} item={item} index={index} {...props} />)
}
