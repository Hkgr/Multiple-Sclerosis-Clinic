import { useState, type ReactNode } from 'react'
import { CalendarClock, CheckCircle2, FolderOpen, LoaderCircle, Pencil } from 'lucide-react'
import { Link } from 'react-router-dom'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { clinicToday } from '../../../lib/format'
import { useWorkGuard } from '../../../lib/useWorkGuard'
import { usePermissions } from '../../auth/hooks'
import { useLookupLabel } from '../../lookups/hooks'
import { canEdit, staleConfirmation, statusActions, type StatusAction } from '../actions'
import type { Appointment } from '../api'
import { formatDay } from '../dates'
import { useStatusChange } from '../hooks'
import { DONE, useDiagnosisLabel } from '../shared'
import { primaryButton, secondaryButton } from '../ui'
import { AppointmentForm, type FormMode } from './AppointmentForm'
import { AppointmentStatusBadge, EdssValue, InfusionSummary, PatientLine, TimeText, TreatmentText, TypeTag } from './bits'
import { Drawer } from './Drawer'
import type { PickedPatient } from './PatientPicker'

export type Panel =
  | { kind: 'create'; patient?: PickedPatient; date?: string; lockPatient?: boolean }
  | { kind: 'details' | 'edit' | 'reschedule'; appointment: Appointment }

const TITLES: Record<Panel['kind'], string> = {
  create: 'حجز موعد جديد',
  details: 'تفاصيل الموعد',
  edit: 'تعديل الموعد',
  reschedule: 'إعادة جدولة الموعد',
}

const GUARD = {
  dirty: 'في نموذج الموعد قيم لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد حفظ الموعد بعد. ابقَ حتى ينتهي التحقق.',
  pending: 'يُحفظ الموعد الآن. انتظر حتى ينتهي.',
}

/**
 * التفاصيل والنموذج في لوحة واحدة: «تعديل» من التفاصيل يبدّل المحتوى ولا يفتح نافذة فوقها.
 * إغلاق نموذج فيه قيم لم تُحفظ يطلب التأكيد داخل اللوحة.
 * latest: آخر نسخة من الموعد في بيانات الصفحة بعد تحديثها (لتعرض التفاصيل حالته الحالية).
 */
export function AppointmentPanel({ panel, onChange, latest }: {
  panel: Panel | null
  onChange: (panel: Panel | null) => void
  latest?: (id: number) => Appointment | undefined
}) {
  const [dirty, setDirty] = useState(false)
  const [asking, setAsking] = useState(false)
  const { dialog } = useWorkGuard({ page: panel && panel.kind !== 'details' && dirty ? 'dirty' : 'clean' })

  function close() {
    if (panel && panel.kind !== 'details' && dirty) {
      setAsking(true)
      return
    }
    reset(null)
  }

  function reset(next: Panel | null) {
    setDirty(false)
    setAsking(false)
    onChange(next)
  }

  const appointment = panel && panel.kind !== 'create' ? (latest?.(panel.appointment.id) ?? panel.appointment) : null
  const mode: FormMode | null =
    panel?.kind === 'create'
      ? { kind: 'create', patient: panel.patient, date: panel.date }
      : appointment && (panel?.kind === 'edit' || panel?.kind === 'reschedule')
        ? { kind: panel.kind, appointment }
        : null

  return (
    <>
      <Drawer
        open={panel !== null}
        title={panel ? TITLES[panel.kind] : ''}
        description={appointment ? `${appointment.patient.full_name} · ${formatDay(appointment.appointment_date)}` : undefined}
        onRequestClose={close}
      >
        {asking && (
          <div role="alert" className="mb-4 space-y-3 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            <p>في النموذج قيم لم تُحفظ. إغلاقه يُفقدها.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" autoFocus className={primaryButton} onClick={() => setAsking(false)}>
                متابعة التعديل
              </button>
              <button type="button" className={secondaryButton} onClick={() => reset(null)}>
                إغلاق دون حفظ
              </button>
            </div>
          </div>
        )}
        {mode && panel && (
          <AppointmentForm
            key={`${panel.kind}-${appointment?.id ?? 'new'}`}
            mode={mode}
            lockPatient={panel.kind === 'create' && panel.lockPatient}
            onDirtyChange={setDirty}
            onCancel={close}
            onSaved={(saved) => reset({ kind: 'details', appointment: saved })}
          />
        )}
        {panel?.kind === 'details' && appointment && <Details appointment={appointment} onEdit={(kind) => reset({ kind, appointment })} onSaved={(saved) => onChange({ kind: 'details', appointment: saved })} />}
      </Drawer>
      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD} onStay={dialog.stay} onLeave={dialog.leave} />
    </>
  )
}

function Details({ appointment, onEdit, onSaved }: { appointment: Appointment; onEdit: (kind: 'edit' | 'reschedule') => void; onSaved: (saved: Appointment) => void }) {
  const label = useLookupLabel()
  const diagnosis = useDiagnosisLabel()
  const { can } = usePermissions()
  const statusChange = useStatusChange()
  // التأكيد مجمّد على نسخة فتحه: تحديث في الخلفية لا يبدّل البصمة التي يُرسلها
  const [confirming, setConfirming] = useState<{ action: StatusAction; snapshot: Appointment } | null>(null)
  const changed = confirming !== null && confirming.snapshot.revision !== appointment.revision
  const manage = can('care.manage')
  const today = clinicToday()
  const actions = manage ? statusActions(appointment, today) : []
  const pending = statusChange.isPending(appointment.id)
  const done = appointment.visit_id ? 'تمّ بزيارة مسجّلة.' : appointment.infusion_id ? 'تمّ بتسريبة مسجّلة.' : appointment.status === 'completed' ? 'مكتمل.' : null

  async function apply(action: StatusAction, target: Appointment = appointment) {
    const saved = await statusChange.run(target, action.status, { done: DONE[action.status] ?? 'حُفظت الحالة.' })
    setConfirming(null)
    if (saved) onSaved(saved)
  }

  const rows: [string, ReactNode][] = [
    ['التاريخ', formatDay(appointment.appointment_date)],
    ['الوقت', appointment.appointment_time ? <TimeText time={appointment.appointment_time} /> : 'بلا وقت محدد'],
    ['نوع الموعد', <TypeTag appointment={appointment} />],
    ...(appointment.appointment_type === 'follow_up' ? [['نوع الزيارة', appointment.visit_type ? label('visit_type', appointment.visit_type) : 'غير محدد'] as [string, ReactNode]] : []),
    ['الحالة', <AppointmentStatusBadge status={appointment.status} />],
    ['التشخيص', diagnosis(appointment.patient) ?? <span className="text-navy-800/50">لم يُسجَّل</span>],
    ['آخر EDSS', <EdssValue edss={appointment.patient.edss} change={appointment.patient.edss_change} />],
    ['العلاج الحالي', <TreatmentText treatment={appointment.patient.treatment} />],
    ['ملاحظات', appointment.notes ? <span className="whitespace-pre-line">{appointment.notes}</span> : <span className="text-navy-800/50">لا ملاحظات</span>],
  ]

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-white p-3 ring-1 ring-navy-800/[0.06]">
        <PatientLine patient={appointment.patient} details />
      </div>
      <dl className="divide-y divide-navy-800/[0.06] rounded-xl bg-white ring-1 ring-navy-800/[0.06]">
        {rows.map(([term, value]) => (
          <div key={term} className="flex items-start justify-between gap-4 px-3 py-2.5 text-sm">
            <dt className="shrink-0 text-navy-800/60">{term}</dt>
            <dd className="text-end">{value}</dd>
          </div>
        ))}
      </dl>
      {appointment.infusion && (
        <div className="rounded-xl bg-white p-3 ring-1 ring-navy-800/[0.06]">
          <h3 className="mb-2 text-sm font-semibold">التسريب</h3>
          <InfusionSummary infusion={appointment.infusion} />
        </div>
      )}
      {done && (
        <p className="flex items-center gap-2 rounded-xl bg-myelin-500/10 p-3 text-sm text-myelin-600">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          {done} لا يُعدَّل الموعد ولا تتغير حالته من هنا.
        </p>
      )}

      {confirming?.action.confirm ? (
        <div role="alert" className="space-y-3 rounded-xl bg-crimson-500/[0.06] p-3 text-sm ring-1 ring-crimson-500/20">
          <p className="font-semibold">{confirming.action.confirm.title}</p>
          <p className="text-navy-800/75">{confirming.action.confirm.body}</p>
          {changed && <p className="font-medium text-crimson-600">{staleConfirmation(appointment.status, label)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" autoFocus className={primaryButton} disabled={pending} onClick={() => setConfirming(null)}>
              تراجع
            </button>
            <button
              type="button"
              className={`${secondaryButton} text-crimson-600`}
              disabled={pending || changed}
              onClick={() => {
                if (!changed) void apply(confirming.action, confirming.snapshot)
              }}
            >
              {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {confirming.action.confirm.confirmLabel}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="إجراءات الموعد">
          {actions.map((action) => (
            <button
              key={action.status}
              type="button"
              disabled={pending}
              className={action.primary ? primaryButton : `${secondaryButton} ${action.danger ? 'text-crimson-600' : ''}`}
              onClick={() => (action.confirm ? setConfirming({ action, snapshot: appointment }) : void apply(action))}
            >
              {pending && action.primary && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {action.label}
            </button>
          ))}
          {manage && canEdit(appointment) && (
            <>
              <button type="button" className={secondaryButton} disabled={pending} onClick={() => onEdit('edit')}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل الموعد
              </button>
              <button type="button" className={secondaryButton} disabled={pending} onClick={() => onEdit('reschedule')}>
                <CalendarClock className="size-4" aria-hidden="true" />
                إعادة جدولة الموعد
              </button>
            </>
          )}
          <Link to={`/patients/${appointment.patient.id}`} className={secondaryButton}>
            <FolderOpen className="size-4" aria-hidden="true" />
            فتح ملف المريض
          </Link>
        </div>
      )}
      {!manage && <p className="text-xs text-navy-800/55">العرض فقط: حسابك لا يملك صلاحية إدارة المواعيد.</p>}
    </div>
  )
}
