import { History, Info } from 'lucide-react'
import { formatCount, formatEdss } from '../../../lib/format'
import type { Appointment } from '../../appointments/api'
import { formatDay } from '../../appointments/dates'
import { useLookupLabel } from '../../lookups/hooks'
import { diagnosisText } from '../../patients/records/display'
import type { PatientRecord } from '../../patients/records/api'
import type { PatientAlert, PatientSummary } from '../../patients/workspace/api'
import { ALERT_STYLE } from '../../patients/workspace/styles'
import { NotRecorded } from '../../patients/workspace/ui'
import type { InfusionListRow } from '../api'
import { LAB_CODES, labText } from '../infusionValues'

/*
 * سياق للقراءة فقط بجانب النموذج: لا يُنسخ منه شيء إلى الجلسة، ولا يُستنتج منه جاهزية ولا توصية.
 * غياب التنبيهات لا يعني أن التسريب جاهز، فلا تُعرض «جاهز للتسريب» أبداً.
 */

/** تسميات قصيرة لتنبيهات موعد التسريب كما يرسلها الخادم، والتسمية الكاملة من القوائم للقارئ الآلي والتلميح */
const APPOINTMENT_ALERT_SHORT: Record<string, string> = {
  infusion_stopped: 'موقوفة للمراجعة',
  infusion_labs_missing: 'بانتظار CBC',
}

export function AppointmentAlerts({ alerts }: { alerts: readonly string[] }) {
  const label = useLookupLabel()
  if (alerts.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="تنبيهات موعد التسريب">
      {alerts.map((rule) => {
        const style = ALERT_STYLE[rule === 'infusion_stopped' ? 'critical' : 'warning']
        const Icon = style.icon
        const full = label('alert_rule', rule) ?? rule
        return (
          <li key={rule} title={full} className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-semibold ${style.tone}`}>
            <Icon className="size-3.5" aria-hidden="true" />
            {APPOINTMENT_ALERT_SHORT[rule] ?? full}
            {APPOINTMENT_ALERT_SHORT[rule] && <span className="sr-only">: {full}</span>}
          </li>
        )
      })}
    </ul>
  )
}

/** آخر جلسة محفوظة (غير هذه): تاريخها ودورتها وجرعتها كما سُجّلت، مع التنبيه أنها ليست قيم الجلسة الجديدة */
export function LastSession({ rows, exceptId = null }: { rows: readonly InfusionListRow[] | undefined; exceptId?: number | null }) {
  const last = (rows ?? []).filter((row) => row.id !== exceptId).sort((a, b) => b.infusion_date.localeCompare(a.infusion_date) || b.id - a.id)[0]
  return (
    <p className="flex items-start gap-2 rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/80">
      <History className="mt-0.5 size-4 shrink-0 text-navy-800/50" aria-hidden="true" />
      <span>
        <span className="font-medium">آخر جلسة محفوظة (سجل سابق، وليست قيم هذه الجلسة): </span>
        {rows === undefined ? (
          'جارٍ التحميل…'
        ) : last ? (
          <bdi>
            {[
              formatDay(last.infusion_date, { weekday: false }),
              last.cycle_number != null ? `الدورة ${formatCount(last.cycle_number)}` : 'الدورة لم تُسجّل',
              last.dose_mg != null ? `${last.dose_mg} mg` : 'الجرعة لم تُسجّل',
            ].join(' · ')}
          </bdi>
        ) : (
          'لا جلسات سابقة مسجّلة.'
        )}
      </span>
    </p>
  )
}

/** موعد التسريب الذي فُتح منه النموذج: يومه ووقته وحالته وتنبيهاته، دون أي حكم بالجاهزية */
export function AppointmentCard({ appointment }: { appointment: Appointment }) {
  const label = useLookupLabel()
  return (
    <div className="space-y-2 rounded-xl p-3 text-sm ring-1 ring-myelin-500/30">
      <p>
        <span className="font-medium">موعد التسريب: </span>
        {formatDay(appointment.appointment_date)}
        {appointment.appointment_time && (
          <>
            {' · '}
            <bdi dir="ltr" className="tabular-nums">
              {appointment.appointment_time.slice(0, 5)}
            </bdi>
          </>
        )}
        {' · '}
        {label('appointment_status', appointment.status)}
      </p>
      <p className="text-navy-800/75">
        التشخيص: {diagnosisText(label, appointment.patient.diagnosis ?? null) ?? 'لم يُسجَّل'} · العلاج الحالي:{' '}
        <bdi dir="auto">{appointment.patient.treatment ?? 'لم يُسجَّل'}</bdi>
      </p>
      {appointment.infusion && <AppointmentAlerts alerts={appointment.infusion.alerts} />}
    </div>
  )
}

type ContextProps = { patient: PatientRecord; summary: PatientSummary | undefined; alerts: readonly PatientAlert[] | undefined }

/** القسم 02: حساسية المريض وأدويته الأخرى وعلاجه الحالي وآخر EDSS وتنبيهاته المفتوحة */
export function PatientContext({ patient, summary, alerts }: ContextProps) {
  const others = patient.medications.filter((row) => row.is_current)
  return (
    <section aria-label="سياق المريض (للقراءة فقط)" className="space-y-3 rounded-xl bg-mist-50/70 p-4 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-medium text-navy-800/60">
        <Info className="size-3.5" aria-hidden="true" />
        للقراءة فقط: لا يُنسخ شيء من هنا إلى الجلسة.
      </p>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-navy-800/60">الحساسية</dt>
          <dd className="mt-0.5">
            {patient.allergies.length > 0 ? (
              patient.allergies.map((row) => row.allergen).join('، ')
            ) : patient.no_known_allergies ? (
              'لا حساسية دوائية معروفة'
            ) : (
              <NotRecorded />
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-navy-800/60">أدوية أخرى حالية</dt>
          <dd className="mt-0.5">{others.length > 0 ? <bdi dir="auto">{others.map((row) => [row.drug_name, row.dose].filter(Boolean).join(' ')).join('، ')}</bdi> : <NotRecorded />}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-navy-800/60">العلاج الحالي</dt>
          <dd className="mt-0.5">
            {summary === undefined ? '…' : summary.treatment.current.length > 0 ? <bdi dir="auto">{summary.treatment.current.map((row) => row.medication).join('، ')}</bdi> : <NotRecorded>لا علاج حالي مسجّل</NotRecorded>}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-navy-800/60">آخر EDSS مسجّل</dt>
          <dd className="mt-0.5">{summary === undefined ? '…' : <LastEdssText summary={summary} />}</dd>
        </div>
      </dl>
      {alerts && alerts.length > 0 && (
        <ul aria-label="التنبيهات المفتوحة" className="space-y-1.5">
          {alerts.map((alert) => {
            const style = ALERT_STYLE[alert.level]
            const Icon = style.icon
            return (
              <li key={alert.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 ring-1 ${style.tone} ${style.ring}`}>
                <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{alert.message}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function LastEdssText({ summary }: { summary: PatientSummary }) {
  const current = summary.edss.current
  if (!current) return <NotRecorded />
  return (
    <>
      <bdi dir="ltr" className="font-semibold tabular-nums">
        {formatEdss(current.edss)}
      </bdi>{' '}
      ({formatDay(current.date, { weekday: false })})
    </>
  )
}

export function LastEdssNote({ summary }: { summary: PatientSummary | undefined }) {
  return (
    <p className="flex items-start gap-1.5 rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
      <History className="mt-0.5 size-4 shrink-0 text-navy-800/50" aria-hidden="true" />
      <span>
        آخر EDSS في الملف (للاطلاع، لا يُنسخ): {summary === undefined ? '…' : <LastEdssText summary={summary} />}
      </span>
    </p>
  )
}

/** آخر قيم WBC وALC وANC في سجل التحاليل وتاريخ كل منها، كما هي ودون تفسير */
export function RecentCbc({ summary }: { summary: PatientSummary | undefined }) {
  const rows = LAB_CODES.map((code) => ({ code, row: summary?.labs.find((lab) => lab.code === code) }))
  return (
    <div className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
      <p className="mb-1 font-medium">آخر CBC في سجل التحاليل (للاطلاع، لا يُنسخ):</p>
      {summary === undefined ? (
        <p>…</p>
      ) : rows.every(({ row }) => !row) ? (
        <p>
          <NotRecorded>لا قيم مسجّلة لـ WBC أو ALC أو ANC.</NotRecorded>
        </p>
      ) : (
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {rows.map(({ code, row }) => (
            <li key={code}>
              <bdi dir="ltr" className="font-semibold">
                {code}
              </bdi>
              :{' '}
              {row && row.value != null ? (
                <>
                  <bdi dir="ltr" className="tabular-nums">
                    {labText(row.value)} {row.unit ?? ''}
                  </bdi>
                  {row.date ? ` (${formatDay(row.date, { weekday: false })})` : ''}
                </>
              ) : (
                <NotRecorded />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
