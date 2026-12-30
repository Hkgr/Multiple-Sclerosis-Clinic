import type { SavedVaccine, VaccineList } from './api'

/*
 * منطق نموذج اللقاحات دون واجهة. القائمة من الخادم (lookup vaccine)، والنموذج اختيار متعدد واسم «أخرى» فقط:
 * تاريخ آخر جرعة ورقمها والملاحظات لا تُرسل، فيبقيها الخادم كما حُفظت للقاح الباقي. الاستثناء الوحيد قرار صريح
 * في مراجعة التعارض (otherDetails)، تُرسل فيه تفاصيل «أخرى» كما عُرضت للمستخدم.
 * اللقاح غير المختار = لم يُسجَّل، لا «لم يأخذه المريض».
 */

export const OTHER = 'other'
export const OTHER_MAX = 100

/** تغيير اسم «أخرى» المحفوظ بتفاصيل: تصحيح الاسم (تبقى التفاصيل) أو لقاح مختلف (تُزال) */
export type OtherChange = 'rename' | 'replace'

export type Details = { last_dose_date: string | null; dose_number: number | null; reaction_notes: string | null }
export const NO_DETAILS: Details = { last_dose_date: null, dose_number: null, reaction_notes: null }

/**
 * otherChange: قرار على النسخة التي يقوم عليها النموذج فقط، ويبطل بتغيير الاسم أو بإلغاء اختيار «أخرى».
 * otherDetails: تفاصيل «أخرى» تُرسل صراحة، من قرار في مراجعة التعارض فقط، وتبطل بتغيير الاسم أيضاً.
 */
export type VaccineChoices = { selected: readonly string[]; otherName: string; otherChange: OtherChange | null; otherDetails: Details | null }

/** ما يُرسل: الاختيار، واسم «أخرى» وقرار تغييره (أو تفاصيلها الصريحة)، وتأكيد إزالة ما له تفاصيل */
export type VaccineRow = { vaccine: string; vaccine_other?: string; other_change?: OtherChange } & Partial<Details>
export type VaccinesBody = { revision: string; vaccines: VaccineRow[]; confirm_removals?: string[] }

export function choicesFrom(list: VaccineList): VaccineChoices {
  return { selected: list.data.map((row) => row.vaccine), otherName: otherRow(list)?.vaccine_other ?? '', otherChange: null, otherDetails: null }
}

const otherRow = (list: VaccineList) => list.data.find((row) => row.vaccine === OTHER) ?? null

/** الاسم كما يُحفظ: بلا مسافات زائدة */
export const normalName = (name: string) => name.trim().replace(/\s+/g, ' ')

const otherOf = (choices: VaccineChoices) => (choices.selected.includes(OTHER) ? normalName(choices.otherName) : '')

export const detailsOf = (row: Details | null): Details => ({
  last_dose_date: row?.last_dose_date ?? null,
  dose_number: row?.dose_number ?? null,
  reaction_notes: row?.reaction_notes ?? null,
})
export const hasDetails = (row: Details) => row.last_dose_date !== null || row.dose_number !== null || row.reaction_notes !== null
const sameDetails = (a: Details, b: Details) => a.last_dose_date === b.last_dose_date && a.dose_number === b.dose_number && a.reaction_notes === b.reaction_notes

export function sameChoices(a: VaccineChoices, b: VaccineChoices): boolean {
  const left = [...a.selected].sort()
  const right = [...b.selected].sort()
  const details = (choices: VaccineChoices) => (choices.otherDetails ? JSON.stringify(detailsOf(choices.otherDetails)) : '')
  return left.length === right.length && left.every((code, index) => code === right[index]) && otherOf(a) === otherOf(b) && details(a) === details(b)
}

/* ───────────── تعديلات الاختيار ───────────── */

/** إلغاء اختيار «أخرى» أو إعادته يبطل القرار والتفاصيل الصريحة، ويبقي الاسم المكتوب */
export function toggle(choices: VaccineChoices, code: string, on: boolean): VaccineChoices {
  const selected = choices.selected.filter((item) => item !== code)
  const next = { ...choices, selected: on ? [...selected, code] : selected }
  return code === OTHER ? { ...next, otherChange: null, otherDetails: null } : next
}

/** تغيير الاسم فعلاً (لا المسافات وحدها) يبطل قراراً اتُّخذ على الاسم السابق */
export function renameOther(choices: VaccineChoices, name: string): VaccineChoices {
  const changed = normalName(name) !== normalName(choices.otherName)
  return changed ? { ...choices, otherName: name, otherChange: null, otherDetails: null } : { ...choices, otherName: name }
}

export const decideOther = (choices: VaccineChoices, change: OtherChange): VaccineChoices => ({ ...choices, otherChange: change })

/** «إلغاء تغيير الاسم»: الاسم المحفوظ في النسخة التي يقوم عليها النموذج، بلا قرار */
export const undoRename = (choices: VaccineChoices, base: VaccineList): VaccineChoices => ({
  ...choices,
  otherName: otherRow(base)?.vaccine_other ?? '',
  otherChange: null,
  otherDetails: null,
})

/** خطأ اسم «أخرى»، أو null. الخادم يتحقق مثله */
export function otherNameError(choices: VaccineChoices): string | null {
  if (!choices.selected.includes(OTHER)) return null
  const name = otherOf(choices)
  if (!name) return 'اكتب اسم اللقاح الآخر.'
  if (name.length > OTHER_MAX) return `اسم اللقاح أطول من ${OTHER_MAX} حرف.`
  return null
}

/**
 * «أخرى» المحفوظة بتفاصيل في base، وما زالت مختارة باسم آخر، ولا تفاصيل صريحة: يلزم قرار (الخادم يرفض الحفظ دونه).
 * يعيد السطر المحفوظ، أو null إن لم يلزم قرار. إعادة الاسم الأصلي تلغي الحاجة إليه.
 */
export function renamedOther(base: VaccineList, choices: VaccineChoices): SavedVaccine | null {
  const saved = otherRow(base)
  if (!saved || !hasDetails(saved) || !choices.selected.includes(OTHER) || choices.otherDetails) return null
  return otherOf(choices) !== '' && otherOf(choices) !== saved.vaccine_other ? saved : null
}

/** القرار المطلوب لم يُتخذ بعد: لا يُرسل الحفظ */
export const decisionPending = (base: VaccineList, choices: VaccineChoices) => renamedOther(base, choices) !== null && choices.otherChange === null

/** بترتيب القائمة، لا بترتيب النقر. other_change يُرسل فقط حين يلزم، والتفاصيل فقط حين تكون صريحة */
export function toBody(choices: VaccineChoices, base: VaccineList, order: readonly string[], confirmRemovals: readonly string[] = []): VaccinesBody {
  const rank = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length)
  const decide = renamedOther(base, choices) !== null ? choices.otherChange : null
  const other = (): VaccineRow => ({
    vaccine: OTHER,
    vaccine_other: otherOf(choices),
    ...(choices.otherDetails ? detailsOf(choices.otherDetails) : decide ? { other_change: decide } : {}),
  })
  return {
    revision: base.revision,
    vaccines: [...choices.selected].sort((a, b) => rank(a) - rank(b)).map((vaccine) => (vaccine === OTHER ? other() : { vaccine })),
    ...(confirmRemovals.length > 0 ? { confirm_removals: [...confirmRemovals] } : {}),
  }
}

/** لقاحات محفوظة بتفاصيل تاريخية أزالها المستخدم من الاختيار: تُزال بتفاصيلها عند الحفظ، فتحتاج تأكيداً صريحاً */
export function removedWithDetails(saved: VaccineList, choices: VaccineChoices): SavedVaccine[] {
  return saved.data.filter((row) => hasDetails(row) && !choices.selected.includes(row.vaccine))
}

/**
 * ما سيحفظه الخادم من هذا الاختيار فوق القائمة المحفوظة stored (كما في VaccineController::keepDetails):
 * الباقي بتفاصيله المحفوظة، والجديد بلا تفاصيل، و«أخرى» حسب التفاصيل الصريحة أو القرار. pending: قرار لم يُتخذ بعد.
 */
export function outcome(choices: VaccineChoices, stored: VaccineList, order: readonly string[]) {
  return [...choices.selected]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .map((code) => {
      const saved = stored.data.find((row) => row.vaccine === code) ?? null
      if (code !== OTHER) return { code, name: null, details: detailsOf(saved), pending: false }
      const pending = decisionPending(stored, choices)
      const renamed = renamedOther(stored, choices) !== null
      const details = choices.otherDetails ? detailsOf(choices.otherDetails) : renamed && choices.otherChange === 'replace' ? NO_DETAILS : detailsOf(saved)
      return { code, name: otherOf(choices), details, pending }
    })
}

/* ───────────── الدمج الثلاثي بعد 409 ───────────── */

/**
 * حالة لقاح في نسخة: مختار أم لا، واسمه إن كان «أخرى»، وتفاصيله.
 * details = 'any' لاختيار المستخدم حين لا يقصد تفاصيل بعينها (تبقى كما يحفظها الخادم).
 */
export type VaccineState = { selected: boolean; name: string; details: Details | 'any' }

/** تعارض فعلي: غيّر الطرفان اللقاح نفسه بنتيجتين مختلفتين، فيختار المستخدم */
export type VaccineConflict = { code: string; mine: VaccineState; theirs: VaccineState }
export type Merge = { choices: VaccineChoices; conflicts: VaccineConflict[] }

function savedState(list: VaccineList, code: string): VaccineState {
  const row = list.data.find((item) => item.vaccine === code) ?? null
  return { selected: row !== null, name: row?.vaccine_other ?? '', details: detailsOf(row) }
}

/** ما يقصده المستخدم: لـ«أخرى» بقرار (أو تفاصيل صريحة) نتيجةُ التفاصيل جزء من القصد، لا الاسم وحده */
function localState(local: VaccineChoices, code: string, base: VaccineList): VaccineState {
  const selected = local.selected.includes(code)
  if (!selected || code !== OTHER) return { selected, name: '', details: 'any' }
  const name = otherOf(local)
  if (local.otherDetails) return { selected, name, details: detailsOf(local.otherDetails) }
  const saved = renamedOther(base, local)
  if (saved && local.otherChange === 'rename') return { selected, name, details: detailsOf(saved) }
  if (saved && local.otherChange === 'replace') return { selected, name, details: NO_DETAILS }
  return { selected, name, details: 'any' }
}

const sameState = (a: VaccineState, b: VaccineState) => a.selected === b.selected && (!a.selected || a.name === b.name)
const sameIntent = (mine: VaccineState, theirs: VaccineState) =>
  sameState(mine, theirs) && (!mine.selected || mine.details === 'any' || theirs.details === 'any' || sameDetails(mine.details, theirs.details))

/**
 * base: القائمة التي فُتح عليها النموذج. local: اختيار المستخدم. latest: آخر نسخة بعد 409.
 * لكل لقاح: ما غيّره طرف واحد يُؤخذ منه، وما غيّره الطرفان بالنتيجة نفسها يُقبل، وما غيّراه بنتيجتين = تعارض.
 * الاسم نفسه بقرارين مختلفين للتفاصيل (تصحيح أو استبدال) تعارض. وتعديل الطبيب الآخر لتفاصيل لقاح أزاله المستخدم
 * (أو غيّر اسمه في «أخرى») تعارض أيضاً.
 * قرار «أخرى» يبقى فقط إن لم تتغير «أخرى» في آخر نسخة؛ وإلا فلا يُستعمل على نسخة لم يُتخذ عليها.
 */
export function mergeChoices(base: VaccineList, local: VaccineChoices, latest: VaccineList, order: readonly string[]): Merge {
  const codes = [...new Set([...order, ...base.data.map((row) => row.vaccine), ...latest.data.map((row) => row.vaccine), ...local.selected])]
  const states = new Map<string, VaccineState>()
  const conflicts: VaccineConflict[] = []
  let keepDecision = false

  for (const code of codes) {
    const was = savedState(base, code)
    const mine = localState(local, code, base)
    const theirs = savedState(latest, code)
    const mineChanged = !sameState(was, mine) || (mine.selected && mine.details !== 'any' && !sameDetails(mine.details, was.details as Details))
    const theirsChanged = !sameState(was, theirs) || (was.selected && theirs.selected && !sameDetails(was.details as Details, theirs.details as Details))

    // نسخة الطبيب الآخر تُؤخذ كما هي: تفاصيلها يبقيها الخادم، ولا تُرسل صراحة
    const asSaved: VaccineState = { ...theirs, details: 'any' }
    if (!mineChanged) states.set(code, asSaved)
    else if (!theirsChanged) {
      states.set(code, mine)
      if (code === OTHER) keepDecision = true
    } else if (sameIntent(mine, theirs)) states.set(code, asSaved)
    else {
      // «أخرى» باسم غير اسم آخر نسخة: نتيجة التفاصيل تُقرَّر من جديد على آخر نسخة، لا من قرار قديم
      const renamedAgain = code === OTHER && mine.selected && (!theirs.selected || mine.name !== theirs.name)
      conflicts.push({ code, mine: renamedAgain ? { ...mine, details: 'any' } : mine, theirs })
      states.set(code, asSaved)
    }
  }

  return { choices: choicesOf(states, local, keepDecision), conflicts }
}

/**
 * نتيجة الدمج بعد قرار المستخدم في كل تعارض. اختيار «اختياري» في «أخرى» بنتيجة تفاصيل محددة
 * يصبح تفاصيل صريحة (كما عُرضت في التعارض)، لا قراراً قديماً يُطبَّق على نسخة أخرى.
 */
export function resolveMerge(merge: Merge, local: VaccineChoices, decisions: Readonly<Record<string, 'mine' | 'theirs'>>): VaccineChoices {
  const states = new Map<string, VaccineState>(
    merge.choices.selected.map((code) => [code, { selected: true, name: code === OTHER ? merge.choices.otherName : '', details: code === OTHER && merge.choices.otherDetails ? merge.choices.otherDetails : 'any' }]),
  )
  let keepDecision = merge.choices.otherChange !== null
  for (const conflict of merge.conflicts) {
    const chosen = decisions[conflict.code] === 'mine' ? conflict.mine : conflict.theirs
    if (conflict.code === OTHER) keepDecision = false
    if (chosen.selected) states.set(conflict.code, decisions[conflict.code] === 'mine' ? chosen : { ...chosen, details: 'any' })
    else states.delete(conflict.code)
  }
  return choicesOf(states, local, keepDecision)
}

function choicesOf(states: Map<string, VaccineState>, local: VaccineChoices, keepDecision: boolean): VaccineChoices {
  const selected = [...states].filter(([, state]) => state.selected).map(([code]) => code)
  const other = states.get(OTHER)
  const explicit = other?.selected && other.details !== 'any' ? other.details : null
  return {
    selected,
    otherName: other?.selected ? other.name : local.otherName,
    otherChange: keepDecision ? local.otherChange : null,
    otherDetails: keepDecision ? local.otherDetails : explicit,
  }
}
