import { z } from 'zod'
import { api } from '../../../lib/api'
import { ApiError, toApiError } from '../../../lib/apiError'
import { getParsed } from '../../../lib/request'
import { patientKeys } from '../api'
import type { UpdateBody } from '../registration/patientValues'

/* الأشكال كما في PatientListResource وPatientResource. ما لا تعرضه الواجهة لا يُتحقق منه. */

const text = z.string().nullish()
const number = z.number().nullish()
const flag = z.boolean().nullish()

const listDiagnosisSchema = z.object({ diagnosis: z.string(), diagnosis_other: text, phenotype: text })

const listPatientSchema = z.object({
  id: z.number(),
  code: z.string(),
  full_name: z.string(),
  // القائمة لا تحمل الرقم الوطني كاملاً: آخر 3 محارف فقط، أو null للرقم القصير
  national_id_tail: text,
  sex: z.string(),
  birth_year: number,
  hospital_id: z.number(),
  follow_up_status: text,
  registration_date: z.string(),
  registration_date_precision: z.string().default('day'),
  diagnosis: listDiagnosisSchema.nullable(),
  is_deleted: z.boolean().default(false),
})

const patientsPageSchema = z.object({
  data: z.array(listPatientSchema),
  meta: z.object({ current_page: z.number(), last_page: z.number(), per_page: z.number(), total: z.number() }),
})

export type ListPatient = z.infer<typeof listPatientSchema>
export type PatientsPage = z.infer<typeof patientsPageSchema>
export type DiagnosisSummary = z.infer<typeof listDiagnosisSchema>

/** حالة القائمة: في ذاكرة الصفحة فقط، لا في الرابط ولا في التخزين الدائم */
export type PatientFilters = {
  search: string
  hospital_id: string
  diagnosis: string
  follow_up_status: string
  deleted: boolean
  page: number
}

export const EMPTY_FILTERS: PatientFilters = { search: '', hospital_id: '', diagnosis: '', follow_up_status: '', deleted: false, page: 1 }

export const PER_PAGE = 25

/* ───────────── أعمدة الجدول ───────────── */

/** الأعمدة التي يمكن إخفاؤها، بالمفاتيح نفسها في الخادم (PatientExport::COLUMNS). عمود المريض ثابت */
export const COLUMNS = [
  { key: 'sex_age', label: 'الجنس والعمر' },
  { key: 'diagnosis', label: 'التشخيص' },
  { key: 'hospital', label: 'المستشفى' },
  { key: 'registered', label: 'تاريخ التسجيل' },
  { key: 'follow_up', label: 'المتابعة' },
] as const

export type ColumnKey = (typeof COLUMNS)[number]['key']
export const ALL_COLUMNS: ColumnKey[] = COLUMNS.map((column) => column.key)

export const recordKeys = {
  list: (filters: PatientFilters) => [...patientKeys.all, 'list', filters] as const,
  /** حالة القائمة نفسها: تُمسح مع بقية الكاش عند تسجيل الدخول أو الخروج */
  listState: [...patientKeys.all, 'list-state'] as const,
  /** الأعمدة الظاهرة: تفضيل عرض في ذاكرة الصفحة، يُمسح مع الكاش كذلك */
  columns: [...patientKeys.all, 'list-columns'] as const,
  patient: (id: number) => [...patientKeys.all, id] as const,
  card: (id: number) => [...patientKeys.all, id, 'card'] as const,
}

function filterParams(filters: PatientFilters) {
  const search = filters.search.trim()
  return {
    ...(search && { search }),
    ...(filters.hospital_id && { hospital_id: filters.hospital_id }),
    ...(filters.diagnosis && { diagnosis: filters.diagnosis }),
    ...(filters.follow_up_status && { follow_up_status: filters.follow_up_status }),
    ...(filters.deleted && { deleted: 1 }),
  }
}

export async function fetchPatients(filters: PatientFilters): Promise<PatientsPage> {
  return getParsed('/patients', patientsPageSchema, { params: { ...filterParams(filters), page: filters.page, per_page: PER_PAGE } })
}

/**
 * القائمة كلها بالفلاتر الحالية ملف CSV (لا الصفحة الظاهرة فقط)، بالأعمدة الظاهرة.
 * يُنزَّل بالجلسة نفسها ثم يُحفظ من المتصفح: لا رابط عام، ولا بيانات في أي عنوان دائم.
 */
export async function downloadPatientsCsv(filters: PatientFilters, columns: ColumnKey[]): Promise<void> {
  try {
    const response = await api.get<Blob>('/patients/export', {
      params: { ...filterParams(filters), columns },
      responseType: 'blob',
      headers: { Accept: 'text/csv, application/json' },
    })
    const name = /filename="?([\w.-]+)"?/.exec(String(response.headers['content-disposition'] ?? ''))?.[1] ?? 'patients.csv'
    const url = URL.createObjectURL(response.data)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) {
    throw toApiError(error)
  }
}

/* ───────────── ملف المريض ───────────── */

const findingSchema = z.object({ category: z.string(), code: z.string(), details: text })

const diagnosisSchema = z.object({
  id: z.number(),
  diagnosis: z.string(),
  diagnosis_other: text,
  diagnosis_date: text,
  diagnosis_date_precision: z.string().default('day'),
  phenotype: text,
  disease_activity: text,
  mcdonald_2024_met: text,
  diagnostic_pathway: text,
  dis_met: flag,
  dit_met: text,
  alternatives_excluded: text,
  notes: text,
  is_current: z.boolean(),
  findings: z.array(findingSchema).default([]),
  /** بصمة النسخة المحفوظة: يرسلها التصحيح، فيرفض الخادم (409) ما فُتح على نسخة تغيّرت بعده */
  revision: z.string().default(''),
})

const historySchema = z.object({
  first_symptom_year: number,
  first_symptom_month: number,
  first_attack_severity: text,
  first_attack_recovery: text,
  prior_dmt: text,
  relapses_before_registration: number,
  relapses_12m_before_registration: number,
  symptoms: z.array(z.object({ neuro_system: z.string(), details: text })).default([]),
})

export const patientSchema = z.object({
  id: z.number(),
  code: z.string(),
  national_id: z.string(),
  full_name: z.string(),
  sex: z.string(),
  hospital_id: z.number(),
  registration_date: z.string(),
  registration_date_precision: z.string().default('day'),
  phone: text,
  relative_phone: text,
  governorate: text,
  area_type: text,
  birth_year: number,
  birth_month: number,
  marital_status: text,
  education_level: text,
  occupation: text,
  employment_status: text,
  smoking_status: text,
  pack_years: number,
  height_cm: number,
  weight_kg: number,
  ebv_history: text,
  family_history_ms: text,
  reproductive_status: text,
  /** بصمة الحالة الإنجابية: تُرسل مع تغييرها (تبويب الحمل أو البيانات الشخصية) */
  reproductive_revision: z.string().default(''),
  research_consent: flag,
  consent_date: text,
  no_comorbidities: flag,
  no_known_allergies: flag,
  follow_up_status: text,
  follow_up_status_date: text,
  notes: text,
  comorbidities: z.array(z.object({ comorbidity: z.string(), details: text })).default([]),
  allergies: z.array(z.object({ id: z.number(), allergen: z.string(), reaction: text })).default([]),
  medications: z.array(z.object({ id: z.number(), drug_name: z.string(), dose: text, is_current: z.boolean() })).default([]),
  history: historySchema.nullish(),
  diagnoses: z.array(diagnosisSchema).default([]),
})

export type PatientRecord = z.infer<typeof patientSchema>
export type DiagnosisRecord = z.infer<typeof diagnosisSchema>
export type HistoryRecord = z.infer<typeof historySchema>

export async function fetchPatient(id: number): Promise<PatientRecord> {
  return (await getParsed(`/patients/${id}`, z.object({ data: patientSchema }))).data
}

/** بطاقة المريض للطباعة: الملف نفسه دون الرقم الوطني الكامل (آخر 3 محارف فقط). الخادم يسجّلها كطباعة */
const cardSchema = patientSchema.omit({ national_id: true }).extend({ national_id_tail: text })
export type PatientCard = z.infer<typeof cardSchema>

export async function fetchPatientCard(id: number): Promise<PatientCard> {
  return (await getParsed(`/patients/${id}/export`, z.object({ data: cardSchema }))).data
}

async function sendParsed(method: 'put' | 'post', url: string, body: UpdateBody): Promise<PatientRecord> {
  try {
    const response = await api[method]<unknown>(url, body)
    const parsed = z.object({ data: patientSchema }).safeParse(response.data)
    if (!parsed.success) throw new ApiError('invalid-response', response.status)
    return parsed.data.data
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * التعديل: كل طلب يرسل حالة قسمه كاملة، فإعادته بعد انقطاع لا تكرر شيئاً، وإعادته دون تغيير لا تُسجّل شيئاً.
 * - البيانات الأساسية 1.1: PUT /patients/{id}
 * - تاريخ المرض 1.2: PUT /patients/{id}/history
 * - التشخيص الحالي وأساسه: تصحيحه أو استكماله PUT /patients/{id}/diagnoses/{id}
 *   (مريض بلا تشخيص: POST يُنشئ تشخيصه الحالي)
 */
export const updatePatient = (id: number, body: UpdateBody) => sendParsed('put', `/patients/${id}`, body)
export const updateHistory = (id: number, body: UpdateBody) => sendParsed('put', `/patients/${id}/history`, body)
export const saveDiagnosis = (id: number, target: DiagnosisTarget | null, body: UpdateBody) =>
  target === null
    ? sendParsed('post', `/patients/${id}/diagnoses`, body)
    : sendParsed('put', `/patients/${id}/diagnoses/${target.id}`, { ...body, revision: target.revision })

/** التشخيص الذي يُصحَّح، كما كان عند فتح النموذج. لا يتغيّر بتحديث الملف، بل بقرار صريح من الطبيب */
export type DiagnosisTarget = { id: number; revision: string }

export const diagnosisTarget = (diagnosis: DiagnosisRecord | null | undefined): DiagnosisTarget | null =>
  diagnosis ? { id: diagnosis.id, revision: diagnosis.revision } : null

/** 409 من تصحيح التشخيص: عدّله غيرك، أو سُجّل تشخيص حالي جديد، بعد فتح النموذج */
export const isDiagnosisChanged = (error: ApiError) => error.kind === 'conflict' && error.reason === 'diagnosis_changed'
