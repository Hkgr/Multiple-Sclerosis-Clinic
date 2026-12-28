import { CalendarClock, Plus } from 'lucide-react'
import { Card } from '../../../../components/ui/PageState'
import { clinicToday, formatCount } from '../../../../lib/format'
import { usePermissions } from '../../../auth/hooks'
import type { Appointment } from '../../../appointments/api'
import { AppointmentPanel } from '../../../appointments/components/AppointmentPanel'
import { usePanel } from '../../../appointments/shared'
import { AppointmentTable } from '../../../appointments/components/AppointmentTable'
import { usePatientAppointments, useStatusChange } from '../../../appointments/hooks'
import { useWorkspacePatient } from '../hooks'
import { primaryAction } from '../styles'
import { SectionState } from '../ui'

type Group = { key: string; title: string; empty: string; rows: Appointment[] }

/**
 * مواعيد المريض كلها (GET /appointments?patient_id=…)، مقسّمة: اليوم، القادمة، السابقة، الملغاة، والتي لم يحضرها.
 * الحجز والتعديل وإعادة الجدولة والإلغاء بالمكوّنات نفسها في شاشة المواعيد، والمريض مقفل في نموذج الحجز.
 * بعد أي تغيير يتحدّث الجدول والرأس (الموعد القادم) والتقويم والاستقبال والتنبيهات.
 */
export default function AppointmentsTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()
  const appointments = usePatientAppointments(patient.id)
  const statusChange = useStatusChange()
  const { panel, setPanel, open } = usePanel()
  const today = clinicToday()
  const rows = appointments.data ?? []
  const manage = can('care.manage')

  const groups: Group[] = [
    { key: 'today', title: 'اليوم', empty: 'لا موعد اليوم.', rows: rows.filter((row) => row.appointment_date === today) },
    {
      key: 'upcoming',
      title: 'المواعيد القادمة',
      empty: 'لا مواعيد قادمة.',
      rows: rows.filter((row) => row.appointment_date > today && row.status !== 'cancelled'),
    },
    {
      key: 'past',
      title: 'المواعيد السابقة',
      empty: 'لا مواعيد سابقة.',
      rows: rows.filter((row) => row.appointment_date < today && row.status !== 'cancelled' && row.status !== 'missed').reverse(),
    },
    { key: 'missed', title: 'لم يحضرها', empty: 'لا مواعيد فائتة.', rows: rows.filter((row) => row.appointment_date !== today && row.status === 'missed').reverse() },
    { key: 'cancelled', title: 'الملغاة', empty: 'لا مواعيد ملغاة.', rows: rows.filter((row) => row.appointment_date !== today && row.status === 'cancelled').reverse() },
  ]

  return (
    <Card aria-labelledby="appointments-title" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="appointments-title" className="font-display text-lg font-semibold">
            المواعيد
          </h2>
          <p className="mt-0.5 text-sm text-navy-800/60">مواعيد المتابعة والتسريب لهذا المريض، بتوقيت العيادة.</p>
        </div>
        {manage && (
          <button
            type="button"
            className={primaryAction}
            onClick={() => setPanel({ kind: 'create', lockPatient: true, patient: { id: patient.id, code: patient.code, full_name: patient.full_name } })}
          >
            <Plus className="size-4" aria-hidden="true" />
            حجز موعد جديد
          </button>
        )}
      </div>

      <div className="px-5 pb-5">
        <SectionState pending={appointments.isPending} error={appointments.data ? null : appointments.error} onRetry={() => void appointments.refetch()} label="المواعيد" rows={4}>
          {() =>
            rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <CalendarClock className="size-7 text-navy-800/30" aria-hidden="true" />
                <p className="text-sm text-navy-800/65">لا مواعيد مسجّلة لهذا المريض.</p>
                {manage && <p className="text-xs text-navy-800/55">احجز أول موعد من زر «حجز موعد جديد».</p>}
              </div>
            ) : (
              <div className="space-y-5">
                {groups.map((group) => (
                  <section key={group.key} aria-labelledby={`group-${group.key}`} className="overflow-hidden rounded-xl ring-1 ring-navy-800/[0.06]">
                    <h3 id={`group-${group.key}`} className="flex items-center gap-2 bg-mist-50/70 px-5 py-2.5 text-sm font-semibold">
                      {group.title}
                      <span className="rounded-md bg-navy-800/[0.06] px-1.5 text-xs font-medium tabular-nums">{formatCount(group.rows.length)}</span>
                    </h3>
                    {group.rows.length === 0 ? (
                      <p className="border-t border-navy-800/[0.06] px-5 py-3 text-sm text-navy-800/55">{group.empty}</p>
                    ) : (
                      <AppointmentTable rows={group.rows} caption={group.title} withDate today={today} statusChange={statusChange} onOpen={open} showPatientLink={false} />
                    )}
                  </section>
                ))}
              </div>
            )
          }
        </SectionState>
      </div>
      <AppointmentPanel panel={panel} onChange={setPanel} latest={(id) => rows.find((row) => row.id === id)} />
    </Card>
  )
}
