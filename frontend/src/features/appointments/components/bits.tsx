import { History, Stethoscope, Syringe } from 'lucide-react'
import { ageFrom, formatCount, formatEdss, formatTime } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import { signedEdss } from '../../patients/workspace/format'
import { ALERT_STYLE } from '../../patients/workspace/styles'
import type { Appointment } from '../api'
import { formatDay } from '../dates'

export { AppointmentStatus as AppointmentStatusBadge } from '../../dashboard/components/AppointmentStatus'

/** نوع الموعد بأيقونة ونص معاً (لا اللون وحده)، ونوع الزيارة للمتابعة */
export function TypeTag({ appointment, compact = false }: { appointment: Pick<Appointment, 'appointment_type' | 'visit_type'>; compact?: boolean }) {
  const label = useLookupLabel()
  const infusion = appointment.appointment_type === 'infusion'
  const Icon = infusion ? Syringe : Stethoscope
  const visit = appointment.appointment_type === 'follow_up' && appointment.visit_type ? label('visit_type', appointment.visit_type) : null
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`inline-flex items-center gap-1 whitespace-nowrap ${infusion ? 'text-myelin-600' : 'text-navy-800'}`}>
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className={compact ? 'text-xs font-medium' : 'text-sm'}>{label('appointment_type', appointment.appointment_type)}</span>
      </span>
      {visit && !compact && (
        <span
          className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
            appointment.visit_type === 'urgent' ? 'bg-crimson-500/10 text-crimson-600' : 'bg-navy-800/[0.06] text-navy-800/75'
          }`}
        >
          <span className="sr-only">نوع الزيارة: </span>
          {visit}
        </span>
      )}
    </span>
  )
}

/** الوقت، أو «بلا وقت» صراحة */
export function TimeText({ time }: { time: string | null }) {
  const value = formatTime(time)
  return value ? (
    <bdi dir="ltr" className="font-display font-medium tabular-nums">
      {value}
    </bdi>
  ) : (
    <span className="text-xs text-navy-800/55">بلا وقت</span>
  )
}

/** الاسم والرمز، ثم الجنس والعمر إن طُلبا. لا هاتف ولا رقم وطني */
export function PatientLine({ patient, details = false }: { patient: Appointment['patient']; details?: boolean }) {
  const label = useLookupLabel()
  const age = ageFrom(patient.birth_year)
  const extra = details ? [label('sex', patient.sex), age === null ? null : `${formatCount(age)} سنة`].filter(Boolean).join(' · ') : ''
  return (
    <span className="block min-w-0">
      <span className="block truncate font-semibold">{patient.full_name}</span>
      <span className="block text-xs text-navy-800/60">
        <bdi className="tabular-nums">{patient.code}</bdi>
        {extra && <span> · {extra}</span>}
      </span>
    </span>
  )
}

/**
 * آخر EDSS والفرق عن السابق كما سُجّلا: الصفر قيمة، والغائب «لم يُسجَّل» لا صفر.
 * الفرق بإشارته فقط، دون لون أو وصف بتحسن أو تدهور.
 */
export function EdssValue({ edss, change }: { edss: number | null | undefined; change: number | null | undefined }) {
  if (edss === null || edss === undefined) return <span className="text-xs text-navy-800/50">لم يُسجَّل</span>
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <bdi dir="ltr" className="font-semibold tabular-nums">
        {formatEdss(edss)}
      </bdi>
      {change !== null && change !== undefined ? (
        <span className="text-xs text-navy-800/60">
          <span className="sr-only">الفرق عن التقييم السابق: </span>(<bdi dir="ltr" className="tabular-nums">{signedEdss(change)}</bdi>)
        </span>
      ) : (
        <span className="sr-only">لا تقييم سابق للمقارنة</span>
      )}
    </span>
  )
}

/** العلاجات الحالية كلها كما يرسلها الخادم («A + B») */
export function TreatmentText({ treatment }: { treatment: string | null | undefined }) {
  return treatment ? <bdi dir="ltr">{treatment}</bdi> : <span className="text-xs text-navy-800/50">لا علاج حالي مسجّل</span>
}

/**
 * موعد التسريب: آخر تسريبة مسجّلة (سجل سابق، لا خطة للموعد) وتنبيهات الخادم المفتوحة لهذا الموعد.
 * لا حساب لأهلية ولا اقتراح جرعة، و«لا تنبيهات» لا تعني «جاهز».
 */
export function InfusionSummary({ infusion, compact = false, alertsOnly = false }: { infusion: Appointment['infusion']; compact?: boolean; alertsOnly?: boolean }) {
  const label = useLookupLabel()
  if (!infusion) return null
  const alerts = infusion.alerts
  const history = [
    infusion.last_date ? formatDay(infusion.last_date, { weekday: false }) : null,
    infusion.last_cycle !== null && infusion.last_cycle !== undefined ? `الدورة ${formatCount(infusion.last_cycle)}` : null,
    infusion.last_dose_mg !== null && infusion.last_dose_mg !== undefined ? `${infusion.last_dose_mg} mg` : null,
  ].filter(Boolean)

  return (
    <div className={compact ? 'space-y-1' : 'space-y-2'} aria-label="معلومات التسريب">
      {!alertsOnly && (
      <p className="flex items-start gap-1.5 text-xs text-navy-800/70">
        <History className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          <span className="font-medium">{compact ? 'آخر تسريبة (سجل سابق): ' : 'آخر تسريبة مسجّلة (سجل سابق، وليست خطة هذا الموعد): '}</span>
          {history.length > 0 ? <bdi>{history.join(' · ')}</bdi> : 'لا تسريبات سابقة مسجّلة'}
        </span>
      </p>
      )}
      {alerts.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="تنبيهات هذا الموعد">
          {alerts.map((rule) => {
            const level = rule === 'infusion_stopped' ? 'critical' : 'warning'
            const Icon = ALERT_STYLE[level].icon
            return (
              <li key={rule} className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold ${ALERT_STYLE[level].tone}`}>
                <Icon className="size-3.5" aria-hidden="true" />
                {label('alert_rule', rule)}
              </li>
            )
          })}
        </ul>
      )}
      {!compact && alerts.length === 0 && <p className="text-xs text-navy-800/55">لا تنبيهات مفتوحة لهذا الموعد. هذا لا يعني أن التسريب جاهز.</p>}
    </div>
  )
}
