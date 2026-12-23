/**
 * هندسة شعار العيادة «عقدة رانفييه»
 * - حلقة من 8 مقاطع = غمد الميالين حول المحور العصبي
 * - الفجوات بين المقاطع = عقد رانفييه، تقفز عبرها الإشارة الذهبية
 * - المنحنى الأحمر في الوسط = جهد الفعل العصبي (صدى لخط النبض في شعار المستشفى)
 */
export const MARK_CENTER = 60
export const MARK_RADIUS = 44
export const MARK_NODES = 8
const GAP_DEG = 22
const STEP = 360 / MARK_NODES

const round = (n: number) => Math.round(n * 100) / 100

/** زاوية 0 في الأعلى، باتجاه عقارب الساعة */
export function polar(deg: number, r = MARK_RADIUS): [number, number] {
  const a = (deg * Math.PI) / 180
  return [round(MARK_CENTER + r * Math.sin(a)), round(MARK_CENTER - r * Math.cos(a))]
}

function arc(fromDeg: number, toDeg: number) {
  const [x0, y0] = polar(fromDeg)
  const [x1, y1] = polar(toDeg)
  return `M${x0} ${y0}A${MARK_RADIUS} ${MARK_RADIUS} 0 0 1 ${x1} ${y1}`
}

export const MARK_SEGMENTS = Array.from({ length: MARK_NODES }, (_, k) =>
  arc(k * STEP + GAP_DEG / 2, (k + 1) * STEP - GAP_DEG / 2),
)

export const MARK_NODE_POINTS = Array.from({ length: MARK_NODES }, (_, k) => polar(k * STEP))

export const MARK_SPIKE = 'M27 68H45L49.5 63L55.5 31L62.5 78L68.5 70.5L75 68H93'
