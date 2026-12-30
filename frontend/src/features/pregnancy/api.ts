import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created } from '../patients/api'
import type { PregnancyBody } from './pregnancyValues'

/*
 * الحمل والحالة الإنجابية (2.3): docs/api/labs-vaccines-pregnancy.md.
 * المفاتيح تحت ['patients', id]: تُحدَّث وتُمسح مع بقية بيانات المريضة، ولا شيء منها خارج ذاكرة الصفحة.
 */

const text = z.string().nullish().transform((value) => value ?? null)
const flag = z.union([z.boolean(), z.number()]).nullish().transform((value) => (value === null || value === undefined ? null : Boolean(value)))

export const pregnancySchema = z.object({
  id: z.number(),
  pregnancy_start_date: text,
  treatment_id: z.number().nullish().transform((value) => value ?? null),
  treatment_name: text,
  treatment_deleted: z.boolean().default(false),
  treatment_stop_date: text,
  exposure_trimester_1: flag,
  exposure_trimester_2: flag,
  exposure_trimester_3: flag,
  outcome: text,
  relapse_12m_postpartum: text,
  treatment_resume_date: text,
  notes: text,
  /** بصمة السجل (Pregnancy::revision): التعديل والحذف يرسلانها */
  revision: z.string(),
})

export type SavedPregnancy = z.infer<typeof pregnancySchema>

export const pregnancyKeys = {
  list: (patientId: number) => [...patientKeys.all, patientId, 'pregnancies'] as const,
}

/** الأحدث بدءاً أولاً (ترتيب الخادم) */
export async function fetchPregnancies(patientId: number): Promise<SavedPregnancy[]> {
  return (await getParsed(`/patients/${patientId}/pregnancies`, z.object({ data: z.array(pregnancySchema) }))).data
}

export async function fetchPregnancy(patientId: number, pregnancyId: number): Promise<SavedPregnancy> {
  return (await getParsed(`/patients/${patientId}/pregnancies/${pregnancyId}`, z.object({ data: pregnancySchema }))).data
}

/** محاولة إنشاء مجمّدة: إعادتها بعد انقطاع ترسل المفتاح والجسم نفسيهما، فيعيد الخادم السجل ولا يكرره */
export type PregnancyAttempt = Readonly<{ key: string; patientId: number; body: Readonly<PregnancyBody> }>

export async function createPregnancy(attempt: PregnancyAttempt): Promise<Created<SavedPregnancy>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/pregnancies`, { ...attempt.body }, z.object({ data: pregnancySchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل ببصمة النسخة التي فُتح عليها */
export async function updatePregnancy(patientId: number, pregnancyId: number, body: Readonly<PregnancyBody & { revision: string }>): Promise<SavedPregnancy> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/pregnancies/${pregnancyId}`, { ...body })
    const parsed = z.object({ data: pregnancySchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** حذف مؤرشف ببصمة النسخة التي عُرضت في نافذة التأكيد (في العنوان: البصمة وحدها) */
export async function deletePregnancy(patientId: number, pregnancyId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/pregnancies/${pregnancyId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}

const statusSchema = z.object({ data: z.object({ reproductive_status: text, reproductive_revision: z.string() }) })
export type SavedStatus = z.infer<typeof statusSchema>['data']

/** الحالة الإنجابية وحدها، ببصمتها كما رآها المستخدم */
export async function saveReproductiveStatus(patientId: number, status: string | null, revision: string): Promise<SavedStatus> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/reproductive-status`, { reproductive_status: status, revision })
    const parsed = statusSchema.safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

export const isPregnancyChanged = (error: ApiError) => error.kind === 'conflict' && error.reason === 'pregnancy_changed'
export const isStatusChanged = (error: ApiError) => error.kind === 'conflict' && error.reason === 'reproductive_status_changed'
