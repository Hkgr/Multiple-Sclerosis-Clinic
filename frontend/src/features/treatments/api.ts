import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created, type JsonRequest } from '../patients/api'
import { refreshPatient } from '../patients/workspace/api'

/*
 * العلاج الدوائي (3.1) وملف Rituximab (3.2): docs/api/treatments.md.
 * قائمة العلاجات الكاملة مصدر واحد لتبويب العلاجات ولاختيار العلاج في نموذج الزيارة (المفتاح نفسه بالمخطط نفسه)،
 * فلا تتشارك استجابة مختصرة وأخرى كاملة مفتاحاً واحداً.
 */

const text = z.string().nullish()
const number = z.number().nullish()

export const rituximabSchema = z.object({
  target_disease: z.string(),
  previous_treatment_id: number,
  /** اسم العلاج السابق للعرض، ولو حُذف */
  previous_treatment_name: text,
  weight_at_start_kg: number,
  start_reason: text,
  initial_regimen: text,
  initial_regimen_other: text,
  hbv_prophylaxis: text,
})

export const treatmentSchema = z.object({
  id: z.number(),
  medication_id: z.number(),
  medication_other: text,
  medication_name: z.string(),
  line_number: number,
  dose_regimen: text,
  start_date: text,
  drug_source: text,
  start_reason: text,
  relapses_1y_before: number,
  relapses_2y_before: number,
  edss_at_start: number,
  gd_lesions_before: text,
  adherence: text,
  effectiveness: text,
  main_side_effect: text,
  is_current: z.union([z.boolean(), z.number()]).transform(Boolean),
  stop_date: text,
  stop_reason: text,
  switch_type: text,
  notes: text,
  rituximab: rituximabSchema.nullish(),
  /** التسريبات القائمة: أكثر من صفر = الحذف مرفوض */
  infusions_count: z.number().default(0),
  /** سُجّلت له تسريبة يوماً، ولو حُذفت: الخادم لا يقبل تغيير دوائه */
  medication_locked: z.boolean().default(false),
  /** بصمة النسخة المحفوظة الآن (Treatment::revision): التعديل والإيقاف والحذف ترسلها */
  revision: z.string(),
})

export type Treatment = z.infer<typeof treatmentSchema>
export type RituximabProfile = z.infer<typeof rituximabSchema>

/** كل مفتاح يبدأ بـ ['patients', id]: إبطال ملف المريض بعد الحفظ يحدّثها معاً */
export const treatmentKeys = {
  all: (patientId: number) => [...patientKeys.all, patientId, 'treatments'] as const,
  list: (patientId: number) => [...patientKeys.all, patientId, 'treatments', 'list'] as const,
  one: (patientId: number, treatmentId: number) => [...patientKeys.all, patientId, 'treatments', treatmentId] as const,
}

/** كل علاجات المريض غير المحذوفة، الحالي أولاً ثم الأحدث بدءاً (ترتيب الخادم) */
export async function fetchTreatments(patientId: number): Promise<Treatment[]> {
  return (await getParsed(`/patients/${patientId}/treatments`, z.object({ data: z.array(treatmentSchema) }))).data
}

export async function fetchTreatment(patientId: number, treatmentId: number): Promise<Treatment> {
  return (await getParsed(`/patients/${patientId}/treatments/${treatmentId}`, z.object({ data: treatmentSchema }))).data
}

/**
 * محاولة إنشاء علاج: المفتاح والمريض والجسم كما أُرسلت أول مرة، مجمّدة.
 * إعادتها بعد نتيجة غير مؤكدة ترسلها كما هي، فيعيد الخادم العلاج الذي حفظتها ولا يكرره.
 */
export type TreatmentAttempt = Readonly<{ key: string; patientId: number; body: Readonly<JsonRequest> }>

export async function createTreatment(attempt: TreatmentAttempt): Promise<Created<Treatment>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/treatments`, { ...attempt.body }, z.object({ data: treatmentSchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل (ومنه الإيقاف) ببصمة النسخة التي فُتح عليها. لا Idempotency-Key: الإعادة بعد انقطاع تُقرَّر بعد GET */
export async function updateTreatment(patientId: number, treatmentId: number, body: Readonly<JsonRequest>): Promise<Treatment> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/treatments/${treatmentId}`, { ...body })
    const parsed = z.object({ data: treatmentSchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** الحذف ببصمة النسخة التي عُرضت في نافذة التأكيد (في العنوان: البصمة وحدها، لا بيانات مريض) */
export async function deleteTreatment(patientId: number, treatmentId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/treatments/${treatmentId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * بعد أي كتابة على العلاج: ملف المريض كله (['patients', id]: الملخص والرأس والعلاج الحالي والعلاجات وخيارات الزيارة)،
 * وسجل المرضى، والتنبيهات (إيقاف Rituximab مع تسريب قادم)، وجداول المواعيد (الاستقبال يعرض العلاج). مرة واحدة.
 */
export async function refreshAfterTreatment(queryClient: QueryClient, patientId: number) {
  await refreshPatient(queryClient, patientId)
}
