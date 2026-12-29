import { useId, type ReactNode } from 'react'
import { History } from 'lucide-react'
import { formatTime } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import type { Appointment } from '../api'
import { formatDay } from '../dates'
import { secondaryButton } from '../ui'

/**
 * آخر نسخة محفوظة من موعد بعد رفض كتابة على نسخة قديمة (409 appointment_changed):
 * تُعرض كما هي على الخادم، وقيم المستخدم تبقى في النموذج، ولا يُعاد الإرسال إلا بخيار صريح.
 */
export function LatestVersion({ appointment, children }: { appointment: Appointment; children?: ReactNode }) {
  const label = useLookupLabel()
  const id = useId()
  const rows: [string, string][] = [
    ['التاريخ', formatDay(appointment.appointment_date)],
    ['الوقت', formatTime(appointment.appointment_time) ?? 'بلا وقت'],
    ['نوع الموعد', label('appointment_type', appointment.appointment_type) ?? appointment.appointment_type],
    ...(appointment.appointment_type === 'follow_up' ? [['نوع الزيارة', label('visit_type', appointment.visit_type) ?? 'غير محدد'] as [string, string]] : []),
    ['الحالة', label('appointment_status', appointment.status) ?? appointment.status],
    ['ملاحظات', appointment.notes?.trim() || 'لا ملاحظات'],
  ]
  return (
    <section aria-labelledby={id} className="space-y-2 rounded-xl bg-white p-3 text-sm ring-1 ring-gold-500/40">
      <h3 id={id} className="flex items-center gap-1.5 font-semibold">
        <History className="size-4 text-[#6b480c]" aria-hidden="true" />
        آخر نسخة محفوظة
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-navy-800/60">{name}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </section>
  )
}

/** مواعيد قائمة منعت حجزاً (لم يُحفظ هذا الحجز): للمراجعة فقط، لا تُنسب إلى المحاولة */
export function OtherBookings({ rows }: { rows: Appointment[] }) {
  const label = useLookupLabel()
  return (
    <ul className="space-y-1.5">
      {rows.map((row) => (
        <li key={row.id} className="rounded-lg bg-white/70 px-2.5 py-1.5 text-navy-800 ring-1 ring-navy-800/[0.06]">
          {formatDay(row.appointment_date)} · <bdi dir="ltr">{formatTime(row.appointment_time) ?? 'بلا وقت'}</bdi> · {label('appointment_type', row.appointment_type)} ·{' '}
          {label('appointment_status', row.status)}
          {row.notes?.trim() && <span className="block text-navy-800/70">{row.notes}</span>}
        </li>
      ))}
    </ul>
  )
}

/** تغيير المريض بعد إدخال قيم تخصه: يُسأل أولاً، ثم تُمسح */
export function SwitchPatientPrompt({ name, cleared, onConfirm, onCancel }: { name: string; cleared: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
      <p>
        تغيير المريض يمسح {cleared} التي أدخلتها لـ {name}، فلا تنتقل إلى مريض آخر.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" autoFocus className={secondaryButton} onClick={onCancel}>
          إبقاء المريض
        </button>
        <button type="button" className={secondaryButton} onClick={onConfirm}>
          تغيير المريض
        </button>
      </div>
    </div>
  )
}
