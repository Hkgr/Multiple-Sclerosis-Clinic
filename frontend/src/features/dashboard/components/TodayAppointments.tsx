import { ArrowDown, ArrowUp, CalendarClock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { formatEdss, formatTime } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import type { Appointment } from '../api'
import { useTodayAppointments } from '../hooks'
import { AppointmentStatus } from './AppointmentStatus'

function EdssCell({ edss, change }: { edss: number | null; change: number | null }) {
  if (edss === null) return <span className="text-navy-800/40">—</span>
  const worse = change !== null && change > 0
  const better = change !== null && change < 0
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      <span className="font-semibold">{formatEdss(edss)}</span>
      {(worse || better) && change !== null && (
        <span className={`inline-flex items-center text-xs ${worse ? 'text-crimson-600' : 'text-myelin-600'}`}>
          {worse ? <ArrowUp className="size-3" aria-hidden="true" /> : <ArrowDown className="size-3" aria-hidden="true" />}
          <span className="sr-only">{worse ? 'ارتفاع' : 'انخفاض'} عن التقييم السابق بمقدار</span>
          <span dir="ltr">{formatEdss(Math.abs(change))}</span>
        </span>
      )}
    </span>
  )
}

function Row({ appointment }: { appointment: Appointment }) {
  const label = useLookupLabel()
  const { patient } = appointment
  const diagnosis = patient.diagnosis
  const diagnosisText = diagnosis
    ? diagnosis.diagnosis === 'ms' && diagnosis.phenotype
      ? (label('phenotype', diagnosis.phenotype)?.split(' - ')[0] ?? diagnosis.phenotype)
      : diagnosis.diagnosis === 'other'
        ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other'))
        : label('diagnosis', diagnosis.diagnosis)
    : null

  return (
    <tr className="border-t border-navy-800/[0.06] align-middle">
      <td className="py-3 ps-5 pe-3 font-display font-medium tabular-nums">
        {formatTime(appointment.appointment_time) ?? <span className="text-navy-800/40">—</span>}
      </td>
      <th scope="row" className="px-3 py-3 text-start font-normal">
        <span className="block font-semibold">{patient.full_name}</span>
        <span className="block text-xs text-navy-800/55 tabular-nums">
          <bdi>{patient.code}</bdi>
        </span>
      </th>
      <td className="px-3 py-3">
        <span className="whitespace-nowrap">{label('appointment_type', appointment.appointment_type)}</span>
        {appointment.visit_type === 'urgent' && (
          <span className="ms-1.5 rounded-md bg-crimson-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-crimson-600">
            {label('visit_type', 'urgent')}
          </span>
        )}
      </td>
      <td className="px-3 py-3 text-navy-800/80">{diagnosisText ?? <span className="text-navy-800/40">—</span>}</td>
      <td className="px-3 py-3">
        <EdssCell edss={patient.edss} change={patient.edss_change} />
      </td>
      <td className="px-3 py-3 text-navy-800/80">
        {patient.treatment ? <bdi>{patient.treatment}</bdi> : <span className="text-navy-800/40">—</span>}
      </td>
      <td className="py-3 ps-3 pe-5">
        <AppointmentStatus status={appointment.status} />
      </td>
    </tr>
  )
}

export function TodayAppointments() {
  const { data, isPending, isError, error, refetch } = useTodayAppointments()

  return (
    <Card aria-labelledby="today-heading" className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="today-heading" className="font-display text-base font-semibold">
            جدول اليوم
          </h2>
          <p className="mt-0.5 text-xs text-navy-800/60">مرتّبة حسب الوقت، وتتحدّث كل دقيقة</p>
        </div>
        <Link
          to="/appointments"
          className="rounded-lg px-2 py-1.5 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
        >
          كل المواعيد
        </Link>
      </div>

      {isPending ? (
        <div role="status" aria-label="جارٍ تحميل مواعيد اليوم" className="space-y-3 px-5 pb-5">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
      ) : isError ? (
        <InlineError message={error.message} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-5 pt-6 pb-10 text-center">
          <CalendarClock className="size-7 text-navy-800/30" aria-hidden="true" />
          <p className="text-sm text-navy-800/65">لا مواعيد مسجّلة لليوم.</p>
        </div>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <caption className="sr-only">جدول مواعيد اليوم</caption>
            <thead className="bg-mist-50/70 text-xs text-navy-800/60">
              <tr>
                <th scope="col" className="py-2.5 ps-5 pe-3 text-start font-medium">الوقت</th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">المريض</th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">الموعد</th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">التشخيص</th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">EDSS</th>
                <th scope="col" className="px-3 py-2.5 text-start font-medium">العلاج الحالي</th>
                <th scope="col" className="py-2.5 ps-3 pe-5 text-start font-medium">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {data.map((appointment) => (
                <Row key={appointment.id} appointment={appointment} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
