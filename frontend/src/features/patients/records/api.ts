import { z } from 'zod'
import { getParsed } from '../../../lib/request'
import { patientKeys } from '../api'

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

export const recordKeys = {
  list: (filters: PatientFilters) => [...patientKeys.all, 'list', filters] as const,
  /** حالة القائمة نفسها: تُمسح مع بقية الكاش عند تسجيل الدخول أو الخروج */
  listState: [...patientKeys.all, 'list-state'] as const,
  patient: (id: number) => [...patientKeys.all, id] as const,
}

export async function fetchPatients(filters: PatientFilters): Promise<PatientsPage> {
  const search = filters.search.trim()
  return getParsed('/patients', patientsPageSchema, {
    params: {
      ...(search && { search }),
      ...(filters.hospital_id && { hospital_id: filters.hospital_id }),
      ...(filters.diagnosis && { diagnosis: filters.diagnosis }),
      ...(filters.follow_up_status && { follow_up_status: filters.follow_up_status }),
      ...(filters.deleted && { deleted: 1 }),
      page: filters.page,
      per_page: PER_PAGE,
    },
  })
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
})

const patientSchema = z.object({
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
  diagnoses: z.array(diagnosisSchema).default([]),
})

export type PatientRecord = z.infer<typeof patientSchema>
export type DiagnosisRecord = z.infer<typeof diagnosisSchema>

export async function fetchPatient(id: number): Promise<PatientRecord> {
  return (await getParsed(`/patients/${id}`, z.object({ data: patientSchema }))).data
}
