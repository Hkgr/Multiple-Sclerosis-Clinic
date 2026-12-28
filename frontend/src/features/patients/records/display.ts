import type { Lookups } from '../../lookups/api'
import type { DiagnosisSummary, PatientRecord } from './api'

type Label = (category: string, code: string | null | undefined) => string | null

/** التشخيص كما يُقرأ سريرياً: نمط MS المختصر (RRMS…) إن وُجد، أو نص «تشخيص آخر»، أو اسم التشخيص */
export function diagnosisText(label: Label, diagnosis: DiagnosisSummary | null | undefined) {
  if (!diagnosis) return null
  if (diagnosis.diagnosis === 'ms' && diagnosis.phenotype) return label('phenotype', diagnosis.phenotype)?.split(' - ')[0] ?? diagnosis.phenotype
  if (diagnosis.diagnosis === 'other') return diagnosis.diagnosis_other ?? label('diagnosis', 'other')
  return label('diagnosis', diagnosis.diagnosis)
}

export function hospitalName(lookups: Lookups | undefined, id: number) {
  return lookups?.hospitals.find((hospital) => hospital.id === id)?.name_ar ?? null
}

/** لون شارة حالة المتابعة: قيد المتابعة هادئ، والانقطاع تنبيه، والباقي محايد */
export const FOLLOW_UP_TONE: Record<string, string> = {
  active: 'bg-myelin-500/10 text-myelin-600',
  lost_to_follow_up: 'bg-gold-400/20 text-[#6b480c]',
  transferred: 'bg-navy-800/[0.06] text-navy-800/75',
  deceased: 'bg-navy-800/[0.06] text-navy-800/75',
}

/** معرّف داخلي موجب فقط: المسار لا يحمل الرقم الوطني ولا أي بيانات أخرى */
export function parseId(value: string | undefined) {
  return value && /^[1-9]\d{0,17}$/.test(value) ? Number(value) : null
}

export const backLink =
  'inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-myelin-600 hover:underline focus-visible:outline-2 focus-visible:outline-myelin-500'

/** ما يحتاجه عرض الملف: كاملاً عدا الرقم الوطني، فهو يُمرَّر جاهزاً (مخفياً أو بزر إظهار) */
export type SheetPatient = Omit<PatientRecord, 'national_id'>

export function currentDiagnosis(patient: SheetPatient) {
  return patient.diagnoses.find((diagnosis) => diagnosis.is_current) ?? patient.diagnoses[0] ?? null
}
