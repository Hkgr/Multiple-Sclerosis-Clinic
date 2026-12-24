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
