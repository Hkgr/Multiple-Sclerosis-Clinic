import { useCallback, useState } from 'react'
import { useLookupLabel } from '../lookups/hooks'
import { diagnosisText } from '../patients/records/display'
import type { Appointment } from './api'
import type { Panel } from './components/AppointmentPanel'

/** صيغ العدد: موعد واحد، موعدان، 3 مواعيد، 11 موعداً، 100 موعد */
export const APPOINTMENT_COUNT = { one: 'موعد واحد', two: 'موعدان', few: 'مواعيد', many: 'موعداً', hundred: 'موعد' }

/** رسالة النجاح لكل حالة جديدة */
export const DONE: Record<string, string> = {
  waiting: 'سُجّل الحضور، والمريض في الانتظار.',
  with_doctor: 'أُدخل المريض إلى الطبيب.',
  missed: 'سُجّل عدم الحضور.',
  cancelled: 'أُلغي الموعد.',
  scheduled: 'أُعيد الموعد إلى «مجدول».',
}

/** يقسم مواعيد اليوم: المحدد وقتها بترتيبها، ثم «بلا وقت محدد» كما يرتبها الخادم */
export function splitByTime(rows: Appointment[]) {
  return { timed: rows.filter((row) => row.appointment_time !== null), untimed: rows.filter((row) => row.appointment_time === null) }
}

/** التشخيص الحالي ونمطه بتسمية القوائم */
export function useDiagnosisLabel() {
  const label = useLookupLabel()
  return (patient: Appointment['patient']) => diagnosisText(label, patient.diagnosis ?? null)
}

/** لوحة الموعد المشتركة بين التقويم والاستقبال وملف المريض */
export function usePanel() {
  const [panel, setPanel] = useState<Panel | null>(null)
  const open = useCallback((kind: 'details' | 'edit' | 'reschedule', appointment: Appointment) => setPanel({ kind, appointment }), [])
  return { panel, setPanel, open }
}
