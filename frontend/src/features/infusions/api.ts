import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created } from '../patients/api'
import { assessmentSchema } from '../patients/workspace/api'
import type { InfusionBody } from './infusionValues'

/*
 * جلسات تسريب Rituximab (3.3): docs/api/treatments.md.
 * كل المفاتيح تحت ['patients', id]: refreshPatient بعد الحفظ يحدّث القائمة والتفاصيل والعلاج والملخص والتقييمات معاً.
 * لا شيء من هذا يُخزَّن خارج ذاكرة الصفحة.
 */

const text = z.string().nullish()
const number = z.number().nullish()
/** نعم/لا كما يعيدها الخادم: null = لم يُسجّل، ولا يُقرأ غيابه «لا» */
const flag = z
  .union([z.boolean(), z.number()])
  .nullish()
  .transform((value) => (value === null || value === undefined ? null : Boolean(value)))
const decimal = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((value) => (value === null || value === undefined || value === '' ? null : Number(value)))

const appointmentRefSchema = z.object({ id: z.number(), appointment_date: z.string(), appointment_time: z.string().nullish(), status: z.string() })

const listRowSchema = z.object({
  id: z.number(),
  treatment_id: z.number(),
  infusion_date: z.string(),
  cycle_number: number,
  dose_mg: number,
  timing: text,
  delay_days: number,
  dose_completed: flag,
  had_reaction: flag,
  reaction_severity: text,
  next_dose_decision: text,
  edss: decimal,
})

export const infusionSchema = z.object({
  id: z.number(),
  treatment_id: z.number(),
  infusion_date: z.string(),
  cycle_number: number,
  dose_mg: number,
  timing: text,
  delay_days: number,
  clinical_response: text,
  disease_activity_since_last: flag,
  relapse_since_last: flag,
  new_mri_activity: text,
  infection_screen: text,
  recent_infection: flag,
  dose_completed: flag,
  incomplete_reason: text,
  had_reaction: flag,
  reaction_severity: text,
  was_stopped: flag,
  was_resumed: flag,
  post_infusion_effects: flag,
  post_infusion_effects_details: text,
  next_dose_decision: text,
  postpone_stop_reason: text,
  notes: text,
  premedications: z.array(z.object({ premedication: z.string(), details: text })).default([]),
  reactions: z.array(z.object({ reaction: z.string(), details: text })).default([]),
  actions: z.array(z.object({ action: z.string() })).default([]),
  assessment: assessmentSchema.nullish(),
  next_appointment: appointmentRefSchema.nullish(),
  /** الموعد الذي أكملته الجلسة: للقراءة فقط، التعديل لا يغيّره */
  appointment: appointmentRefSchema.nullish(),
  /** العلاج كما هو الآن: حالته وإيقافه للمراجعة */
  treatment: z
    .object({
      id: z.number(),
      line_number: number,
      is_current: z.union([z.boolean(), z.number()]).transform(Boolean),
      stop_reason: text,
      medication_name: text,
      start_date: text,
      stop_date: text,
    })
    .nullish(),
  lab_panel_id: number,
  lab_results: z.array(z.object({ code: z.string(), value: decimal })).default([]),
  /** أكثر من تحليل ليوم الجلسة: لا قيم تُعرض ولا تُعدَّل من النموذج (الخادم يرفض تعديلها 422) */
  day_labs_ambiguous: z.boolean().default(false),
  /** كل التحاليل المرتبطة بالجلسة (infusion_id)، للعرض والروابط فقط */
  linked_labs: z.array(z.object({ id: z.number(), panel_date: z.string() })).default([]),
  /** بصمة الجلسة وكل ما يرتبط بها (Infusion::revision): التعديل والحذف يرسلانها */
  revision: z.string(),
})

export type Infusion = z.infer<typeof infusionSchema>
export type InfusionListRow = z.infer<typeof listRowSchema>

export const infusionKeys = {
  all: (patientId: number) => [...patientKeys.all, patientId, 'infusions'] as const,
  list: (patientId: number) => [...patientKeys.all, patientId, 'infusions', 'list'] as const,
  one: (patientId: number, infusionId: number) => [...patientKeys.all, patientId, 'infusions', infusionId] as const,
}

/** كل جلسات المريض، الأحدث أولاً (ترتيب الخادم)، بقيم الجدول فقط */
export async function fetchInfusions(patientId: number): Promise<InfusionListRow[]> {
  return (await getParsed(`/patients/${patientId}/infusions`, z.object({ data: z.array(listRowSchema) }))).data
}

export async function fetchInfusion(patientId: number, infusionId: number): Promise<Infusion> {
  return (await getParsed(`/patients/${patientId}/infusions/${infusionId}`, z.object({ data: infusionSchema }))).data
}

/**
 * محاولة إنشاء جلسة: المفتاح والمريض والجسم كما أُرسلت أول مرة، مجمّدة.
 * إعادتها بعد نتيجة غير مؤكدة ترسلها كما هي، فيعيد الخادم الجلسة التي حفظتها ولا يكررها (ولا موعدها ولا تحاليلها).
 */
export type InfusionAttempt = Readonly<{ key: string; patientId: number; body: Readonly<InfusionBody> }>

export async function createInfusion(attempt: InfusionAttempt): Promise<Created<Infusion>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/infusions`, { ...attempt.body }, z.object({ data: infusionSchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل ببصمة النسخة التي فُتحت. لا Idempotency-Key: بعد انقطاع تُقرَّر النتيجة بـ GET */
export async function updateInfusion(patientId: number, infusionId: number, body: Readonly<InfusionBody>): Promise<Infusion> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/infusions/${infusionId}`, { ...body })
    const parsed = z.object({ data: infusionSchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** الحذف ببصمة الجلسة التي عُرضت في نافذة التأكيد (في العنوان: البصمة وحدها) */
export async function deleteInfusion(patientId: number, infusionId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/infusions/${infusionId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}
