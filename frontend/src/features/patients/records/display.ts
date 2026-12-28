import type { Lookups } from '../../lookups/api'
import type { DiagnosisSummary } from './api'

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
