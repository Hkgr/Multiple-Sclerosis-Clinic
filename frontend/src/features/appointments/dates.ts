import { MONTH_NAMES } from '../../lib/format'

/*
 * تواريخ العيادة نصوصٌ YYYY-MM-DD (تقويم ميلادي، يوم دمشق). الحساب عليها يمر بمنتصف ليل UTC لذلك اليوم،
 * فلا تزيح منطقة المتصفح الزمنية أي تاريخ: «الثلاثاء 15» يبقى الثلاثاء 15 في أي جهاز.
 * «اليوم» نفسه يأتي من clinicToday() (بتوقيت دمشق) في lib/format.
 */

export const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const

/** الأسبوع يبدأ يوم الأحد */
export const WEEK_START = 0

const toUtc = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}
const fromUtc = (date: Date) => date.toISOString().slice(0, 10)

export const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && fromUtc(toUtc(value)) === value

export function addDays(iso: string, days: number) {
  const date = toUtc(iso)
  date.setUTCDate(date.getUTCDate() + days)
  return fromUtc(date)
}

/** 0 = الأحد */
export const weekday = (iso: string) => toUtc(iso).getUTCDay()

export const diffDays = (from: string, to: string) => Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000)

export const startOfWeek = (iso: string) => addDays(iso, -((weekday(iso) - WEEK_START + 7) % 7))

export const startOfMonth = (iso: string) => `${iso.slice(0, 8)}01`

/** الشهر التالي أو السابق: اليوم 31 يصير آخر أيام الشهر القصير */
export function addMonths(iso: string, months: number) {
  const [year, month, day] = iso.split('-').map(Number)
  const first = new Date(Date.UTC(year, month - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(day, last))
  return fromUtc(first)
}

export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)

/** أيام الأسبوع السبعة بدءاً من الأحد */
export const weekDays = (iso: string) => Array.from({ length: 7 }, (_, index) => addDays(startOfWeek(iso), index))

/** شبكة الشهر: ستة أسابيع كاملة (42 يوماً، ضمن حد الخادم 62) */
export function monthGrid(iso: string) {
  const start = startOfWeek(startOfMonth(iso))
  return Array.from({ length: 42 }, (_, index) => addDays(start, index))
}

/** الثلاثاء 15 كانون الأول 2026 */
export function formatDay(iso: string, { weekday: withWeekday = true, year = true } = {}) {
  const [y, m, d] = iso.split('-').map(Number)
  return [withWeekday ? WEEKDAYS[weekday(iso)] : null, `${d} ${MONTH_NAMES[m - 1]}`, year ? String(y) : null].filter(Boolean).join(' ')
}

export const formatMonth = (iso: string) => `${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`

/** 15 – 21 كانون الأول 2026، أو عبر شهرين */
export function formatRange(from: string, to: string) {
  if (from === to) return formatDay(from)
  if (sameMonth(from, to)) return `${Number(from.slice(8))} – ${formatDay(to, { weekday: false })}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `${formatDay(from, { weekday: false, year: false })} – ${formatDay(to, { weekday: false })}`
  return `${formatDay(from, { weekday: false })} – ${formatDay(to, { weekday: false })}`
}
