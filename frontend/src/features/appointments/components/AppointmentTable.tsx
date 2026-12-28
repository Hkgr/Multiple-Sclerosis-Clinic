import type { ReactNode } from 'react'
import { useLookupLabel } from '../../lookups/hooks'
import type { Appointment } from '../api'
import { formatDay } from '../dates'
import type { useStatusChange } from '../hooks'
import { th } from '../ui'
import { AppointmentActions, type OpenPanel } from './AppointmentActions'
import { AppointmentStatusBadge, InfusionSummary, PatientLine, TimeText, TypeTag } from './bits'

type Common = {
  today: string
  statusChange: ReturnType<typeof useStatusChange>
  onOpen: OpenPanel
  /** في ملف المريض نفسه لا حاجة لرابط ملفه */
  showPatientLink?: boolean
}

/**
 * جدول مواعيد على الشاشات المتوسطة فما فوق، وبطاقات على الجوال (لا تمرير أفقي).
 * withDate: عمود التاريخ (القائمة)، وإلا فالمواعيد ليوم واحد.
 */
export function AppointmentTable({ rows, caption, withDate = false, sortHeader, ...common }: Common & {
  rows: Appointment[]
  caption: string
  withDate?: boolean
  /** رؤوس قابلة للترتيب (القائمة) */
  sortHeader?: (column: 'date' | 'patient', label: string) => ReactNode
}) {
  const label = useLookupLabel()
  // في ملف المريض نفسه لا يتكرر اسمه في كل صف: التاريخ يصبح عنوان الصف
  const withPatient = common.showPatientLink !== false
  return (
    <>
      <table className="hidden w-full text-sm md:table">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-mist-50/70 text-xs text-navy-800/60">
          <tr>
            {withDate && <th scope="col" className={`ps-5 ${th}`}>{sortHeader ? sortHeader('date', 'التاريخ') : 'التاريخ'}</th>}
            <th scope="col" className={withDate ? th : `ps-5 ${th}`}>
              الوقت
            </th>
            {withPatient && (
              <th scope="col" className={th}>
                {sortHeader ? sortHeader('patient', 'المريض') : 'المريض'}
              </th>
            )}
            <th scope="col" className={th}>
              نوع الموعد
            </th>
            <th scope="col" className={`hidden lg:table-cell ${th}`}>
              نوع الزيارة
            </th>
            <th scope="col" className={th}>
              الحالة
            </th>
            <th scope="col" className={`pe-5 text-end ${th}`}>
              الإجراءات
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((appointment) => (
            <tr key={appointment.id} className="border-t border-navy-800/[0.06] align-middle hover:bg-mist-50/60">
              {withDate &&
                (withPatient ? (
                  <td className="py-2.5 ps-5 pe-3 whitespace-nowrap">{formatDay(appointment.appointment_date, { year: false })}</td>
                ) : (
                  <th scope="row" className="py-2.5 ps-5 pe-3 text-start font-normal whitespace-nowrap">
                    {formatDay(appointment.appointment_date)}
                  </th>
                ))}
              <td className={`py-2.5 pe-3 whitespace-nowrap ${withDate ? 'ps-3' : 'ps-5'}`}>
                <TimeText time={appointment.appointment_time} />
              </td>
              {withPatient && (
                <th scope="row" className="max-w-56 px-3 py-2.5 text-start font-normal">
                  <PatientLine patient={appointment.patient} />
                </th>
              )}
              <td className="px-3 py-2.5">
                <TypeTag appointment={{ ...appointment, visit_type: null }} />
                {appointment.infusion && appointment.infusion.alerts.length > 0 && (
                  <div className="mt-1">
                    <InfusionSummary infusion={appointment.infusion} compact alertsOnly />
                  </div>
                )}
              </td>
              <td className="hidden px-3 py-2.5 text-navy-800/80 lg:table-cell">
                {appointment.appointment_type === 'follow_up' ? (label('visit_type', appointment.visit_type) ?? <span className="text-navy-800/45">غير محدد</span>) : <span className="text-navy-800/45">—</span>}
              </td>
              <td className="px-3 py-2.5">
                <AppointmentStatusBadge status={appointment.status} />
              </td>
              <td className="py-2 ps-3 pe-4">
                <AppointmentActions appointment={appointment} {...common} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-navy-800/[0.06] md:hidden" aria-label={caption}>
        {rows.map((appointment) => (
          <li key={appointment.id}>
            <AppointmentCard appointment={appointment} withDate={withDate} {...common} />
          </li>
        ))}
      </ul>
    </>
  )
}

/** بطاقة موعد على الجوال: الوقت والمريض والنوع والحالة، والإجراءات بأهداف لمس كافية */
export function AppointmentCard({ appointment, withDate = false, ...common }: Common & { appointment: Appointment; withDate?: boolean }) {
  return (
    <article className="space-y-2 px-4 py-3" aria-label={`موعد ${appointment.patient.code}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="w-12 shrink-0 pt-0.5 text-sm">
            <TimeText time={appointment.appointment_time} />
          </span>
          {common.showPatientLink !== false ? <PatientLine patient={appointment.patient} /> : <span className="pt-0.5 text-sm font-medium">{formatDay(appointment.appointment_date)}</span>}
        </div>
        <AppointmentStatusBadge status={appointment.status} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 ps-15">
        <span className="text-sm">
          {withDate && common.showPatientLink !== false && <span className="me-2 text-navy-800/70">{formatDay(appointment.appointment_date, { year: false })}</span>}
          <TypeTag appointment={appointment} />
        </span>
        <AppointmentActions appointment={appointment} {...common} />
      </div>
    </article>
  )
}
