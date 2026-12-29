import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { createParsed, patientKeys, type Created, type JsonRequest } from '../patients/api'
import type { LabBody } from './labValues'

/*
 * التحاليل المخبرية (2.1 و3.3 و5.3): docs/api/labs.md.
 * كل المفاتيح تحت ['patients', id]: refreshPatient بعد الحفظ يحدّث السجل والتفاصيل والملخص وجلسات التسريب والتنبيهات معاً.
 * لا شيء من هذا يُخزَّن خارج ذاكرة الصفحة.
 */

const text = z.string().nullish()
const number = z.number().nullish()

/** القيمة كما يعيدها الخادم: رقم للتحاليل الرقمية، ونص للوصفية والنصية */
const resultSchema = z.object({ code: z.string(), value: z.union([z.number(), z.string()]).nullable() })

const labFields = {
  id: z.number(),
  panel_date: z.string(),
  context: z.string(),
  treatment_id: number,
  infusion_id: number,
  recent_infection: z
    .union([z.boolean(), z.number()])
    .nullish()
    .transform((value) => (value === null || value === undefined ? null : Boolean(value))),
  recent_infection_details: text,
  other_tests: text,
  interpretation: text,
  results: z.array(resultSchema).default([]),
  /** للعرض والرابط فقط. deleted: سجل تاريخي أُرشف بعد الربط */
  treatment: z
    .object({ id: z.number(), medication_name: text, line_number: number, start_date: text, is_current: z.union([z.boolean(), z.number()]).transform(Boolean), deleted: z.boolean().default(false) })
    .nullish(),
  infusion: z.object({ id: z.number(), infusion_date: text, cycle_number: number, deleted: z.boolean().default(false) }).nullish(),
  created_at: text,
  updated_at: text,
}

const listRowSchema = z.object(labFields)
/** التفاصيل تحمل البصمة (LabPanel::revision): التعديل والحذف يرسلانها */
export const labSchema = z.object({ ...labFields, revision: z.string() })

export type LabListRow = z.infer<typeof listRowSchema>
export type Lab = z.infer<typeof labSchema>

export const labKeys = {
  all: (patientId: number) => [...patientKeys.all, patientId, 'labs'] as const,
  list: (patientId: number) => [...patientKeys.all, patientId, 'labs', 'list'] as const,
  one: (patientId: number, labId: number) => [...patientKeys.all, patientId, 'labs', labId] as const,
}

/** كل تحاليل المريض بنتائجها وارتباطاتها، الأحدث أولاً (ترتيب الخادم)، بلا بصمة */
export async function fetchLabs(patientId: number): Promise<LabListRow[]> {
  return (await getParsed(`/patients/${patientId}/labs`, z.object({ data: z.array(listRowSchema) }))).data
}

export async function fetchLab(patientId: number, labId: number): Promise<Lab> {
  return (await getParsed(`/patients/${patientId}/labs/${labId}`, z.object({ data: labSchema }))).data
}

/**
 * محاولة إنشاء تحليل: المفتاح والمريض والجسم كما أُرسلت أول مرة، مجمّدة.
 * إعادتها بعد نتيجة غير مؤكدة ترسلها كما هي، فيعيد الخادم التحليل الذي حفظه ولا يكرره.
 */
export type LabAttempt = Readonly<{ key: string; patientId: number; body: Readonly<LabBody> }>

const asJson = (body: Readonly<LabBody>): JsonRequest => ({ ...body, results: body.results.map((row) => ({ ...row })) })

export async function createLab(attempt: LabAttempt): Promise<Created<Lab>> {
  const { record, replayed } = await createParsed(`/patients/${attempt.patientId}/labs`, asJson(attempt.body), z.object({ data: labSchema }), attempt.key)
  return { record: record.data, replayed }
}

/** تعديل كامل ببصمة النسخة التي فُتحت. لا Idempotency-Key: بعد انقطاع تُقرَّر النتيجة بـ GET */
export async function updateLab(patientId: number, labId: number, body: Readonly<LabBody>): Promise<Lab> {
  try {
    const { data } = await api.put<unknown>(`/patients/${patientId}/labs/${labId}`, asJson(body))
    const parsed = z.object({ data: labSchema }).safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** الحذف (أرشفة) ببصمة التحليل الذي عُرض في نافذة التأكيد (في العنوان: البصمة وحدها) */
export async function deleteLab(patientId: number, labId: number, revision: string): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/labs/${labId}`, { params: { revision } })
  } catch (error) {
    throw toApiError(error)
  }
}
