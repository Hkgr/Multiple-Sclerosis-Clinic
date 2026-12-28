import { CLINIC_TIME_ZONE, formatEdss } from '../../../lib/format'

/** الفرق المسجّل في EDSS بإشارته فقط: لا لون ولا وصف بتحسن أو تدهور */
export function signedEdss(change: number) {
  if (change === 0) return '0.0'
  return `${change > 0 ? '+' : '−'}${formatEdss(Math.abs(change))}`
}

const dateTime = new Intl.DateTimeFormat('ar-SY-u-nu-latn', {
  timeZone: CLINIC_TIME_ZONE,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** وقت حفظ سجل (مثل رفع مرفق) بتوقيت العيادة */
export function formatDateTime(value: string | null | undefined) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date)
}
