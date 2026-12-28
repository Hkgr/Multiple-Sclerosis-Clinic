import { emptyPatientForm, type PatientFormValues } from '../registration/patientValues'
import type { PatientRecord } from './api'

const PRECISIONS = ['day', 'month', 'year'] as const
type Precision = (typeof PRECISIONS)[number]
const isPrecision = (value: string): value is Precision => (PRECISIONS as readonly string[]).includes(value)

const text = (value: string | null | undefined) => value ?? ''
const number = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

/**
 * قيم نموذج التعديل من ملف المريض المحفوظ: البيانات الأساسية 1.1 وقوائمها فقط.
 * أسطر الحساسية والأدوية تحمل record_id، فيعرف الخادم ما يُعدَّل وما يُضاف وما يُحذف.
 */
export function formFromRecord(record: PatientRecord): PatientFormValues {
  const precision = isPrecision(record.registration_date_precision) ? record.registration_date_precision : 'day'
  const [year = '', month = ''] = record.registration_date.split('-')

  return {
    ...emptyPatientForm([]),
    national_id: record.national_id,
    full_name: record.full_name,
    sex: record.sex,
    hospital_id: String(record.hospital_id),
    registration_precision: precision,
    registration_date: record.registration_date,
    registration_month: precision === 'month' ? String(Number(month)) : '',
    registration_year: precision === 'day' ? '' : year,
    phone: text(record.phone),
    relative_phone: text(record.relative_phone),
    governorate: text(record.governorate),
    area_type: text(record.area_type),
    birth_year: number(record.birth_year),
    birth_month: number(record.birth_month),
    marital_status: text(record.marital_status),
    education_level: text(record.education_level),
    occupation: text(record.occupation),
    employment_status: text(record.employment_status),
    smoking_status: text(record.smoking_status),
    pack_years: number(record.pack_years),
    height_cm: number(record.height_cm),
    weight_kg: number(record.weight_kg),
    family_history_ms: text(record.family_history_ms),
    ebv_history: text(record.ebv_history),
    reproductive_status: text(record.reproductive_status),
    follow_up_status: text(record.follow_up_status),
    follow_up_status_date: text(record.follow_up_status_date),
    notes: text(record.notes),
    no_comorbidities: record.no_comorbidities === true,
    comorbidity_codes: record.comorbidities.map((row) => row.comorbidity),
    comorbidity_details: Object.fromEntries(record.comorbidities.map((row) => [row.comorbidity, text(row.details)])),
    no_known_allergies: record.no_known_allergies === true,
    allergies: record.allergies.map((row) => ({ record_id: row.id, allergen: row.allergen, reaction: text(row.reaction) })),
    medications: record.medications.map((row) => ({ record_id: row.id, drug_name: row.drug_name, dose: text(row.dose), is_current: row.is_current })),
    research_consent: record.research_consent === true ? 'yes' : record.research_consent === false ? 'no' : '',
    consent_date: text(record.consent_date),
  }
}
