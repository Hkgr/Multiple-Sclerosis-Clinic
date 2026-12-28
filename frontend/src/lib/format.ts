/** توقيت العيادة: الخادم يحسب «اليوم» بتوقيت دمشق، فالواجهة تعرضه بالتوقيت نفسه. */
export const CLINIC_TIME_ZONE = 'Asia/Damascus'

// أرقام لاتينية: أوضح للقيم السريرية (EDSS، الرموز، الأوقات)
const LOCALE = 'ar-SY-u-nu-latn'

const longDate = new Intl.DateTimeFormat(LOCALE, {
  timeZone: CLINIC_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

const integer = new Intl.NumberFormat(LOCALE)

// en-CA يعطي YYYY-MM-DD مباشرة
const isoDate = new Intl.DateTimeFormat('en-CA', { timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** تاريخ اليوم في العيادة (YYYY-MM-DD)، وهو الحد الأعلى الذي يقبله الخادم للتواريخ */
export function clinicToday(date: Date = new Date()) {
  return isoDate.format(date)
}

export function clinicYear(date: Date = new Date()) {
  return Number(clinicToday(date).slice(0, 4))
}

export function formatLongDate(date: Date = new Date()) {
  return longDate.format(date)
}

export function formatCount(value: number) {
  return integer.format(value)
}

/** 09:30:00 أو 09:30 ← 09:30 */
export function formatTime(value: string | null) {
  return value ? value.slice(0, 5) : null
}

/** EDSS بخطوة 0.5: منزلة عشرية واحدة دائماً */
export function formatEdss(value: number) {
  return value.toFixed(1)
}

/** أسماء الأشهر كما تُكتب في سوريا */
export const MONTH_NAMES = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول']

export type DatePrecision = 'day' | 'month' | 'year'

/**
 * تاريخ مخزّن (YYYY-MM-DD) بالدقة المعروفة منه: 12 آذار 2024، أو آذار 2024، أو 2024.
 * التاريخ الجزئي يُخزَّن بأول الشهر أو السنة، فلا يُعرض يوم أو شهر غير معروف.
 */
export function formatPartialDate(value: string | null | undefined, precision: string | null | undefined = 'day') {
  if (!value) return null
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  if (!year) return null
  if (precision === 'year' || !month) return String(year)
  const monthName = MONTH_NAMES[month - 1] ?? String(month)
  if (precision === 'month' || !day) return `${monthName} ${year}`
  return `${day} ${monthName} ${year}`
}

/** العمر بالسنوات من سنة الميلاد (وشهرها إن عُرف) بتوقيت العيادة */
export function ageFrom(birthYear: number | null | undefined, birthMonth?: number | null, today: string = clinicToday()) {
  if (!birthYear) return null
  const [year, month] = today.split('-').map(Number)
  const age = year - birthYear - (birthMonth && month < birthMonth ? 1 : 0)
  return age >= 0 ? age : null
}

/** صيغ العدد في العربية: واحد، اثنان، 3–10، 11–99، والمئات (100 مريض) */
export type CountForms = { one: string; two: string; few: string; many: string; hundred: string }

export function countLabel(value: number, forms: CountForms) {
  if (value === 1) return forms.one
  if (value === 2) return forms.two
  const rest = value % 100
  const noun = rest >= 3 && rest <= 10 ? forms.few : rest >= 11 ? forms.many : forms.hundred
  return `${formatCount(value)} ${noun}`
}
