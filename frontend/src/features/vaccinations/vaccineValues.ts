import type { SavedVaccine, VaccineList } from './api'

/*
 * منطق نموذج اللقاحات دون واجهة. القائمة من الخادم (lookup vaccine)، والنموذج اختيار متعدد واسم «أخرى» فقط:
 * تاريخ آخر جرعة ورقمها والملاحظات لا تُرسل أبداً، فيبقيها الخادم كما حُفظت للقاح الباقي.
 * اللقاح غير المختار = لم يُسجَّل، لا «لم يأخذه المريض».
 */

export const OTHER = 'other'
export const OTHER_MAX = 100

/** تغيير اسم «أخرى» المحفوظ بتفاصيل: تصحيح الاسم (تبقى التفاصيل) أو لقاح مختلف (تُزال) */
export type OtherChange = 'rename' | 'replace'

export type VaccineChoices = { selected: readonly string[]; otherName: string; otherChange: OtherChange | null }

/** ما يُرسل: الاختيار، واسم «أخرى» وقرار تغييره، وتأكيد إزالة ما له تفاصيل */
export type VaccineRow = { vaccine: string; vaccine_other?: string; other_change?: OtherChange }
export type VaccinesBody = { revision: string; vaccines: VaccineRow[]; confirm_removals?: string[] }

export function choicesFrom(list: VaccineList): VaccineChoices {
  return { selected: list.data.map((row) => row.vaccine), otherName: otherRow(list)?.vaccine_other ?? '', otherChange: null }
}

const otherRow = (list: VaccineList) => list.data.find((row) => row.vaccine === OTHER) ?? null

/** الاسم كما يُحفظ: بلا مسافات زائدة */
export const normalName = (name: string) => name.trim().replace(/\s+/g, ' ')

const otherOf = (choices: VaccineChoices) => (choices.selected.includes(OTHER) ? normalName(choices.otherName) : '')

export function sameChoices(a: VaccineChoices, b: VaccineChoices): boolean {
  const left = [...a.selected].sort()
  const right = [...b.selected].sort()
  return left.length === right.length && left.every((code, index) => code === right[index]) && otherOf(a) === otherOf(b)
}

export function toggle(choices: VaccineChoices, code: string, on: boolean): VaccineChoices {
  const selected = choices.selected.filter((item) => item !== code)
  return { ...choices, selected: on ? [...selected, code] : selected }
}

export const hasDetails = (row: SavedVaccine) => row.last_dose_date !== null || row.dose_number !== null || row.reaction_notes !== null

/** خطأ اسم «أخرى»، أو null. الخادم يتحقق مثله */
export function otherNameError(choices: VaccineChoices): string | null {
  if (!choices.selected.includes(OTHER)) return null
  const name = otherOf(choices)
  if (!name) return 'اكتب اسم اللقاح الآخر.'
  if (name.length > OTHER_MAX) return `اسم اللقاح أطول من ${OTHER_MAX} حرف.`
  return null
}

/**
 * «أخرى» المحفوظة بتفاصيل، وما زالت مختارة باسم آخر: يلزم قرار صريح (الخادم يرفض الحفظ دونه).
 * يعيد السطر المحفوظ، أو null إن لم يلزم قرار. إعادة الاسم الأصلي تلغي الحاجة إليه.
 */
export function renamedOther(base: VaccineList, choices: VaccineChoices): SavedVaccine | null {
  const saved = otherRow(base)
  if (!saved || !hasDetails(saved) || !choices.selected.includes(OTHER)) return null
  return otherOf(choices) !== '' && otherOf(choices) !== saved.vaccine_other ? saved : null
}

/** بترتيب القائمة، لا بترتيب النقر. other_change يُرسل فقط حين يلزم */
export function toBody(choices: VaccineChoices, base: VaccineList, order: readonly string[], confirmRemovals: readonly string[] = []): VaccinesBody {
  const rank = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length)
  const decide = renamedOther(base, choices) !== null && choices.otherChange !== null
  return {
    revision: base.revision,
    vaccines: [...choices.selected]
      .sort((a, b) => rank(a) - rank(b))
      .map((vaccine) =>
        vaccine === OTHER ? { vaccine: OTHER, vaccine_other: otherOf(choices), ...(decide && choices.otherChange ? { other_change: choices.otherChange } : {}) } : { vaccine },
      ),
    ...(confirmRemovals.length > 0 ? { confirm_removals: [...confirmRemovals] } : {}),
  }
}

/** لقاحات محفوظة بتفاصيل تاريخية أزالها المستخدم من الاختيار: تُزال بتفاصيلها عند الحفظ، فتحتاج تأكيداً صريحاً */
export function removedWithDetails(saved: VaccineList, choices: VaccineChoices): SavedVaccine[] {
  return saved.data.filter((row) => hasDetails(row) && !choices.selected.includes(row.vaccine))
}

/* ───────────── الدمج الثلاثي بعد 409 ───────────── */

/** حالة لقاح واحد في نسخة: مختار أم لا، واسمه إن كان «أخرى»، وسطره المحفوظ (للتفاصيل) */
export type VaccineState = { selected: boolean; name: string; row: SavedVaccine | null }

/** تعارض فعلي: غيّر الطرفان اللقاح نفسه تغييرين مختلفين، فيختار المستخدم */
export type VaccineConflict = { code: string; mine: VaccineState; theirs: VaccineState }
export type Merge = { choices: VaccineChoices; conflicts: VaccineConflict[] }

const DETAILS = ['last_dose_date', 'dose_number', 'reaction_notes'] as const

function savedState(list: VaccineList, code: string): VaccineState {
  const row = list.data.find((item) => item.vaccine === code) ?? null
  return { selected: row !== null, name: row?.vaccine_other ?? '', row }
}

function localState(choices: VaccineChoices, code: string, base: VaccineList): VaccineState {
  const selected = choices.selected.includes(code)
  return { selected, name: code === OTHER && selected ? otherOf(choices) : '', row: selected ? savedState(base, code).row : null }
}

const sameState = (a: VaccineState, b: VaccineState) => a.selected === b.selected && (!a.selected || a.name === b.name)
const sameDetails = (a: SavedVaccine | null, b: SavedVaccine | null) => DETAILS.every((key) => (a?.[key] ?? null) === (b?.[key] ?? null))

/**
 * base: القائمة التي فُتح عليها النموذج. local: اختيار المستخدم. latest: آخر نسخة بعد 409.
 * لكل لقاح: ما غيّره طرف واحد يُؤخذ منه، وما غيّره الطرفان بالطريقة نفسها يُقبل، وما غيّراه بطريقتين = تعارض.
 * تعديل الطبيب الآخر لتفاصيل لقاح أزاله المستخدم (أو غيّر اسمه في «أخرى») تعارض أيضاً: لا تُزال تفاصيل لم يرها المستخدم.
 * اللقاح الذي يبقى مختاراً يحتفظ بتفاصيل آخر نسخة، لأن التفاصيل لا تُرسل.
 */
export function mergeChoices(base: VaccineList, local: VaccineChoices, latest: VaccineList, order: readonly string[]): Merge {
  const codes = [...new Set([...order, ...base.data.map((row) => row.vaccine), ...latest.data.map((row) => row.vaccine), ...local.selected])]
  const result = new Map<string, VaccineState>()
  const conflicts: VaccineConflict[] = []

  for (const code of codes) {
    const was = savedState(base, code)
    const mine = localState(local, code, base)
    const theirs = savedState(latest, code)
    const mineChanged = !sameState(was, mine)
    const theirsChanged = !sameState(was, theirs) || (was.selected && theirs.selected && !sameDetails(was.row, theirs.row))

    if (!mineChanged) result.set(code, theirs)
    else if (!theirsChanged) result.set(code, mine)
    else if (sameState(mine, theirs)) result.set(code, theirs)
    else {
      conflicts.push({ code, mine, theirs })
      result.set(code, theirs)
    }
  }

  return { choices: choicesOf(result, local), conflicts }
}

/** نتيجة الدمج بعد قرار المستخدم في كل تعارض */
export function resolveMerge(merge: Merge, local: VaccineChoices, decisions: Readonly<Record<string, 'mine' | 'theirs'>>): VaccineChoices {
  const states = new Map<string, VaccineState>(
    [...merge.choices.selected].map((code) => [code, { selected: true, name: code === OTHER ? merge.choices.otherName : '', row: null }]),
  )
  for (const conflict of merge.conflicts) {
    const chosen = decisions[conflict.code] === 'mine' ? conflict.mine : conflict.theirs
    if (chosen.selected) states.set(conflict.code, chosen)
    else states.delete(conflict.code)
  }
  return choicesOf(states, local)
}

function choicesOf(states: Map<string, VaccineState>, local: VaccineChoices): VaccineChoices {
  const selected = [...states].filter(([, state]) => state.selected).map(([code]) => code)
  const other = states.get(OTHER)
  return { selected, otherName: other?.selected ? other.name : local.otherName, otherChange: local.otherChange }
}
