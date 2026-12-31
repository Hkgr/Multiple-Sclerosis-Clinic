import type { SavedRelapse } from './api'

/*
 * منطق الانتكاسات (5.1) بلا واجهة ولا استيراد (tests/relapse-logic.test.mjs): قيم النموذج وجسم الطلب،
 * والاختيار المتعدد و«لا يوجد» الحصري، وعلاجات الانتكاسة بجرعاتها ومددها، وEDSS، ووحدات الدمج بعد 409.
 * القواعد كما يطبقها الخادم (RelapseRequest). لا توصية علاجية ولا استنتاج: ما لم يُسجَّل يبقى «غير مسجّل»، ولا يُعدّ «لا».
 * «انتكاسة كاذبة» قرار الطبيب وحده، ولا يُستنتج من مدة الأعراض أو العدوى.
 */

export const NONE = 'none'
export const OTHER = 'other'

/** وسائل لا تنطبق عليها وحدة ملغ/يوم (قرار تنفيذي في وصف الـ PR): لا جرعة جديدة لها */
export const NO_DOSE_UNIT = ['plex', 'ivig'] as const
export const EDSS_VALUES = ['0', ...Array.from({ length: 19 }, (_, index) => (1 + index * 0.5).toFixed(1))]
export const DOSE_MAX = 9999999.9
export const DURATION_MAX = 65535

export type ListName = 'systems' | 'triggers' | 'therapies'
export const LISTS: readonly ListName[] = ['systems', 'triggers', 'therapies']
/** القوائم التي فيها «لا يوجد» حصرياً */
export const EXCLUSIVE: readonly ListName[] = ['triggers', 'therapies']

/** سطر اختيار: الرمز وتفاصيله، وللعلاج جرعته ومدته. الحقول نصوص في النموذج، والفارغ = غير مسجّل */
export type ChoiceRow = { code: string; details: string; dose: string; duration: string }
/** نعم / لا / غير مسجّل لحقول منطقية في الخادم */
export type Flag = '' | 'yes' | 'no'

export type RelapseForm = {
  onset_date: string
  assessment_date: string
  new_symptoms: string
  objective_signs: string
  lasted_24h: string
  pseudo_relapse: string
  severity: string
  affected_daily_activities: Flag
  hospitalized: Flag
  treatment_id: string
  treatment_response: string
  sequelae_3m: string
  improvement_date: string
  recovery_date: string
  edss_before: string
  edss_during: string
  mri_done: Flag
  notes: string
  systems: ChoiceRow[]
  triggers: ChoiceRow[]
  therapies: ChoiceRow[]
}

export type RelapseBody = {
  onset_date: string | null
  assessment_date: string | null
  new_symptoms: string | null
  objective_signs: string | null
  lasted_24h: string | null
  pseudo_relapse: string | null
  severity: string | null
  affected_daily_activities: boolean | null
  hospitalized: boolean | null
  treatment_id: number | null
  treatment_response: string | null
  sequelae_3m: string | null
  improvement_date: string | null
  recovery_date: string | null
  edss_before: number | null
  edss_during: number | null
  mri_done: boolean | null
  notes: string | null
  systems: { neuro_system: string; details: string | null }[]
  triggers: { trigger_factor: string; details: string | null }[]
  therapies: { therapy: string; dose_mg_per_day: number | null; duration_days: number | null; details: string | null }[]
}

const LIST_KEY: Record<ListName, 'neuro_system' | 'trigger_factor' | 'therapy'> = { systems: 'neuro_system', triggers: 'trigger_factor', therapies: 'therapy' }

export const DATE_FIELDS = ['onset_date', 'assessment_date', 'improvement_date', 'recovery_date'] as const
export type FieldKey = Exclude<keyof RelapseForm, ListName> | ListName | `${ListName}.${string}`
export type FormErrors = Partial<Record<FieldKey | 'form', string>>

export function emptyForm(): RelapseForm {
  return {
    onset_date: '',
    assessment_date: '',
    new_symptoms: '',
    objective_signs: '',
    lasted_24h: '',
    pseudo_relapse: '',
    severity: '',
    affected_daily_activities: '',
    hospitalized: '',
    treatment_id: '',
    treatment_response: '',
    sequelae_3m: '',
    improvement_date: '',
    recovery_date: '',
    edss_before: '',
    edss_during: '',
    mri_done: '',
    notes: '',
    systems: [],
    triggers: [],
    therapies: [],
  }
}

const text = (value: string | null | undefined) => value ?? ''
const flag = (value: boolean | null): Flag => (value === null ? '' : value ? 'yes' : 'no')
const number = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

/** EDSS كما يُعرض في القائمة: 0، أو 1.0 إلى 10.0 */
export function edssText(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return value === 0 ? '0' : value.toFixed(1)
}

const row = (code: string, values: Partial<ChoiceRow> = {}): ChoiceRow => ({ code, details: '', dose: '', duration: '', ...values })

export function formFromRecord(record: SavedRelapse): RelapseForm {
  return {
    onset_date: text(record.onset_date),
    assessment_date: text(record.assessment_date),
    new_symptoms: text(record.new_symptoms),
    objective_signs: text(record.objective_signs),
    lasted_24h: text(record.lasted_24h),
    pseudo_relapse: text(record.pseudo_relapse),
    severity: text(record.severity),
    affected_daily_activities: flag(record.affected_daily_activities),
    hospitalized: flag(record.hospitalized),
    treatment_id: record.treatment_id === null ? '' : String(record.treatment_id),
    treatment_response: text(record.treatment_response),
    sequelae_3m: text(record.sequelae_3m),
    improvement_date: text(record.improvement_date),
    recovery_date: text(record.recovery_date),
    edss_before: edssText(record.edss_before),
    edss_during: edssText(record.edss_during),
    mri_done: flag(record.mri_done),
    notes: text(record.notes),
    systems: record.systems.map((item) => row(item.neuro_system, { details: text(item.details) })),
    triggers: record.triggers.map((item) => row(item.trigger_factor, { details: text(item.details) })),
    therapies: record.therapies.map((item) => row(item.therapy, { details: text(item.details), dose: number(item.dose_mg_per_day), duration: number(item.duration_days) })),
  }
}

const orNull = (value: string) => (value.trim() === '' ? null : value.trim())
const flagBody = (value: Flag) => (value === '' ? null : value === 'yes')
const numberBody = (value: string) => (value.trim() === '' ? null : Number(value))
const byCode = (a: ChoiceRow, b: ChoiceRow) => a.code.localeCompare(b.code)

/** جسم الطلب كاملاً: الفارغ null (غير مسجّل)، والقوائم كما اختيرت بلا افتراض. لا جرعة ولا مدة تُنسخ من سطر إلى آخر */
export function toBody(form: RelapseForm): RelapseBody {
  return {
    onset_date: orNull(form.onset_date),
    assessment_date: orNull(form.assessment_date),
    new_symptoms: orNull(form.new_symptoms),
    objective_signs: orNull(form.objective_signs),
    lasted_24h: orNull(form.lasted_24h),
    pseudo_relapse: orNull(form.pseudo_relapse),
    severity: orNull(form.severity),
    affected_daily_activities: flagBody(form.affected_daily_activities),
    hospitalized: flagBody(form.hospitalized),
    treatment_id: form.treatment_id === '' ? null : Number(form.treatment_id),
    treatment_response: orNull(form.treatment_response),
    sequelae_3m: orNull(form.sequelae_3m),
    improvement_date: orNull(form.improvement_date),
    recovery_date: orNull(form.recovery_date),
    edss_before: numberBody(form.edss_before),
    edss_during: numberBody(form.edss_during),
    mri_done: flagBody(form.mri_done),
    notes: orNull(form.notes),
    systems: [...form.systems].sort(byCode).map((item) => ({ neuro_system: item.code, details: orNull(item.details) })),
    triggers: [...form.triggers].sort(byCode).map((item) => ({ trigger_factor: item.code, details: orNull(item.details) })),
    // «لا يوجد» لا تُدخل له قيم جديدة، لكن قيمه المحفوظة سابقاً تُرسل كما هي (سجل تاريخي لا يُمحى بصمت). الخادم يقبلها مطابقة فقط
    therapies: [...form.therapies]
      .sort(byCode)
      .map((item) => ({ therapy: item.code, dose_mg_per_day: numberBody(item.dose), duration_days: numberBody(item.duration), details: orNull(item.details) })),
  }
}

export function sameForm(a: RelapseForm, b: RelapseForm): boolean {
  return JSON.stringify(toBody(a)) === JSON.stringify(toBody(b))
}

/* ───────────── الاختيار المتعدد ───────────── */

export const hasCode = (rows: readonly ChoiceRow[], code: string) => rows.some((item) => item.code === code)

/**
 * اختيار خيار أو إلغاؤه. في القوائم الحصرية: «لا يوجد» يلغي بقية الخيارات، واختيار أي خيار آخر يلغي «لا يوجد».
 * عدم اختيار شيء = غير مسجّل. الإلغاء يزيل السطر بتفاصيله، والنموذج ينبّه قبل حفظ ما يُزيل تفاصيل محفوظة.
 */
export function toggleChoice(list: ListName, rows: readonly ChoiceRow[], code: string): ChoiceRow[] {
  if (hasCode(rows, code)) return rows.filter((item) => item.code !== code)
  if (!EXCLUSIVE.includes(list)) return [...rows, row(code)]
  if (code === NONE) return [row(NONE)]
  return [...rows.filter((item) => item.code !== NONE), row(code)]
}

export function updateRow(rows: readonly ChoiceRow[], code: string, values: Partial<Omit<ChoiceRow, 'code'>>): ChoiceRow[] {
  return rows.map((item) => (item.code === code ? { ...item, ...values } : item))
}

/** الجرعة بوحدة ملغ/يوم تنطبق على هذه الوسيلة */
export const doseApplies = (code: string) => code !== NONE && !(NO_DOSE_UNIT as readonly string[]).includes(code)

/**
 * الجرعة كما تُعرض في كل مكان (النموذج، والتفاصيل، ومراجعة التعارض، ونافذة الإزالة): لوسيلة لا تنطبق عليها الوحدة
 * (PLEX وIVIG و«لا يوجد») هي قيمة تاريخية محفوظة للقراءة فقط، وتُوصف بذلك.
 */
export function doseText(code: string, dose: string | number | null | undefined): string {
  if (dose === null || dose === undefined || String(dose).trim() === '') return ''
  return doseApplies(code) ? `${dose} ملغ/يوم` : `${dose} ملغ/يوم (قيمة تاريخية)`
}

/** للسطر قيمة (لا مسافات فقط): ما يُرسل فعلاً */
const filled = (value: string) => value.trim() !== ''

/** حقل التفاصيل يظهر لـ«آخر»، ولكل سطر له تفاصيل محفوظة (لا تختفي قيمة تاريخية). للعلاجات: لكل وسيلة عدا «لا يوجد» إلا قيمه المحفوظة */
export function showDetails(list: ListName, item: ChoiceRow): boolean {
  if (item.code === NONE) return item.details !== '' || item.dose !== '' || item.duration !== ''
  return list === 'therapies' || item.code === OTHER || item.details !== ''
}

/**
 * ما يُزال من سطر محفوظ له تفاصيل (أو جرعة أو مدة): يُنبَّه إليه قبل الحفظ ولا يُمسح بصمت.
 * المسافات وحدها فراغ (toBody يرسلها null)، فاستبدال قيمة محفوظة بمسافات إزالة تستحق التنبيه.
 */
export function removedWithDetails(base: RelapseForm, form: RelapseForm): { list: ListName; code: string }[] {
  const removed: { list: ListName; code: string }[] = []
  for (const list of LISTS) {
    for (const item of base[list]) {
      const kept = form[list].find((next) => next.code === item.code)
      const hadData = filled(item.details) || filled(item.dose) || filled(item.duration)
      const lost =
        !kept || (filled(item.details) && !filled(kept.details)) || (filled(item.dose) && !filled(kept.dose)) || (filled(item.duration) && !filled(kept.duration))
      if (hadData && lost) removed.push({ list, code: item.code })
    }
  }
  return removed
}

/* ───────────── قواعد الإدخال ───────────── */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DOSE = /^\d{1,7}(\.\d)?$/
const DURATION = /^\d{1,5}$/

/**
 * القواعد الموجودة في الخادم فقط، ولا علاقة زمنية جديدة: تاريخ البدء مطلوب، وكل تاريخ ماضٍ،
 * والتحسن والتعافي لا يسبقان البدء، وEDSS أثناء الانتكاسة يلزمه تاريخ التقييم، والتقييم الذي فيه نتائج أخرى يلزمه تاريخه.
 * الجرعة والمدة اختياريتان، ضمن حدود القاعدة، والجرعة لا تُسجَّل لوسيلة لا تنطبق عليها وحدتها (إلا قيمة محفوظة كما هي).
 */
export type SavedFacts = { therapies: readonly ChoiceRow[]; triggers?: readonly ChoiceRow[]; otherFindings: boolean }

export function validateForm(form: RelapseForm, today: string, saved: SavedFacts = { therapies: [], otherFindings: false }): FormErrors {
  const errors: FormErrors = {}
  if (form.onset_date === '') errors.onset_date = 'أدخل تاريخ بدء الانتكاسة.'
  for (const field of DATE_FIELDS) {
    const value = form[field]
    if (value === '' || errors[field]) continue
    if (!DATE.test(value) || value <= '1950-01-01') errors[field] = 'تاريخ غير صالح.'
    else if (value > today) errors[field] = 'التاريخ في المستقبل.'
  }
  const onset = errors.onset_date ? '' : form.onset_date
  if (onset && form.improvement_date && !errors.improvement_date && form.improvement_date < onset) errors.improvement_date = 'تاريخ بدء التحسن يسبق بدء الانتكاسة.'
  if (onset && form.recovery_date && !errors.recovery_date && form.recovery_date < onset) errors.recovery_date = 'تاريخ التعافي يسبق بدء الانتكاسة.'
  for (const field of ['edss_before', 'edss_during'] as const) {
    if (form[field] !== '' && !EDSS_VALUES.includes(form[field])) errors[field] = 'EDSS: 0 أو من 1 إلى 10 بخطوة 0.5.'
  }
  if (form.assessment_date === '' && !errors.assessment_date) {
    if (form.edss_during !== '') errors.assessment_date = 'أدخل تاريخ التقييم مع EDSS أثناء الانتكاسة.'
    else if (saved.otherFindings) errors.assessment_date = 'للتقييم العصبي المرتبط نتائج أخرى غير EDSS، فتاريخ التقييم لازم.'
  }
  for (const list of EXCLUSIVE) {
    // مزيج محفوظ سابقاً («لا يوجد» مع غيره) يبقى كما هو أو يُنقص منه، ولا يُضاف إليه (كالخادم)
    const before = (list === 'therapies' ? saved.therapies : (saved.triggers ?? [])).map((item) => item.code)
    const kept = before.includes(NONE) && form[list].every((item) => before.includes(item.code))
    if (hasCode(form[list], NONE) && form[list].length > 1 && !kept) errors[list] = '«لا يوجد» لا يُجمع مع خيار آخر.'
  }
  // «لا يوجد» في العوامل والعلاجات: كل حقل فارغ أو قيمته المحفوظة نفسها (القيمة التاريخية تبقى أو تُمسح، ولا تُضاف ولا تتغير)
  for (const list of EXCLUSIVE) {
    const item = form[list].find((row) => row.code === NONE)
    if (!item) continue
    const stored = (list === 'therapies' ? saved.therapies : (saved.triggers ?? [])).find((row) => row.code === NONE)
    const fields = list === 'therapies' ? (['dose', 'duration', 'details'] as const) : (['details'] as const)
    if (!fields.every((field) => item[field].trim() === '' || item[field].trim() === (stored?.[field] ?? '').trim())) {
      errors[`${list}.${NONE}`] = '«لا يوجد» لا تُسجَّل له جرعة أو مدة أو تفاصيل جديدة. القيمة المحفوظة تبقى كما هي أو تُمسح.'
    }
  }
  for (const item of form.therapies) {
    const stored = saved.therapies.find((previous) => previous.code === item.code)
    if (item.code === NONE) continue
    if (item.dose !== '') {
      if (!doseApplies(item.code) && Number(item.dose) !== Number(stored?.dose ?? NaN)) errors[`therapies.${item.code}`] = 'وحدة ملغ/يوم لا تنطبق على هذه الوسيلة. اكتب ما يلزم في التفاصيل.'
      else if (!DOSE.test(item.dose.trim()) || Number(item.dose) > DOSE_MAX) errors[`therapies.${item.code}`] = 'الجرعة رقم موجب بمنزلة عشرية واحدة على الأكثر.'
    }
    if (item.duration !== '' && (!DURATION.test(item.duration.trim()) || Number(item.duration) > DURATION_MAX)) errors[`therapies.${item.code}`] = 'المدة عدد أيام صحيح.'
  }
  return errors
}

/**
 * هل ينقل الحفظ التقييم العصبي المرتبط فعلاً إلى تاريخ آخر، وله نتائج غير EDSS؟ يحتاج حينها تأكيداً صريحاً.
 * كما يفعل الخادم (Assessments::saveRelapse): تاريخ التقييم المرتبط يتبع تاريخ تقييم الانتكاسة حين يغيّره المستخدم فقط.
 * فالمقارنة الأولى بتاريخ تقييم الانتكاسة المحفوظ (تغيّر أم لا)، والثانية بتاريخ التقييم المرتبط الفعلي
 * (assessment_record_date، وقد يختلف في بيانات سابقة): مطابقته لا تنقل شيئاً. التقييم بلا نتائج أخرى: السلوك القائم بلا تأكيد.
 * التاريخ الفارغ لا يُعدّ نقلاً (validateForm يطلب التاريخ حينها).
 */
export function assessmentDateMove(
  saved: Pick<SavedRelapse, 'assessment_date' | 'assessment_record_date' | 'assessment_has_other_findings'> | null,
  form: Pick<RelapseForm, 'assessment_date'>,
): { from: string; to: string } | null {
  if (!saved?.assessment_has_other_findings || !saved.assessment_record_date) return null
  const next = form.assessment_date
  if (next === '' || next === (saved.assessment_date ?? '') || next === saved.assessment_record_date) return null
  return { from: saved.assessment_record_date, to: next }
}

/** بانتظار التقييم: لم يُسجَّل تاريخ التقييم */
export const awaitingAssessment = (record: Pick<SavedRelapse, 'assessment_date'>) => record.assessment_date === null

/* ───────────── العلاج المعدّل للمرض وقت الانتكاسة ───────────── */

export type TreatmentOption = { id: number; name: string; note: string | null }

const period = (start?: string | null, stop?: string | null) =>
  start && stop ? `${start} إلى ${stop}` : start ? `بدأ ${start}` : stop ? `أُوقف ${stop}` : null

/**
 * علاجات المريض للاختيار بتواريخها، والعلاج المرتبط بالسجل دائماً حتى لو حُذف أو تعذّر تحميل القائمة أو رُفضت قراءتها:
 * الارتباط التاريخي لا يضيع بصمت. لا يُفترض أن العلاج الحالي هو علاج وقت الانتكاسة: لا اختيار تلقائي.
 */
export function treatmentOptions(
  treatments: readonly { id: number; medication_name: string; start_date?: string | null; stop_date?: string | null }[] | undefined,
  linked: { id: number | null; name: string | null; deleted: boolean; start: string | null; stop: string | null } | null,
): TreatmentOption[] {
  const options: TreatmentOption[] = (treatments ?? []).map((item) => ({ id: item.id, name: item.medication_name, note: period(item.start_date, item.stop_date) }))
  if (linked?.id != null && !options.some((option) => option.id === linked.id)) {
    const dates = period(linked.start, linked.stop)
    options.unshift({
      id: linked.id,
      name: linked.name ?? 'علاج سابق',
      note: [dates, linked.deleted ? 'محذوف من سجل العلاجات، والارتباط محفوظ' : 'المرتبط بهذا السجل'].filter(Boolean).join('، '),
    })
  }
  return options
}

/* ───────────── الدمج بعد 409 ───────────── */

/** الحقول المفردة وحدات مستقلة، وEDSS أثناء الانتكاسة مع تاريخ التقييم وحدة واحدة (تقييمها العصبي المرتبط) */
const SCALARS = [
  'onset_date',
  'new_symptoms',
  'objective_signs',
  'lasted_24h',
  'pseudo_relapse',
  'severity',
  'affected_daily_activities',
  'hospitalized',
  'treatment_id',
  'treatment_response',
  'sequelae_3m',
  'improvement_date',
  'recovery_date',
  'edss_before',
  'mri_done',
  'notes',
] as const satisfies readonly (keyof RelapseForm)[]

export const ASSESSMENT_UNIT = 'assessment'

/**
 * كل خيار في قائمة وحدة بتفاصيله (العلاج بجرعته ومدته وتفاصيله) بمفتاح «القائمة:الرمز»، فحذف علاج عند طرف
 * وتعديل جرعته عند الآخر تعارض صريح. القائمة «المجمّعة» وحدة واحدة كاملة («القائمة:*»).
 */
export function relapseUnits(form: RelapseForm, grouped: readonly ListName[] = []): Record<string, unknown> {
  const units: Record<string, unknown> = {}
  for (const key of SCALARS) units[key] = form[key]
  units[ASSESSMENT_UNIT] = { assessment_date: form.assessment_date, edss_during: form.edss_during }
  for (const list of LISTS) {
    if (grouped.includes(list)) units[`${list}:*`] = [...form[list]].sort(byCode).map(({ code, details, dose, duration }) => ({ code, details, dose, duration }))
    else for (const item of form[list]) units[`${list}:${item.code}`] = { details: item.details, dose: item.dose, duration: item.duration }
  }
  return units
}

export function formFromUnits(units: Record<string, unknown>): RelapseForm {
  const form = emptyForm()
  for (const key of SCALARS) if (typeof units[key] === 'string') (form as Record<string, unknown>)[key] = units[key]
  const assessment = units[ASSESSMENT_UNIT] as { assessment_date: string; edss_during: string } | undefined
  if (assessment) Object.assign(form, assessment)
  for (const list of LISTS) {
    const whole = units[`${list}:*`] as ChoiceRow[] | undefined
    form[list] = whole
      ? whole.map((item) => row(item.code, item))
      : Object.entries(units)
          .filter(([key, value]) => key.startsWith(`${list}:`) && value !== undefined && value !== null)
          .map(([key, value]) => row(key.slice(list.length + 1), value as Partial<ChoiceRow>))
          .sort(byCode)
  }
  return form
}

const changedList = (base: RelapseForm, other: RelapseForm, list: ListName) =>
  JSON.stringify(toBody({ ...emptyForm(), [list]: base[list] })[list]) !== JSON.stringify(toBody({ ...emptyForm(), [list]: other[list] })[list])

/**
 * «لا يوجد» عند طرف وخيار آخر أضافه الطرف الآخر في القائمة نفسها: الدمج سطراً سطراً ينتج قائمة متناقضة،
 * فتُعامل القائمة كلها وحدة واحدة ويُطلب اختيار صريح بين القائمتين.
 */
export function exclusiveClashes(base: RelapseForm, mine: RelapseForm, theirs: RelapseForm): ListName[] {
  return EXCLUSIVE.filter((list) => {
    if (!changedList(base, mine, list) || !changedList(base, theirs, list)) return false
    const others = (rows: readonly ChoiceRow[]) => rows.some((item) => item.code !== NONE)
    return (hasCode(mine[list], NONE) && others(theirs[list])) || (hasCode(theirs[list], NONE) && others(mine[list]))
  })
}

/** وصف مفتاح الوحدة للعرض: الحقل، أو القائمة والخيار */
export function unitParts(key: string): { list: ListName | null; code: string | null; field: string } {
  const [head, code] = key.split(':')
  if (code !== undefined && (LISTS as readonly string[]).includes(head)) return { list: head as ListName, code: code === '*' ? null : code, field: head }
  return { list: null, code: null, field: key }
}

/** بعد الإنشاء: سجل بالبيانات نفسها؟ (للتحقق بعد حفظ غير مؤكد) */
export function savedAsSent(saved: SavedRelapse, sent: RelapseBody & { revision?: string }): boolean {
  const { revision, ...body } = sent
  return revision !== saved.revision && JSON.stringify(toBody(formFromRecord(saved))) === JSON.stringify(body)
}

export { LIST_KEY }
