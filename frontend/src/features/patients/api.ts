import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { toAsciiDigits } from '../../lib/digits'
import { getParsed } from '../../lib/request'

export const patientKeys = { all: ['patients'] as const }
export const assessmentKeys = { patient: (id: number) => ['patients', id, 'assessments'] as const }

/** ما تحتاجه الواجهة من PatientResource بعد التسجيل. الطلب يرسل diagnosis، والرد يرجع diagnoses[] */
const savedPatientSchema = z.object({
  data: z.object({ id: z.number(), code: z.string(), full_name: z.string() }),
})
export type SavedPatient = z.infer<typeof savedPatientSchema>['data']

const listSchema = z.object({
  data: z.array(z.object({ id: z.number(), code: z.string(), full_name: z.string(), national_id: z.string() })),
})

const assessmentSchema = z.object({ id: z.number(), context: z.string(), assessment_date: z.string() })
const savedAssessmentSchema = z.object({ data: assessmentSchema })
const assessmentsSchema = z.object({ data: z.array(assessmentSchema) })

/** JSON الطلب كما يُرسل: لا undefined ولا null للحقول الفارغة (تُحذف) */
export type JsonBody = { [key: string]: JsonValue }
type JsonValue = string | number | boolean | JsonBody | JsonValue[]

async function postParsed<S extends z.ZodType>(url: string, body: JsonBody, schema: S): Promise<z.output<S>> {
  try {
    const response = await api.post<unknown>(url, body)
    const parsed = schema.safeParse(response.data)
    // 201 بجواب غير مفهوم: الحفظ ربما تم، فيُعامل كحفظ غير مؤكد
    if (response.status !== 201 || !parsed.success) throw new ApiError('invalid-response', response.status)
    return parsed.data
  } catch (error) {
    throw toApiError(error)
  }
}

/** طلب واحد: البيانات الأساسية والتشخيص وتاريخ المرض معاً */
export async function createPatient(body: JsonBody): Promise<SavedPatient> {
  return (await postParsed('/patients', body, savedPatientSchema)).data
}

/**
 * للتحقق بعد حفظ غير مؤكد. البحث بالبادئة لا يثبت التطابق،
 * لذلك نقارن الرقم الوطني كاملاً بعد توحيد الأرقام.
 */
export async function findPatientByNationalId(nationalId: string): Promise<SavedPatient | null> {
  const wanted = toAsciiDigits(nationalId).trim()
  const { data } = await getParsed('/patients', listSchema, { params: { search: wanted, per_page: 100 } })
  const match = data.find((patient) => toAsciiDigits(patient.national_id).trim() === wanted)
  return match ? { id: match.id, code: match.code, full_name: match.full_name } : null
}

export async function createAssessment(patientId: number, body: JsonBody) {
  return (await postParsed(`/patients/${patientId}/assessments`, body, savedAssessmentSchema)).data
}

export async function fetchAssessments(patientId: number) {
  return (await getParsed(`/patients/${patientId}/assessments`, assessmentsSchema)).data
}

/** حفظ غير مؤكد: انقطع الاتصال بعد الإرسال، أو خطأ خادم قد يحدث بعد الحفظ، أو جواب غير مفهوم */
export function isUncertain(error: unknown) {
  const { kind } = toApiError(error)
  return kind === 'network' || kind === 'server' || kind === 'invalid-response' || kind === 'unknown'
}
