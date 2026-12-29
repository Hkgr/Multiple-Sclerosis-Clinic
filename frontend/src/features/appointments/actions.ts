import { toApiError } from '../../lib/apiError'
import { localizeServerMessage } from '../../lib/serverMessages'
import { isDone, type Appointment } from './api'

/*
 * ما يُعرض من تغييرات الحالة لكل موعد، حسب يومه وحالته، كما يقبلها الخادم (docs/api/visits.md):
 * الموعد القادم: مجدول أو ملغى فقط. «تم» لا تُضبط من هنا أبداً: تأتي من حفظ الزيارة أو التسريبة.
 * الإظهار فقط؛ الخادم يتحقق ويرفض ما لا يصح (409 للموعد الذي تم، 422 لغير ذلك).
 */

export type Confirm = { title: string; body: string; confirmLabel: string }

export type StatusAction = {
  status: string
  label: string
  /** الإجراء الأساسي يظهر زراً مباشراً في الصف، والباقي في «المزيد» */
  primary?: boolean
  danger?: boolean
  confirm?: Confirm
}

const ARRIVE: StatusAction = { status: 'waiting', label: 'تسجيل الحضور', primary: true }
const TO_DOCTOR: StatusAction = { status: 'with_doctor', label: 'إدخال إلى الطبيب', primary: true }
const BACK_TO_WAITING: StatusAction = { status: 'waiting', label: 'إعادة إلى الانتظار', primary: true }
const RESTORE: StatusAction = { status: 'scheduled', label: 'استعادة الموعد', primary: true }
const MISSED: StatusAction = {
  status: 'missed',
  label: 'تسجيل عدم الحضور',
  confirm: { title: 'تسجيل عدم الحضور؟', body: 'سيُسجَّل أن المريض لم يحضر هذا الموعد.', confirmLabel: 'تسجيل عدم الحضور' },
}
export const CANCEL: StatusAction = {
  status: 'cancelled',
  label: 'إلغاء الموعد',
  danger: true,
  confirm: { title: 'إلغاء الموعد؟', body: 'يبقى الموعد في السجل بحالة «ملغى»، ولا يُحذف.', confirmLabel: 'إلغاء الموعد' },
}

export function statusActions(appointment: Appointment, today: string): StatusAction[] {
  if (isDone(appointment)) return []
  const { status, appointment_date: day } = appointment

  if (day > today) {
    if (status === 'scheduled') return [CANCEL]
    if (status === 'cancelled') return [RESTORE]
    return []
  }
  if (day === today) {
    if (status === 'scheduled') return [ARRIVE, MISSED, CANCEL]
    if (status === 'waiting') return [TO_DOCTOR, CANCEL]
    if (status === 'with_doctor') return [BACK_TO_WAITING]
    if (status === 'missed') return [{ ...ARRIVE, label: 'تسجيل الحضور (متأخراً)' }]
    return []
  }
  // يوم مضى: ما بقي مفتوحاً يُغلق
  if (status === 'scheduled') return [{ ...MISSED, primary: true }, CANCEL]
  if (status === 'waiting' || status === 'with_doctor') return [CANCEL]
  return []
}

/** بدء زيارة من الاستقبال: موعد متابعة اليوم والمريض عند الطبيب، لم يكتمل. التسريب لا يُكمَل بزيارة */
export const canStartVisit = (appointment: Appointment, today: string) =>
  appointment.appointment_type === 'follow_up' && appointment.status === 'with_doctor' && appointment.appointment_date === today && !isDone(appointment)

/** ما يُمرَّر مع رابط بدء الزيارة: الموعد كما عُرض (ببصمته)، دون بيانات المريض */
export const visitStart = (appointment: Appointment) => ({
  id: appointment.id,
  revision: appointment.revision,
  appointment_date: appointment.appointment_date,
  appointment_time: appointment.appointment_time,
  appointment_type: appointment.appointment_type,
  visit_type: appointment.visit_type ?? null,
  status: appointment.status,
})

/** تسجيل تسريبة من الاستقبال: موعد تسريب اليوم والمريض حاضر (في الانتظار أو عند الطبيب)، لم يكتمل ولم يُربط بجلسة */
export const canStartInfusion = (appointment: Appointment, today: string) =>
  appointment.appointment_type === 'infusion' && ['waiting', 'with_doctor'].includes(appointment.status) && appointment.appointment_date === today && !isDone(appointment)

/** ما يُمرَّر مع رابط تسجيل التسريبة (حالة التنقل): معرّف الموعد وبصمته كما عُرضا، دون بيانات المريض */
export const infusionStart = (appointment: Appointment) => ({ id: appointment.id, revision: appointment.revision })

/** التعديل وإعادة الجدولة: لكل موعد لم يتم بزيارة أو تسريبة */
export const canEdit = (appointment: Appointment) => !isDone(appointment)

const FIELD_LABELS: Record<string, string> = {
  patient_id: 'المريض',
  appointment_type: 'نوع الموعد',
  visit_type: 'نوع الزيارة',
  appointment_date: 'تاريخ الموعد',
  appointment_time: 'وقت الموعد',
  notes: 'ملاحظات',
  status: 'الحالة',
}

export const fieldLabel = (key: string) => FIELD_LABELS[key] ?? null

/** رسالة عربية لرفض طلب موعد، دون نص تقني من الخادم */
export function appointmentError(error: unknown): string {
  const apiError = toApiError(error)
  if (apiError.kind === 'conflict' && apiError.reason === 'appointment_changed') {
    return 'تغيّر هذا الموعد من محطة أخرى بعد أن عرضته، فلم يُنفَّذ ما طلبته. عُرضت آخر حالة له، فراجعها قبل أي إجراء.'
  }
  if (apiError.kind === 'conflict') return 'سُجّلت زيارة أو تسريبة لهذا الموعد، فلم يعد قابلاً للتغيير. عُرضت آخر حالة له.'
  if (apiError.kind === 'forbidden') return 'حسابك لا يملك صلاحية إدارة المواعيد.'
  if (apiError.status === 404) return 'لم يعد هذا الموعد أو مريضه موجوداً. عُرضت آخر البيانات.'
  if (apiError.kind === 'validation') {
    const [key, messages] = Object.entries(apiError.fieldErrors)[0] ?? []
    if (key && messages?.[0]) return localizeServerMessage(messages[0], key, fieldLabel(key))
  }
  return apiError.message
}

/** تأكيد فُتح على نسخة تغيّرت بعده: لا يُنفَّذ، ويُعرض ما صار إليه الموعد */
export function staleConfirmation(status: string, label: (group: string, code: string) => string | null) {
  return `تغيّر هذا الموعد من محطة أخرى بعد فتح هذا التأكيد، وحالته الآن «${label('appointment_status', status) ?? status}». لم يُنفَّذ شيء. أغلق التأكيد وراجع الموعد قبل أي إجراء.`
}
