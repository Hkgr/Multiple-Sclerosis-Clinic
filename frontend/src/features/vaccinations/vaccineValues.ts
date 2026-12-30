import type { SavedVaccine, VaccineList } from './api'

/*
 * منطق نموذج اللقاحات دون واجهة. القائمة من الخادم (lookup vaccine)، والنموذج اختيار متعدد واسم «أخرى» فقط:
 * تاريخ آخر جرعة ورقمها والملاحظات لا تُرسل أبداً، فيبقيها الخادم كما حُفظت للقاح الباقي.
 * اللقاح غير المختار = لم يُسجَّل، لا «لم يأخذه المريض».
 */

export const OTHER = 'other'
export const OTHER_MAX = 100

export type VaccineChoices = { selected: readonly string[]; otherName: string }

/** ما يُرسل: الاختيار فقط، واسم «أخرى» معه */
export type VaccinesBody = { revision: string; vaccines: ({ vaccine: string } | { vaccine: typeof OTHER; vaccine_other: string })[] }

export function choicesFrom(list: VaccineList): VaccineChoices {
  return { selected: list.data.map((row) => row.vaccine), otherName: list.data.find((row) => row.vaccine === OTHER)?.vaccine_other ?? '' }
}

/** الاسم كما يُحفظ: بلا مسافات زائدة، ولا يُعتبر إلا مع «أخرى» */
const otherOf = (choices: VaccineChoices) => (choices.selected.includes(OTHER) ? choices.otherName.trim().replace(/\s+/g, ' ') : '')

export function sameChoices(a: VaccineChoices, b: VaccineChoices): boolean {
  const left = [...a.selected].sort()
  const right = [...b.selected].sort()
  return left.length === right.length && left.every((code, index) => code === right[index]) && otherOf(a) === otherOf(b)
}

export function toggle(choices: VaccineChoices, code: string, on: boolean): VaccineChoices {
  const selected = choices.selected.filter((item) => item !== code)
  return { ...choices, selected: on ? [...selected, code] : selected }
}

/** خطأ اسم «أخرى»، أو null. الخادم يتحقق مثله */
export function otherNameError(choices: VaccineChoices): string | null {
  if (!choices.selected.includes(OTHER)) return null
  const name = otherOf(choices)
  if (!name) return 'اكتب اسم اللقاح الآخر.'
  if (name.length > OTHER_MAX) return `اسم اللقاح أطول من ${OTHER_MAX} حرف.`
  return null
}

/** بترتيب القائمة، لا بترتيب النقر */
export function toBody(choices: VaccineChoices, order: readonly string[], revision: string): VaccinesBody {
  const rank = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length)
  return {
    revision,
    vaccines: [...choices.selected].sort((a, b) => rank(a) - rank(b)).map((vaccine) => (vaccine === OTHER ? { vaccine: OTHER, vaccine_other: otherOf(choices) } : { vaccine })),
  }
}

export const hasDetails = (row: SavedVaccine) => row.last_dose_date !== null || row.dose_number !== null || row.reaction_notes !== null

/** لقاحات محفوظة بتفاصيل تاريخية أزالها المستخدم من الاختيار: تُزال بتفاصيلها عند الحفظ، فيُنبَّه قبل ذلك */
export function removedWithDetails(saved: VaccineList, choices: VaccineChoices): SavedVaccine[] {
  return saved.data.filter((row) => hasDetails(row) && !choices.selected.includes(row.vaccine))
}
