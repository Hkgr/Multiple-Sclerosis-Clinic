import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { patientKeys } from '../patients/api'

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

export const createAppointment = (patientId: number, body: AppointmentBody) => send('post', '/appointments', { patient_id: patientId, ...body })
export const updateAppointment = (id: number, body: AppointmentBody) => send('put', `/appointments/${id}`, body)
export const changeStatus = (id: number, status: string) => send('put', `/appointments/${id}/status`, { status })

/**
 * لا يوجد Idempotency-Key للمواعيد. بعد نتيجة غير مؤكدة (انقطاع، 5xx، جواب غير مفهوم) يُبحث عن الموعد
 * بطلب جديد قبل أي إعادة: موعد نشط للمريض من النوع نفسه في اليوم نفسه هو ما حُفظ.
 */
export async function findSaved(patientId: number, type: string, date: string): Promise<Appointment | null> {
  const rows = await fetchAppointments({ patient_id: patientId, from: date, to: date, type })
  return rows.find((row) => isActive(row.status)) ?? null
}

/** بعد أي حجز أو تغيير: كل جداول المواعيد، وملخص المريض (الموعد القادم في الرأس)، والتنبيهات */
export async function refreshAfterChange(queryClient: QueryClient, patientId: number) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
    queryClient.invalidateQueries({ queryKey: [...patientKeys.all, patientId, 'summary'] }),
    queryClient.invalidateQueries({ queryKey: ['alerts'] }),
  ])
}
