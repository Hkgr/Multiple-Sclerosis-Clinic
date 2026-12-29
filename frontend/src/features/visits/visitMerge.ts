/*
 * دمج ثلاثي عند تعارض حفظ زيارة (409 visit_changed)، دون واجهة ولا استيراد (tests/visit-logic.test.mjs).
 * كل «وحدة» قيمة واحدة أو مجموعة مترابطة تُعامل معاً (إجابة سؤال بملاحظتها، طلب بتفاصيله، التقييم العصبي كله…)،
 * بمفتاح منطقي لا بترتيب في قائمة:
 * - لم يغيّرها المستخدم: تؤخذ من النسخة الأحدث.
 * - غيّرها المستخدم وحده: يبقى تعديله.
 * - غيّرها الطرفان بقيمتين مختلفتين: تعارض، لا يُحسم إلا باختيار صريح.
 */

export type Units = Record<string, unknown>
export type Choice = 'mine' | 'theirs'

/** مقارنة بنيوية مستقرة: ترتيب مفاتيح الكائنات لا يهم */
export function sameValue(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b)
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

export type MergePlan = {
  /** غيّرها غيرك ولم تلمسها: تؤخذ من الأحدث */
  fromTheirs: string[]
  /** غيّرتها أنت ولم يلمسها غيرك: يبقى تعديلك */
  fromMine: string[]
  /** غيّرها الطرفان بقيمتين مختلفتين */
  conflicts: string[]
}

export function planMerge(base: Units, mine: Units, theirs: Units): MergePlan {
  const keys = [...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])].sort()
  const plan: MergePlan = { fromTheirs: [], fromMine: [], conflicts: [] }
  for (const key of keys) {
    const changedByMe = !sameValue(mine[key], base[key])
    const changedByThem = !sameValue(theirs[key], base[key])
    if (changedByThem && !changedByMe) plan.fromTheirs.push(key)
    else if (changedByMe && !changedByThem) plan.fromMine.push(key)
    else if (changedByMe && changedByThem && !sameValue(mine[key], theirs[key])) plan.conflicts.push(key)
  }
  return plan
}

/**
 * القيم بعد الدمج. يرفض (null) إن بقي تعارض بلا اختيار: لا شيء يُحسم ضمناً.
 * الأساس الجديد بعد الدمج هو النسخة الأحدث، فما بقي من تعديل المستخدم يظهر تعديلاً عليها.
 */
export function applyMerge(mine: Units, theirs: Units, plan: MergePlan, choices: Readonly<Record<string, Choice>>): Units | null {
  if (plan.conflicts.some((key) => choices[key] !== 'mine' && choices[key] !== 'theirs')) return null
  const merged: Units = { ...theirs }
  for (const key of plan.fromMine) merged[key] = mine[key]
  for (const key of plan.conflicts) merged[key] = choices[key] === 'mine' ? mine[key] : theirs[key]
  return merged
}
