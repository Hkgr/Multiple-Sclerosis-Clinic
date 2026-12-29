/*
 * منطق العلاج الدوائي (3.1) وملف Rituximab (3.2) دون واجهة ولا استيراد (tests/treatment-logic.test.mjs):
 * التحويل بين ردّ الخادم وقيم النموذج وجسم POST/PUT، والتحقق كما في TreatmentRequest، ووحدات الدمج عند التعارض،
 * وتصفية السجل. لا قاعدة طبية: لا جرعات ولا توصيات ولا تفسير للفعالية.
 * القيم في النموذج نصوص: '' = غير مسجّل (null عند الإرسال)، و'0' صفر مسجّل.
 */

/** كما في Medication::RITUXIMAB و Medication::OTHER في الخادم: الدواء يُعرف بمعرّفه من القائمة، وهذان باسمهما */
export const RITUXIMAB = 'Rituximab'
export const OTHER = 'Other'

export type MedicationRef = { id: number; name_en: string; name_ar?: string; is_active?: boolean }

export type RituximabValues = {
  target_disease: string
  previous_treatment_id: string
  weight_at_start_kg: string
  start_reason: string
  initial_regimen: string
  initial_regimen_other: string
  hbv_prophylaxis: string
}

export type TreatmentFormValues = {
  medication_id: string
  medication_other: string
  line_number: string
  dose_regimen: string
  start_date: string
  drug_source: string
  start_reason: string
  /** 'true' | 'false' | '' (لم يُختر بعد) */
  is_current: string
  relapses_1y_before: string
  relapses_2y_before: string
  edss_at_start: string
  gd_lesions_before: string
  adherence: string
  effectiveness: string
  main_side_effect: string
  stop_date: string
  stop_reason: string
  switch_type: string
  notes: string
  rituximab: RituximabValues
}

/** العلاج كما يعيده الخادم (الحقول التي يحتاجها هذا الملف) */
export type TreatmentRecord = {
  id: number
  medication_id: number
  medication_other?: string | null
  medication_name: string
  line_number?: number | null
  dose_regimen?: string | null
  start_date?: string | null
  drug_source?: string | null
  start_reason?: string | null
  relapses_1y_before?: number | null
  relapses_2y_before?: number | null
  edss_at_start?: number | null
  gd_lesions_before?: string | null
  adherence?: string | null
  effectiveness?: string | null
  main_side_effect?: string | null
  is_current: boolean
  stop_date?: string | null
  stop_reason?: string | null
  switch_type?: string | null
  notes?: string | null
  rituximab?: {
    target_disease: string
    previous_treatment_id?: number | null
    weight_at_start_kg?: number | null
    start_reason?: string | null
    initial_regimen?: string | null
    initial_regimen_other?: string | null
    hbv_prophylaxis?: string | null
  } | null
  infusions_count?: number
  medication_locked?: boolean
  revision: string
}

// مطابق لـ JsonRequest في patients/api (لا مصفوفات في جسم العلاج)
type Json = string | number | boolean | { [key: string]: Json | null }
export type TreatmentBody = { [key: string]: Json | null }

export const NOTES_MAX = 5000
/** عند «أخرى» في سبب البدء أو سبب الإيقاف أو الأثر الجانبي: لا حقل تفصيل في السجل، والملاحظات اختيارية */
export const OTHER_DETAIL_HINT = 'يمكنك توضيح التفاصيل في الملاحظات الطبية.'
export const NAME_MAX = 150

const EMPTY_RITUXIMAB: RituximabValues = {
  target_disease: '',
  previous_treatment_id: '',
  weight_at_start_kg: '',
  start_reason: '',
  initial_regimen: '',
  initial_regimen_other: '',
  hbv_prophylaxis: '',
}

export function emptyTreatmentForm(overrides: Partial<TreatmentFormValues> = {}): TreatmentFormValues {
  return {
    medication_id: '',
    medication_other: '',
    line_number: '',
    dose_regimen: '',
    start_date: '',
    drug_source: '',
    start_reason: '',
    is_current: '',
    relapses_1y_before: '',
    relapses_2y_before: '',
    edss_at_start: '',
    gd_lesions_before: '',
    adherence: '',
    effectiveness: '',
    main_side_effect: '',
    stop_date: '',
    stop_reason: '',
    switch_type: '',
    notes: '',
    ...overrides,
    rituximab: { ...EMPTY_RITUXIMAB, ...overrides.rituximab },
  }
}

const text = (value: string | number | null | undefined) => (value === null || value === undefined ? '' : String(value))

/** العلاج المحفوظ كما هو في النموذج: كل قيمة، ومنها المخفية والشرطية والصفر، وملف Rituximab كاملاً */
export function treatmentToForm(record: TreatmentRecord): TreatmentFormValues {
  const profile = record.rituximab
  return {
    medication_id: String(record.medication_id),
    medication_other: text(record.medication_other),
    line_number: text(record.line_number),
    dose_regimen: text(record.dose_regimen),
    start_date: text(record.start_date),
    drug_source: text(record.drug_source),
    start_reason: text(record.start_reason),
    is_current: record.is_current ? 'true' : 'false',
    relapses_1y_before: text(record.relapses_1y_before),
    relapses_2y_before: text(record.relapses_2y_before),
    edss_at_start: text(record.edss_at_start),
    gd_lesions_before: text(record.gd_lesions_before),
    adherence: text(record.adherence),
    effectiveness: text(record.effectiveness),
    main_side_effect: text(record.main_side_effect),
    stop_date: text(record.stop_date),
    stop_reason: text(record.stop_reason),
    switch_type: text(record.switch_type),
    notes: text(record.notes),
    rituximab: profile
      ? {
          target_disease: profile.target_disease,
          previous_treatment_id: text(profile.previous_treatment_id),
          weight_at_start_kg: text(profile.weight_at_start_kg),
          start_reason: text(profile.start_reason),
          initial_regimen: text(profile.initial_regimen),
          initial_regimen_other: text(profile.initial_regimen_other),
          hbv_prophylaxis: text(profile.hbv_prophylaxis),
        }
      : { ...EMPTY_RITUXIMAB },
  }
}

export type MedicationKind = 'rituximab' | 'other' | 'listed' | null

export function medicationKind(medications: readonly MedicationRef[], id: string): MedicationKind {
  const medication = medications.find((item) => String(item.id) === id)
  if (!medication) return null
  return medication.name_en === RITUXIMAB ? 'rituximab' : medication.name_en === OTHER ? 'other' : 'listed'
}

/** علاج Rituximab: له ملف 3.2 (الخادم يلزمه به)، أو اسمه Rituximab دون «دواء آخر» */
export function isRituximab(record: Pick<TreatmentRecord, 'medication_name' | 'medication_other' | 'rituximab'>): boolean {
  return record.rituximab != null || (record.medication_other == null && record.medication_name === RITUXIMAB)
}

/** الأرقام العربية والفارسية تُقبل كما تُكتب */
export function asciiDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
}

const clean = (value: string) => asciiDigits(value).trim()
const nullable = (value: string) => (clean(value) === '' ? null : value.trim())
const numberOrNull = (value: string) => (clean(value) === '' ? null : Number(clean(value)))

export function hasRituximabContent(values: RituximabValues): boolean {
  return Object.values(values).some((value) => value.trim() !== '')
}

/**
 * جسم POST (إنشاء) أو PUT (تحديث كامل، مع revision): كل حقل حاضر، وnull للفارغ.
 * الدواء الآخر يُرسل اسمه فقط مع «Other»، وملف Rituximab فقط مع Rituximab (وإلا null)، وتفاصيل النظام الآخر فقط مع «other».
 * العلاج الحالي لا يحمل تاريخ إيقاف ولا سببه.
 */
export function toTreatmentPayload(values: TreatmentFormValues, medications: readonly MedicationRef[], revision?: string): TreatmentBody {
  const kind = medicationKind(medications, values.medication_id)
  const current = values.is_current === 'true'
  const profile = values.rituximab
  const body: TreatmentBody = {
    medication_id: Number(values.medication_id),
    medication_other: kind === 'other' ? nullable(values.medication_other) : null,
    is_current: current,
    line_number: numberOrNull(values.line_number),
    dose_regimen: nullable(values.dose_regimen),
    start_date: nullable(values.start_date),
    drug_source: nullable(values.drug_source),
    start_reason: nullable(values.start_reason),
    relapses_1y_before: numberOrNull(values.relapses_1y_before),
    relapses_2y_before: numberOrNull(values.relapses_2y_before),
    edss_at_start: numberOrNull(values.edss_at_start),
    gd_lesions_before: nullable(values.gd_lesions_before),
    adherence: nullable(values.adherence),
    effectiveness: nullable(values.effectiveness),
    main_side_effect: nullable(values.main_side_effect),
    stop_date: current ? null : nullable(values.stop_date),
    stop_reason: current ? null : nullable(values.stop_reason),
    switch_type: nullable(values.switch_type),
    notes: values.notes.trim() === '' ? null : values.notes,
    rituximab:
      kind === 'rituximab'
        ? {
            target_disease: profile.target_disease,
            previous_treatment_id: numberOrNull(profile.previous_treatment_id),
            weight_at_start_kg: numberOrNull(profile.weight_at_start_kg),
            start_reason: nullable(profile.start_reason),
            initial_regimen: nullable(profile.initial_regimen),
            initial_regimen_other: profile.initial_regimen === 'other' ? nullable(profile.initial_regimen_other) : null,
            hbv_prophylaxis: nullable(profile.hbv_prophylaxis),
          }
        : null,
  }
  if (revision !== undefined) body.revision = revision
  return body
}

/** ما يحدده الطبيب في «إيقاف العلاج» */
export type StopValues = { stop_date: string; stop_reason: string; switch_type: string; notes: string }

/**
 * جسم الإيقاف: السجل نفسه كما هو محفوظ (كل قيمه، وملف Rituximab كاملاً)، بحالة «سابق» وتاريخ الإيقاف وسببه
 * ونوع التبديل والملاحظات، ببصمة النسخة المعروضة. لا سجل جديد.
 */
export function stopPayload(record: TreatmentRecord, values: StopValues, medications: readonly MedicationRef[]): TreatmentBody {
  return toTreatmentPayload({ ...treatmentToForm(record), is_current: 'false', ...values }, medications, record.revision)
}

type CurrentRow = Pick<TreatmentRecord, 'id' | 'medication_id' | 'medication_other' | 'is_current' | 'medication_name'>

/**
 * علاج حالي آخر يطابق جسم العلاج الحالي الجديد بقاعدة الخادم نفسها (TreatmentController::write):
 * medication_id نفسه، و«اسم الدواء الآخر» نفسه أو فارغ في الاثنين. الخادم يقارن الاسم بترتيب utf8mb4_unicode_ci
 * (لا يميّز حالة الأحرف ولا التشكيل ولا المسافات الطرفية بعد تقليمها). exceptId: السجل الذي سيُوقف قبل الإضافة.
 * تحقق مسبق فقط: الخادم يعيد التحقق داخل المعاملة ويحسم. علاجات حالية بأدوية مختلفة مسموحة.
 */
export function currentDuplicate<T extends CurrentRow>(rows: readonly T[], body: TreatmentBody, exceptId: number | null): T | null {
  if (body.is_current !== true || typeof body.medication_id !== 'number') return null
  const other = typeof body.medication_other === 'string' ? body.medication_other : null
  return rows.find((row) => row.is_current && row.id !== exceptId && row.medication_id === body.medication_id && sameOtherName(row.medication_other ?? null, other)) ?? null
}

function sameOtherName(saved: string | null, sent: string | null): boolean {
  if (saved === null || sent === null) return saved === sent
  return saved.trim().localeCompare(sent.trim(), 'en', { sensitivity: 'base' }) === 0
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** قواعد الإيقاف (في النافذة وفي الخطوة الأولى من التبديل): التاريخ والسبب صريحان، والتاريخ بين البدء واليوم */
export function validateStop(values: StopValues, startDate: string | null, today: string): Partial<Record<keyof StopValues, string>> {
  const errors: Partial<Record<keyof StopValues, string>> = {}
  if (!values.stop_date) errors.stop_date = 'حدّد تاريخ الإيقاف.'
  else if (!DATE.test(values.stop_date)) errors.stop_date = 'تاريخ الإيقاف غير صالح.'
  else if (values.stop_date > today) errors.stop_date = 'تاريخ الإيقاف لا يمكن أن يكون بعد اليوم.'
  else if (startDate && values.stop_date < startDate) errors.stop_date = 'تاريخ الإيقاف لا يمكن أن يسبق تاريخ البدء.'
  if (!values.stop_reason) errors.stop_reason = 'اختر سبب الإيقاف.'
  if (values.notes.length > NOTES_MAX) errors.notes = `الملاحظات حتى ${NOTES_MAX} حرف.`
  return errors
}

export type ValidationContext = {
  today: string
  medications: readonly MedicationRef[]
  /** العلاج الجاري تعديله: لا يكون علاجاً سابقاً لنفسه */
  selfId?: number | null
}

/** قواعد TreatmentRequest نفسها، برسائل عربية مرتبطة بالحقل. الخادم يتحقق دائماً */
export function validateTreatment(values: TreatmentFormValues, context: ValidationContext): Record<string, string> {
  const errors: Record<string, string> = {}
  const kind = medicationKind(context.medications, values.medication_id)
  const integer = (path: string, raw: string, min: number, max: number, label: string) => {
    const value = clean(raw)
    if (value === '') return null
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
      errors[path] = `${label}: عدد صحيح من ${min} إلى ${max}.`
      return null
    }
    return Number(value)
  }
  const date = (path: string, raw: string, label: string) => {
    const value = raw.trim()
    if (value === '') return null
    if (!DATE.test(value) || value <= '1950-01-01') errors[path] = `${label}: تاريخ غير صالح.`
    else if (value > context.today) errors[path] = `${label} لا يمكن أن يكون بعد اليوم.`
    else return value
    return null
  }

  if (values.medication_id === '' || kind === null) errors.medication_id = 'اختر الدواء.'
  if (values.is_current !== 'true' && values.is_current !== 'false') errors.is_current = 'حدّد هل العلاج حالي.'
  if (kind === 'other') {
    if (values.medication_other.trim() === '') errors.medication_other = 'اكتب اسم الدواء الآخر.'
    else if (values.medication_other.trim().length > NAME_MAX) errors.medication_other = `اسم الدواء حتى ${NAME_MAX} حرفاً.`
  }
  integer('line_number', values.line_number, 1, 20, 'الخط العلاجي')
  if (values.dose_regimen.trim().length > NAME_MAX) errors.dose_regimen = `الجرعة والنظام حتى ${NAME_MAX} حرفاً.`
  const start = date('start_date', values.start_date, 'تاريخ البدء')
  const oneYear = integer('relapses_1y_before', values.relapses_1y_before, 0, 100, 'انتكاسات السنة السابقة')
  const twoYears = integer('relapses_2y_before', values.relapses_2y_before, 0, 100, 'انتكاسات السنتين السابقتين')
  if (oneYear !== null && twoYears !== null && oneYear > twoYears) errors.relapses_1y_before = 'انتكاسات السنة السابقة لا يمكن أن تتجاوز انتكاسات السنتين.'
  const edss = clean(values.edss_at_start)
  if (edss !== '') {
    const value = Number(edss)
    if (!/^\d+(\.\d+)?$/.test(edss) || (value !== 0 && (value < 1 || value > 10 || (value * 2) % 1 !== 0))) errors.edss_at_start = 'EDSS: صفر، أو من 1 إلى 10 بخطوة 0.5.'
  }
  if (values.is_current === 'false') {
    const stop = date('stop_date', values.stop_date, 'تاريخ الإيقاف')
    if (start && stop && stop < start) errors.stop_date = 'تاريخ الإيقاف لا يمكن أن يسبق تاريخ البدء.'
  }
  if (values.notes.length > NOTES_MAX) errors.notes = `الملاحظات حتى ${NOTES_MAX} حرف.`

  if (kind === 'rituximab') {
    const profile = values.rituximab
    if (profile.target_disease === '') errors['rituximab.target_disease'] = 'اختر المرض المستهدف.'
    const weight = clean(profile.weight_at_start_kg)
    if (weight !== '' && (!/^\d+(\.\d+)?$/.test(weight) || Number(weight) < 1 || Number(weight) > 400)) errors['rituximab.weight_at_start_kg'] = 'الوزن من 1 إلى 400 كغ.'
    if (profile.initial_regimen === 'other') {
      if (profile.initial_regimen_other.trim() === '') errors['rituximab.initial_regimen_other'] = 'اكتب تفاصيل النظام الآخر.'
      else if (profile.initial_regimen_other.trim().length > NAME_MAX) errors['rituximab.initial_regimen_other'] = `التفاصيل حتى ${NAME_MAX} حرفاً.`
    }
    if (context.selfId != null && profile.previous_treatment_id === String(context.selfId)) errors['rituximab.previous_treatment_id'] = 'لا يكون العلاج علاجاً سابقاً لنفسه.'
  }
  return errors
}

/** أخطاء مسطّحة (rituximab.weight_at_start_kg) كما يقرؤها react-hook-form (متداخلة) */
export function nestErrors(flat: Record<string, string>): Record<string, unknown> {
  const nested: Record<string, unknown> = {}
  for (const [path, message] of Object.entries(flat)) {
    const parts = path.split('.')
    let target = nested
    parts.slice(0, -1).forEach((part) => {
      target[part] = (target[part] as Record<string, unknown> | undefined) ?? {}
      target = target[part] as Record<string, unknown>
    })
    target[parts[parts.length - 1]] = { type: 'validate', message }
  }
  return nested
}

export const FIELD_LABELS: Record<string, string> = {
  medication_id: 'اسم الدواء',
  medication_other: 'اسم الدواء الآخر',
  line_number: 'الخط العلاجي',
  dose_regimen: 'الجرعة والنظام العلاجي',
  start_date: 'تاريخ بدء العلاج',
  drug_source: 'مصدر الدواء',
  start_reason: 'سبب بدء العلاج',
  is_current: 'هل العلاج حالي؟',
  relapses_1y_before: 'الانتكاسات خلال السنة السابقة للبدء',
  relapses_2y_before: 'الانتكاسات خلال السنتين السابقتين للبدء',
  edss_at_start: 'EDSS عند بدء العلاج',
  gd_lesions_before: 'آفات Gd+ في MRI قبل البدء',
  adherence: 'الالتزام بالعلاج',
  effectiveness: 'الفعالية',
  main_side_effect: 'الأثر الجانبي الرئيسي',
  stop_date: 'تاريخ الإيقاف',
  stop_reason: 'سبب الإيقاف',
  switch_type: 'نوع التبديل',
  notes: 'الملاحظات الطبية',
  'rituximab.target_disease': 'المرض المستهدف',
  'rituximab.previous_treatment_id': 'العلاج السابق',
  'rituximab.weight_at_start_kg': 'الوزن عند البدء',
  'rituximab.start_reason': 'سبب بدء Rituximab',
  'rituximab.initial_regimen': 'النظام العلاجي الابتدائي',
  'rituximab.initial_regimen_other': 'تفاصيل النظام الآخر',
  'rituximab.hbv_prophylaxis': 'الوقاية من إعادة تنشيط HBV',
  rituximab: 'ملف Rituximab',
}

export const SECTION_IDS = ['drug', 'before', 'follow', 'stop', 'notes', 'rituximab'] as const
export type SectionId = (typeof SECTION_IDS)[number]

export function sectionOf(path: string): SectionId {
  const head = path.split('.')[0]
  if (head === 'rituximab') return 'rituximab'
  if (['relapses_1y_before', 'relapses_2y_before', 'edss_at_start', 'gd_lesions_before'].includes(head)) return 'before'
  if (['adherence', 'effectiveness', 'main_side_effect'].includes(head)) return 'follow'
  if (['stop_date', 'stop_reason', 'switch_type'].includes(head)) return 'stop'
  if (head === 'notes') return 'notes'
  return 'drug'
}

/** مفتاح خطأ من الخادم إلى حقل في النموذج (أو null لخطأ عام) */
export function formPathForServerKey(key: string): string | null {
  if (key in FIELD_LABELS) return key === 'rituximab' ? 'rituximab.target_disease' : key
  return null
}

/*
 * وحدات الدمج عند التعارض (409 treatment_changed): الحقول المترابطة وحدة واحدة، فلا يُدمج ما ينتج علاجاً غير صالح.
 * - الدواء: الدواء واسمه الآخر وملف Rituximab كله (ومنه النظام الابتدائي وتفاصيله).
 * - الحالة: حالي أم لا، وتاريخ الإيقاف وسببه ونوع التبديل.
 * - بقية الحقول: كل حقل وحده.
 */
const MEDICATION_UNIT = ['medication_id', 'medication_other', 'rituximab'] as const
const STATUS_UNIT = ['is_current', 'stop_date', 'stop_reason', 'switch_type'] as const

export const UNIT_LABELS: Record<string, string> = {
  medication: 'الدواء وملف Rituximab',
  status: 'حالة العلاج والإيقاف والتبديل',
}

export function treatmentUnits(values: TreatmentFormValues): Record<string, unknown> {
  const units: Record<string, unknown> = {
    medication: { medication_id: values.medication_id, medication_other: values.medication_other, rituximab: values.rituximab },
    status: { is_current: values.is_current, stop_date: values.stop_date, stop_reason: values.stop_reason, switch_type: values.switch_type },
  }
  for (const [key, value] of Object.entries(values)) {
    if ((MEDICATION_UNIT as readonly string[]).includes(key) || (STATUS_UNIT as readonly string[]).includes(key)) continue
    units[key] = value
  }
  return units
}

export function formFromUnits(units: Record<string, unknown>): TreatmentFormValues {
  const medication = units.medication as Pick<TreatmentFormValues, 'medication_id' | 'medication_other' | 'rituximab'>
  const status = units.status as Pick<TreatmentFormValues, 'is_current' | 'stop_date' | 'stop_reason' | 'switch_type'>
  const rest = Object.fromEntries(Object.entries(units).filter(([key]) => key !== 'medication' && key !== 'status')) as Partial<TreatmentFormValues>
  return emptyTreatmentForm({ ...rest, ...status, medication_id: medication.medication_id, medication_other: medication.medication_other, rituximab: medication.rituximab })
}

export const labelForUnit = (key: string) => UNIT_LABELS[key] ?? FIELD_LABELS[key] ?? key

/* ───────────── السجل ───────────── */

export type HistoryRow = Pick<TreatmentRecord, 'id' | 'medication_name' | 'is_current' | 'start_date' | 'stop_date' | 'stop_reason'>

export type HistoryFilters = { medication: string; status: '' | 'current' | 'past'; stopReason: string; from: string; to: string }
export const NO_HISTORY_FILTERS: HistoryFilters = { medication: '', status: '', stopReason: '', from: '', to: '' }

export const hasHistoryFilters = (filters: HistoryFilters) => Object.values(filters).some((value) => value !== '')

/**
 * تصفية محلية بترتيب الخادم. الفترة على تاريخ البدء (من/إلى شاملتان)، وعلاج بلا تاريخ بدء لا يطابق فترة محددة.
 * سبب الإيقاف 'none' = لم يُسجَّل سبب.
 */
export function filterHistory<T extends HistoryRow>(rows: readonly T[], filters: HistoryFilters): T[] {
  return rows.filter((row) => {
    if (filters.medication && row.medication_name !== filters.medication) return false
    if (filters.status === 'current' && !row.is_current) return false
    if (filters.status === 'past' && row.is_current) return false
    if (filters.stopReason === 'none' && row.stop_reason) return false
    if (filters.stopReason && filters.stopReason !== 'none' && row.stop_reason !== filters.stopReason) return false
    if ((filters.from || filters.to) && !row.start_date) return false
    if (filters.from && (row.start_date ?? '') < filters.from) return false
    if (filters.to && (row.start_date ?? '') > filters.to) return false
    return true
  })
}

/** الأعداد كما سُجّلت فقط: لا مؤشرات لا تدعمها البيانات */
export function treatmentSummary(rows: readonly HistoryRow[]) {
  const current = rows.filter((row) => row.is_current)
  const starts = current.map((row) => row.start_date).filter((date): date is string => Boolean(date)).sort()
  return { current: current.length, past: rows.length - current.length, latestCurrentStart: starts[starts.length - 1] ?? null }
}
