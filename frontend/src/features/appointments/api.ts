import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { newAttemptKey, patientKeys, type Created } from '../patients/api'

/*
 * المواعيد كما في AppointmentResource (docs/api/visits.md). كل ما يُعرض يُتحقق منه.
 * الهاتف يصل من الخادم ولا تعرضه أي شاشة هنا، فلا يُقرأ أصلاً.
 */

const text = z.string().nullish()
const number = z.number().nullish()

const appointmentSchema = z.object({
  id: z.number(),
  appointment_date: z.string(),
  appointment_time: z.string().nullable(),
  appointment_type: z.string(),
  visit_type: text,
  status: z.string(),
  visit_id: number,
  infusion_id: number,
  notes: text,
  // بصمة النسخة المحفوظة (Appointment::revision): تُرسل مع كل تعديل أو تغيير حالة
  revision: z.string().min(1),
  // لمواعيد التسريب فقط: آخر تسريبة مسجّلة (تاريخ ودورة وجرعة) وتنبيهات الخادم المفتوحة لهذا الموعد
  infusion: z
    .object({ last_date: text, last_cycle: number, last_dose_mg: number, alerts: z.array(z.string()).default([]) })
    .nullish(),
  patient: z.object({
    id: z.number(),
    code: z.string(),
    full_name: z.string(),
    sex: text,
    birth_year: number,
    diagnosis: z.object({ diagnosis: z.string(), diagnosis_other: text, phenotype: text }).nullish(),
    edss: number,
    edss_change: number,
    treatment: text,
  }),
})

export type Appointment = z.infer<typeof appointmentSchema>

/** حالات «لم ينتهِ بعد» كما في Appointment::ACTIVE */
export const ACTIVE_STATUSES = ['scheduled', 'waiting', 'with_doctor'] as const
export const isActive = (status: string) => (ACTIVE_STATUSES as readonly string[]).includes(status)

/** تمّ بزيارة أو تسريبة: لا يُعدَّل ولا تتغير حالته (409 من الخادم) */
export const isDone = (appointment: Appointment) => Boolean(appointment.visit_id || appointment.infusion_id) || appointment.status === 'completed'

/** أطول فترة يقبلها GET /appointments: الفرق بين from وto بالأيام (AppointmentController::MAX_DAYS) */
export const MAX_RANGE_DAYS = 62

/** فلاتر يدعمها الخادم. بلا from وto وpatient_id = اليوم بتوقيت دمشق */
export type AppointmentQuery = {
  from?: string
  to?: string
  patient_id?: number
  type?: string
  status?: string
}

/*
 * كل مفاتيح المواعيد تبدأ بـ ['appointments']: إبطاله بعد أي حجز أو تغيير يحدّث التقويم والاستقبال
 * ولوحة التحكم معاً. مواعيد المريض مفتاحها بمعرّفه، فلا تظهر مواعيد مريض في ملف آخر.
 */
export const appointmentKeys = {
  all: ['appointments'] as const,
  query: (query: AppointmentQuery) => ['appointments', 'query', query] as const,
  /** الاستقبال: مواعيد اليوم كما يحدده الخادم */
  today: ['appointments', 'reception'] as const,
  patient: (id: number) => ['appointments', 'patient', id] as const,
}

const listSchema = z.object({ data: z.array(appointmentSchema) })
const oneSchema = z.object({ data: appointmentSchema })

export async function fetchAppointments(query: AppointmentQuery = {}): Promise<Appointment[]> {
  const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== ''))
  return (await getParsed('/appointments', listSchema, { params })).data
}

/** الحجز والتعديل: الحقول كما يقبلها AppointmentRequest. التعديل يرسلها كلها (null للفارغ) ولا يرسل المريض */
export type AppointmentBody = {
  appointment_type: string
  appointment_date: string
  appointment_time: string | null
  visit_type: string | null
  notes: string | null
}

async function send(method: 'post' | 'put', url: string, body: object): Promise<Appointment> {
  try {
    const response = await api[method]<unknown>(url, body)
    const parsed = oneSchema.safeParse(response.data)
    // جواب غير مفهوم بعد إرسال الطلب: ربما حُفظ، فيُعامل كنتيجة غير مؤكدة
    if (!parsed.success) throw new ApiError('invalid-response', response.status)
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * محاولة حجز: المفتاح والمريض والجسم كما أُرسلت أول مرة، مجمّدة. إعادتها بعد نتيجة غير مؤكدة ترسلها كما هي
 * (لا قيم النموذج الحالية)، فيعيد الخادم الموعد الذي حفظته إن كانت قد وصلت (Idempotent-Replayed)، أو يحفظها الآن مرة واحدة.
 */
export type BookingAttempt = Readonly<{ key: string; patientId: number; body: Readonly<AppointmentBody> }>

export function newBookingAttempt(patientId: number, body: AppointmentBody): BookingAttempt {
  return Object.freeze({ key: newAttemptKey(), patientId, body: Object.freeze({ ...body }) })
}

export async function createAppointment(attempt: BookingAttempt): Promise<Created<Appointment>> {
  try {
    const response = await api.post<unknown>('/appointments', { patient_id: attempt.patientId, ...attempt.body }, { headers: { 'Idempotency-Key': attempt.key } })
    const parsed = oneSchema.safeParse(response.data)
    // 201 بجواب غير مفهوم: ربما حُفظ، فيُعامل كنتيجة غير مؤكدة
    if (response.status !== 201 || !parsed.success) throw new ApiError('invalid-response', response.status)
    return { record: parsed.data.data, replayed: response.headers['idempotent-replayed'] === 'true' }
  } catch (error) {
    throw toApiError(error)
  }
}

/** التعديل وتغيير الحالة يحملان بصمة النسخة التي رآها المستخدم: نسخة تغيّرت بعدها تُرفض (409 appointment_changed) */
export const updateAppointment = (id: number, body: AppointmentBody, revision: string) => send('put', `/appointments/${id}`, { ...body, revision })
export const changeStatus = (id: number, status: string, revision: string) => send('put', `/appointments/${id}/status`, { status, revision })

/** تغيّر الموعد من محطة أخرى منذ أن عُرض (لا: أكملته زيارة، فذلك appointment_done) */
export const isStale = (error: unknown) => {
  const apiError = toApiError(error)
  return apiError.kind === 'conflict' && apiError.reason === 'appointment_changed'
}

/** آخر نسخة محفوظة من موعد، بطلب جديد. null: لم يعد موجوداً (حُذف مريضه) */
export async function fetchLatest(appointment: Pick<Appointment, 'id' | 'patient'>): Promise<Appointment | null> {
  const rows = await fetchAppointments({ patient_id: appointment.patient.id })
  return rows.find((row) => row.id === appointment.id) ?? null
}

/** مواعيد نشطة للمريض من النوع نفسه في اليوم نفسه: ما يمنع حجزاً رُفض كمكرر */
export async function activeOn(patientId: number, type: string, date: string): Promise<Appointment[]> {
  const rows = await fetchAppointments({ patient_id: patientId, from: date, to: date, type })
  return rows.filter((row) => isActive(row.status))
}

/** بعد أي حجز أو تغيير: كل جداول المواعيد، وملخص المريض (الموعد القادم في الرأس)، والتنبيهات */
export async function refreshAfterChange(queryClient: QueryClient, patientId: number) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
    queryClient.invalidateQueries({ queryKey: [...patientKeys.all, patientId, 'summary'] }),
    queryClient.invalidateQueries({ queryKey: ['alerts'] }),
  ])
}
