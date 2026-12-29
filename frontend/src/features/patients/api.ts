import type { AxiosProgressEvent } from 'axios'
import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'

export const patientKeys = { all: ['patients'] as const }
export const assessmentKeys = { patient: (id: number) => ['patients', id, 'assessments'] as const }
export const attachmentKeys = { patient: (id: number) => ['patients', id, 'attachments'] as const }

/** ما تحتاجه الواجهة من PatientResource بعد التسجيل. الطلب يرسل diagnosis، والرد يرجع diagnoses[] */
const savedPatientSchema = z.object({
  data: z.object({ id: z.number(), code: z.string(), full_name: z.string(), research_consent: z.boolean().nullable().optional() }),
})
export type SavedPatient = z.infer<typeof savedPatientSchema>['data']

const assessmentSchema = z.object({ id: z.number(), context: z.string(), assessment_date: z.string() })
const savedAssessmentSchema = z.object({ data: assessmentSchema })

const attachmentSchema = z.object({
  id: z.number(),
  category: z.string(),
  original_name: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  created_at: z.string().nullable(),
  created_by: z.object({ id: z.number(), name: z.string() }).nullable(),
})
export type Attachment = z.infer<typeof attachmentSchema>

/** JSON الطلب كما يُرسل: لا undefined ولا null للحقول الفارغة (تُحذف) */
export type JsonBody = { [key: string]: JsonValue }
type JsonValue = string | number | boolean | JsonBody | JsonValue[]
/** جسم فيه null صريح حين يكون له معنى في العقد (الزيارة المستقلة: appointment_id: null، أو rituximab: null، أو تفاصيل سطر في قائمة)، لا لحقل تُرك فارغاً */
export type JsonRequest = { [key: string]: JsonValue | JsonRequest | JsonRequest[] | null }

/** نتيجة طلب إنشاء: replayed = الخادم وجد المحاولة نفسها محفوظة من قبل وأعادها */
export type Created<T> = { record: T; replayed: boolean }

/**
 * مفتاح محاولة الحفظ (Idempotency-Key). يبقى ثابتاً لإعادة المحاولة نفسها بعد انقطاع الاتصال،
 * فيعيد الخادم السجل المحفوظ بدل إنشاء نسخة ثانية. لا يحمل أي بيانات عن المريض.
 */
export function newAttemptKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function createParsed<S extends z.ZodType>(
  url: string,
  body: JsonRequest | FormData,
  schema: S,
  key: string,
  onUploadProgress?: (event: AxiosProgressEvent) => void,
): Promise<Created<z.output<S>>> {
  try {
    const response = await api.post<unknown>(url, body, { headers: { 'Idempotency-Key': key }, onUploadProgress })
    const parsed = schema.safeParse(response.data)
    // 201 بجواب غير مفهوم: الحفظ ربما تم، فيُعامل كحفظ غير مؤكد
    if (response.status !== 201 || !parsed.success) throw new ApiError('invalid-response', response.status)
    return { record: parsed.data, replayed: response.headers['idempotent-replayed'] === 'true' }
  } catch (error) {
    throw toApiError(error)
  }
}

/** طلب واحد: البيانات الأساسية والتشخيص وتاريخ المرض والفحوص معاً */
export async function createPatient(body: JsonBody, key: string): Promise<Created<SavedPatient>> {
  const { record, replayed } = await createParsed('/patients', body, savedPatientSchema, key)
  return { record: record.data, replayed }
}

export async function createAssessment(patientId: number, body: JsonBody, key: string) {
  const { record, replayed } = await createParsed(`/patients/${patientId}/assessments`, body, savedAssessmentSchema, key)
  return { record: record.data, replayed }
}

/* ───────────── المرفقات ───────────── */

export async function uploadAttachment(
  patientId: number,
  upload: { file: File; category: string },
  key: string,
  onProgress?: (percent: number) => void,
): Promise<Created<Attachment>> {
  const form = new FormData()
  form.append('category', upload.category)
  form.append('file', upload.file)
  const { record, replayed } = await createParsed(`/patients/${patientId}/attachments`, form, z.object({ data: attachmentSchema }), key, (event) => {
    if (event.total) onProgress?.(Math.round((event.loaded / event.total) * 100))
  })
  return { record: record.data, replayed }
}

export async function fetchAttachments(patientId: number, category?: string): Promise<Attachment[]> {
  const body = await getParsed(`/patients/${patientId}/attachments`, z.object({ data: z.array(attachmentSchema) }), {
    params: category ? { category } : undefined,
  })
  return body.data
}

export async function deleteAttachment(patientId: number, attachmentId: number): Promise<void> {
  try {
    await api.delete(`/patients/${patientId}/attachments/${attachmentId}`)
  } catch (error) {
    throw toApiError(error)
  }
}

/** الملف يُنزَّل بالجلسة نفسها ثم يُحفظ من المتصفح: لا رابط عام ولا اسم مريض في أي عنوان */
export async function downloadAttachment(patientId: number, attachment: Attachment): Promise<void> {
  try {
    const { data } = await api.get<Blob>(`/patients/${patientId}/attachments/${attachment.id}/file`, { responseType: 'blob' })
    const url = URL.createObjectURL(data)
    const link = document.createElement('a')
    link.href = url
    link.download = attachment.original_name
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) {
    throw toApiError(error)
  }
}

/** حفظ غير مؤكد: انقطع الاتصال بعد الإرسال، أو خطأ خادم، أو جواب غير مفهوم */
export function isUncertain(error: unknown) {
  const { kind } = toApiError(error)
  return kind === 'network' || kind === 'server' || kind === 'invalid-response' || kind === 'unknown'
}
