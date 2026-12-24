import { motion, useTransform, type MotionValue } from 'framer-motion'
import type { CSSProperties } from 'react'
import styles from '../login.module.css'

export type MousePosition = { mouseX: MotionValue<number>; mouseY: MotionValue<number> }

// نفس البقع الخمس في المرجع (الأحجام والمواضع والشفافية والإيقاع)، بألوان العيادة
const blobs = [
  { size: 750, x: '-18%', y: '-18%', color: 'var(--ms-primary)', opacity: 18, xm: 0.012, ym: 0.008, delay: 0, duration: 24 },
  { size: 650, x: '72%', y: '62%', color: 'var(--ms-accent)', opacity: 14, xm: -0.018, ym: 0.013, delay: -10, duration: 30 },
  { size: 480, x: '38%', y: '32%', color: 'var(--ms-primary)', opacity: 10, xm: 0.009, ym: -0.016, delay: -16, duration: 20 },
  { size: 380, x: '62%', y: '2%', color: 'var(--ms-accent)', opacity: 9, xm: -0.008, ym: 0.01, delay: -6, duration: 26 },
  { size: 300, x: '5%', y: '60%', color: 'var(--ms-primary)', opacity: 12, xm: 0.015, ym: -0.01, delay: -3, duration: 22 },
]

type Blob = (typeof blobs)[number]

function BlobLayer({ blob, mouseX, mouseY }: MousePosition & { blob: Blob }) {
  const x = useTransform(mouseX, (value) => value * blob.xm)
  const y = useTransform(mouseY, (value) => value * blob.ym)
  return (
    <motion.div className={styles.blobPosition} style={{ x, y, left: blob.x, top: blob.y }}>
      <div
        className={styles.blob}
        style={
          {
            width: blob.size,
            height: blob.size,
            background: `radial-gradient(circle, color-mix(in srgb, ${blob.color} ${blob.opacity}%, transparent) 0%, transparent 68%)`,
            '--duration': `${blob.duration}s`,
            '--delay': `${blob.delay}s`,
          } as CSSProperties
        }
      />
    </motion.div>
  )
}

export default function AnimatedBackground(props: MousePosition) {
  return (
    <>
      <div className={styles.mesh} />
      {blobs.map((blob, index) => (
        <BlobLayer key={index} blob={blob} {...props} />
      ))}
      <div className={styles.dots} />
      <div className={styles.corner} />
      <div className={`${styles.corner} ${styles.cornerEnd}`} />
      <div className={styles.vignette} />
    </>
  )
}
