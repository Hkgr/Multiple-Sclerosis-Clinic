import { DIAGNOSIS_FORM_FIELDS, emptyPatientForm, FINDING_CATEGORIES, findingHasDetailsField, findingKey, type FindingCategory, type PatientFormValues } from '../registration/patientValues'
import type { DiagnosisRecord, HistoryRecord, PatientRecord } from './api'
import { currentDiagnosis } from './display'

const PRECISIONS = ['day', 'month', 'year'] as const
type Precision = (typeof PRECISIONS)[number]
const isPrecision = (value: string): value is Precision => (PRECISIONS as readonly string[]).includes(value)

const text = (value: string | null | undefined) => value ?? ''
const number = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

function partial(value: string | null | undefined, precision: string) {
  if (!value) return { precision: '' as const, day: '', month: '', year: '' }
  const [year = '', month = ''] = value.split('-')
  if (precision === 'year') return { precision: 'year' as const, day: '', month: '', year }
  if (precision === 'month') return { precision: 'month' as const, day: '', month: String(Number(month)), year }
  return { precision: 'day' as const, day: value, month: '', year: '' }
}

function historyValues(history: HistoryRecord | null | undefined): Partial<PatientFormValues> {
  if (!history) return {}
  return {
    first_symptom_year: number(history.first_symptom_year),
    first_symptom_month: number(history.first_symptom_month),
    first_attack_severity: text(history.first_attack_severity),
    first_attack_recovery: text(history.first_attack_recovery),
    prior_dmt: text(history.prior_dmt),
    relapses_before_registration: number(history.relapses_before_registration),
    relapses_12m_before_registration: number(history.relapses_12m_before_registration),
    symptom_codes: history.symptoms.map((row) => row.neuro_system),
    symptom_details: Object.fromEntries(history.symptoms.map((row) => [row.neuro_system, text(row.details)])),
  }
}

function diagnosisValues(diagnosis: DiagnosisRecord | null): Partial<PatientFormValues> {
  if (!diagnosis) return {}
  const date = partial(diagnosis.diagnosis_date, diagnosis.diagnosis_date_precision)
  const findings = Object.fromEntries(
    FINDING_CATEGORIES.map((category) => [category, diagnosis.findings.filter((row) => row.category === category).map((row) => row.code)]),
  ) as Record<FindingCategory, string[]>
  // تفاصيل «أخرى» في حقلها، وتفاصيل بقية الأسس محفوظة كما هي (الهوية: الفئة + الرمز)
  const findingOther: Partial<Record<FindingCategory, string>> = {}
  const findingDetails: Record<string, string> = {}
  for (const row of diagnosis.findings) {
    if (findingHasDetailsField(row.category, row.code)) findingOther[row.category as FindingCategory] = text(row.details)
    else if (row.details) findingDetails[findingKey(row.category, row.code)] = row.details
  }
  return {
    diagnosis: diagnosis.diagnosis,
    diagnosis_other: text(diagnosis.diagnosis_other),
    phenotype: text(diagnosis.phenotype),
    disease_activity: text(diagnosis.disease_activity),
    date_precision: date.precision,
    date_day: date.day,
    date_month: date.month,
    date_year: date.year,
    mcdonald_2024_met: text(diagnosis.mcdonald_2024_met),
    diagnostic_pathway: text(diagnosis.diagnostic_pathway),
    dis_met: diagnosis.dis_met === true ? 'yes' : diagnosis.dis_met === false ? 'no' : '',
    dit_met: text(diagnosis.dit_met),
    alternatives_excluded: text(diagnosis.alternatives_excluded),
    diagnosis_notes: text(diagnosis.notes),
    findings,
    finding_other: findingOther,
    finding_details: findingDetails,
  }
}

/**
 * قيم نموذج التعديل من ملف المريض المحفوظ: البيانات الأساسية 1.1 وقوائمها، وتاريخ المرض، والتشخيص الحالي وأساسه.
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
    ...historyValues(record.history),
    ...diagnosisValues(currentDiagnosis(record)),
  }
}

/** «تسجيل تشخيص جديد»: بقية القيم من الملف كما هي، والتشخيص وأساسه (05 و06) فارغان */
export function newDiagnosisForm(record: PatientRecord): PatientFormValues {
  const empty = emptyPatientForm([])
  return { ...formFromRecord(record), ...Object.fromEntries(DIAGNOSIS_FORM_FIELDS.map((field) => [field, empty[field]])) }
}
