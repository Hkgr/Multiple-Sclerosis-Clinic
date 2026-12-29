import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created, type JsonRequest } from '../patients/api'
import type { UpdateBody } from '../patients/registration/patientValues'
import { assessmentSchema } from '../patients/workspace/api'
import { refreshPatient } from '../patients/workspace/api'

/*
 * الزيارة الطبية (4، docs/api/visits.md): POST واحد يحمل الزيارة وقوائمها وتقييمها العصبي وموعدها القادم،
 * ويكمل موعد اليوم الذي اختاره الطبيب. لا طلبات منفصلة للتقييم أو الموعد، ولا «تم» يدوي.
 */

const text = z.string().nullish()
const number = z.number().nullish()

const appointmentLinkSchema = z.object({
  id: z.number(),
  appointment_date: z.string(),
  appointment_time: text,
  appointment_type: z.string().optional(),
  visit_type: text,
  status: z.string(),
})

export const visitSchema = z.object({
  id: z.number(),
  hospital_id: z.number(),
  visit_date: z.string(),
  visit_type: z.string(),
  doctor_id: number,
  doctor_name: text,
  treatment_id: number,
  adherence: text,
  weight_kg: number,
  employment_status: text,
  smoking_status: text,
  most_bothersome_symptom: text,
  disease_status: text,
  treatment_decision: text,
  treatment_decision_other: text,
  clinical_notes: text,
  answers: z.array(z.object({ question: z.string(), answer: z.string(), notes: text })).default([]),
  symptoms: z.array(z.object({ symptom: z.string(), score: z.number() })).default([]),
  orders: z.array(z.object({ order_type: z.string(), details: text })).default([]),
  referrals: z.array(z.object({ specialty: z.string(), details: text })).default([]),
  assessment: assessmentSchema.nullish(),
  appointment: appointmentLinkSchema.nullish(),
  next_appointment: appointmentLinkSchema.nullish(),
  /** بصمة الزيارة كما هي محفوظة الآن (Visit::revision): التعديل والحذف يرسلانها */
  revision: z.string(),
})

export type Visit = z.infer<typeof visitSchema>

/** سطر في سجل الزيارات (GET /patients/{id}/visits): بلا تفاصيل، فلا يُجلب تفصيل كل زيارة لبناء الجدول */
const visitRowSchema = z.object({
  id: z.number(),
  visit_date: z.string(),
  visit_type: z.string(),
  doctor_id: number,
  doctor_name: text,
  disease_status: text,
  treatment_decision: text,
  edss: number,
})

export type VisitRow = z.infer<typeof visitRowSchema>

const treatmentSchema = z.object({
  id: z.number(),
  medication_name: z.string(),
  dose_regimen: text,
  start_date: text,
  stop_date: text,
  is_current: z.union([z.boolean(), z.number()]).transform(Boolean),
})

export type PatientTreatment = z.infer<typeof treatmentSchema>

/** كل مفتاح يبدأ بـ ['patients', id]: إبطال ملف المريض بعد الحفظ يحدّثها معاً */
export const visitKeys = {
  list: (patientId: number) => [...patientKeys.all, patientId, 'visits', 'list'] as const,
  one: (patientId: number, visitId: number) => [...patientKeys.all, patientId, 'visits', visitId] as const,
  treatments: (patientId: number) => [...patientKeys.all, patientId, 'treatments'] as const,
}

/** علاجات المريض نفسه (الحالي أولاً)، لاختيار العلاج وقت الزيارة */
export async function fetchTreatments(patientId: number): Promise<PatientTreatment[]> {
  return (await getParsed(`/patients/${patientId}/treatments`, z.object({ data: z.array(treatmentSchema) }))).data
}

/** كل زيارات المريض، الأحدث أولاً (والأحدث رقماً أولاً في اليوم نفسه) */
export async function fetchVisits(patientId: number): Promise<VisitRow[]> {
  return (await getParsed(`/patients/${patientId}/visits`, z.object({ data: z.array(visitRowSchema) }))).data
}

export async function fetchVisit(patientId: number, visitId: number): Promise<Visit> {
  return (await getParsed(`/patients/${patientId}/visits/${visitId}`, z.object({ data: visitSchema }))).data
}

/**
 * محاولة حفظ الزيارة: المفتاح والمريض والجسم كما أُرسلت أول مرة، مجمّدة.
 * إعادتها بعد نتيجة غير مؤكدة ترسلها كما هي، فيعيد الخادم الزيارة التي حفظتها ولا يكررها.
 */
export type VisitAttempt = Readonly<{ key: string; patientId: number; body: Readonly<JsonRequest> }>

export async function createVisit(attempt: VisitAttempt): Promise<Created<Visit>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/visits`, { ...attempt.body }, z.object({ data: visitSchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل (PUT) ببصمة النسخة التي فُتح عليها النموذج. لا Idempotency-Key: الإعادة بعد انقطاع تُقرَّر بعد GET */
export async function updateVisit(patientId: number, visitId: number, body: Readonly<UpdateBody>): Promise<Visit> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/visits/${visitId}`, { ...body })
    const parsed = z.object({ data: visitSchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** الحذف ببصمة النسخة التي عُرضت في نافذة التأكيد (في العنوان: البصمة وحدها، لا بيانات مريض) */
export async function deleteVisit(patientId: number, visitId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/visits/${visitId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * بعد الحفظ: ملف المريض كله (['patients', id]: الملخص والرأس والتقييمات وEDSS والزيارات)، وسجل المرضى، والتنبيهات،
 * وكل جداول المواعيد (['appointments']: الاستقبال والتقويم ومواعيد المريض)، فالموعد اكتمل والموعد القادم حُجز.
 * refreshPatient يبطل هذه المفاتيح كلها مرة واحدة: إبطال ثانٍ لـ ['appointments'] يلغي الجلب الجاري ويعيده فقط.
 */
export async function refreshAfterVisit(queryClient: QueryClient, patientId: number) {
  await refreshPatient(queryClient, patientId)
}
