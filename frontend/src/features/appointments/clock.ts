import { CLINIC_TIME_ZONE } from '../../lib/format'

const clock = new Intl.DateTimeFormat('ar-SY-u-nu-latn', { timeZone: CLINIC_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** وقت آخر تحديث ناجح (HH:MM بتوقيت العيادة)، أو شرطة قبل أي تحديث */
export function formatClock(timestamp: number) {
  return timestamp > 0 ? clock.format(new Date(timestamp)) : '—'
}
