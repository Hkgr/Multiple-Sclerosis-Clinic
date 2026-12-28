import type { AssessmentRecord, EdssPoint } from './api'

const time = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`)

/** الترتيب الزمني الواحد للمنحنى والجدول والفرق: التاريخ ثم ترتيب الإدخال */
export function sortEdss(points: EdssPoint[]): EdssPoint[] {
  return [...points].sort((a, b) => time(a.date) - time(b.date) || a.assessment_id - b.assessment_id)
}

/** كل قيمة مع القيمة المسجّلة قبلها (إن وُجدت). التقييم بلا EDSS ليس قيمة، فلا يُحسب سابقاً */
export function chronological(points: EdssPoint[]): { point: EdssPoint; previous: EdssPoint | null }[] {
  return sortEdss(points).map((point, index, sorted) => ({ point, previous: index > 0 ? sorted[index - 1] : null }))
}

/** نقاط EDSS من التقييمات: ما سُجّلت فيه قيمة فقط (الصفر قيمة، والفارغ لا) */
export function edssPoints(assessments: AssessmentRecord[]): EdssPoint[] {
  return assessments.flatMap((assessment) =>
    assessment.edss === null || assessment.edss === undefined
      ? []
      : [{ assessment_id: assessment.id, date: assessment.assessment_date, context: assessment.context, edss: assessment.edss }],
  )
}
