import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created } from '../patients/api'
import type { RelapseBody } from './relapseValues'

/*
 * الانتكاسات (5.1): docs/api/relapses.md.
 * المفاتيح تحت ['patients', id]: تُحدَّث وتُمسح مع بقية بيانات المريض، ولا شيء منها خارج ذاكرة الصفحة.
 */

const text = z.string().nullish().transform((value) => value ?? null)
const flag = z.union([z.boolean(), z.number()]).nullish().transform((value) => (value === null || value === undefined ? null : Boolean(value)))
const decimal = z.union([z.number(), z.string()]).nullish().transform((value) => (value === null || value === undefined || value === '' ? null : Number(value)))

export const relapseSchema = z.object({
  id: z.number(),
  onset_date: z.string(),
  assessment_date: text,
  new_symptoms: text,
  objective_signs: text,
  lasted_24h: text,
  pseudo_relapse: text,
  severity: text,
  affected_daily_activities: flag,
  hospitalized: flag,
  treatment_id: z.number().nullish().transform((value) => value ?? null),
  treatment_name: text,
  treatment_start_date: text,
  treatment_stop_date: text,
  treatment_deleted: z.boolean().default(false),
  treatment_response: text,
  sequelae_3m: text,
  improvement_date: text,
  recovery_date: text,
  edss_before: decimal,
  edss_during: decimal,
  mri_done: flag,
  notes: text,
  systems: z.array(z.object({ neuro_system: z.string(), details: text })),
  triggers: z.array(z.object({ trigger_factor: z.string(), details: text })),
  therapies: z.array(z.object({ therapy: z.string(), dose_mg_per_day: decimal, duration_days: decimal, details: text })),
  /** التقييم العصبي المرتبط (السياق «انتكاسة»)، وهل فيه نتائج غير EDSS لا تُعدَّل من هنا */
  assessment_id: z.number().nullish().transform((value) => value ?? null),
  /** تاريخ التقييم العصبي المرتبط نفسه: قد يختلف عن تاريخ تقييم الانتكاسة في بيانات سابقة، ولا يُستبدل إلا إن غُيّر تاريخ التقييم */
  assessment_record_date: text,
  assessment_has_other_findings: z.boolean().default(false),
  /** الارتباط بالتقييم العصبي غير متسق (أكثر من تقييم أو تقييم لمصدر آخر): لا يُعرض تقييم، والحفظ يرفضه الخادم */
  assessment_mismatch: z.boolean().default(false),
  /** بصمة السجل بقوائمه وتقييمه (Relapse::revision): التعديل والحذف يرسلانها */
  revision: z.string(),
})

export type SavedRelapse = z.infer<typeof relapseSchema>

export const relapseKeys = {
  list: (patientId: number) => [...patientKeys.all, patientId, 'relapses'] as const,
}

/** الأحدث بدءاً أولاً، ثم الأحدث تسجيلاً (ترتيب الخادم) */
export async function fetchRelapses(patientId: number): Promise<SavedRelapse[]> {
  return (await getParsed(`/patients/${patientId}/relapses`, z.object({ data: z.array(relapseSchema) }))).data
}

export async function fetchRelapse(patientId: number, relapseId: number): Promise<SavedRelapse> {
  return (await getParsed(`/patients/${patientId}/relapses/${relapseId}`, z.object({ data: relapseSchema }))).data
}

/** محاولة إنشاء مجمّدة: إعادتها بعد انقطاع ترسل المفتاح والجسم نفسيهما، فيعيد الخادم السجل ولا يكرره */
export type RelapseAttempt = Readonly<{ key: string; patientId: number; body: Readonly<RelapseBody> }>

export async function createRelapse(attempt: RelapseAttempt): Promise<Created<SavedRelapse>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/relapses`, { ...attempt.body }, z.object({ data: relapseSchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل ببصمة النسخة التي فُتح عليها */
export async function updateRelapse(patientId: number, relapseId: number, body: Readonly<RelapseBody & { revision: string }>): Promise<SavedRelapse> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/relapses/${relapseId}`, { ...body })
    const parsed = z.object({ data: relapseSchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** حذف مؤرشف (مع تقييمه المرتبط) ببصمة النسخة التي عُرضت في نافذة التأكيد */
export async function deleteRelapse(patientId: number, relapseId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/relapses/${relapseId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}

export const isRelapseChanged = (error: ApiError) => error.kind === 'conflict' && error.reason === 'relapse_changed'
