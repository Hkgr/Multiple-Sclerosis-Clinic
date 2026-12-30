/*
 * منطق التحاليل المخبرية (2.1 و3.3 و5.3) دون واجهة ولا استيراد (tests/lab-logic.test.mjs):
 * التحويل بين ردّ الخادم وقيم النموذج وجسم POST/PUT، والتحقق كما في LabPanelRequest وLabValues، ومفاتيح أخطاء الخادم،
 * ووحدات الدمج عند التعارض، والتصفية، وآخر النتائج، والمقارنة، والجدول الزمني، ونقاط المخطط.
 * تعريفات التحاليل (الرمز والاسم والوحدة ونوع النتيجة والمجموعة وأكبر قيمة للوحدة) تأتي من /lookups لا من هنا.
 * لا قاعدة طبية: لا مدى مرجعي، ولا تشخيص، ولا توصية، ولا جاهزية، ولا تفسير تلقائي، ولا لون «طبيعي/غير طبيعي».
 * القيم في النموذج نصوص: '' = لم يُسجّل (لا يُرسل)، و'0' صفر مسجّل. نعم/لا: 'true' | 'false' | ''.
 */

export type Tri = '' | 'true' | 'false'
type Maybe<T> = T | null | undefined

/** تعريف تحليل كما في /lookups (lab_tests). max: أكبر قيمة تقبلها الوحدة لكشف خطأ الوحدة، لا حدّ طبي */
export type LabTestDef = {
  code: string
  name_ar: string
  name_en: string
  unit?: Maybe<string>
  result_type: string
  sort_order?: Maybe<number>
  max?: Maybe<number>
  group?: Maybe<string>
  /** أوقفت العيادة إدخاله (IgG الكلي): لا قيمة جديدة، والمحفوظ يُعرض ويبقى كما هو */
  retired?: Maybe<boolean>
  /** تحليل رقمي يقبل «لم يُجرَ» (فيتامين D): القيمة 'not_done' لا صفر ولا فراغ */
  allows_not_done?: Maybe<boolean>
}

export type LabValue = number | string | null
export type LabResultRow = { code: string; value: LabValue }

/** التحليل كما يعيده LabPanelResource */
export type LabRecord = {
  id: number
  panel_date: string
  context: string
  treatment_id?: Maybe<number>
  infusion_id?: Maybe<number>
  recent_infection?: Maybe<boolean>
  recent_infection_details?: Maybe<string>
  other_tests?: Maybe<string>
  interpretation?: Maybe<string>
  results: readonly LabResultRow[]
  treatment?: Maybe<{ id: number; deleted?: boolean }>
  infusion?: Maybe<{ id: number; infusion_date?: Maybe<string>; deleted?: boolean }>
  revision?: Maybe<string>
}

export type LabFormValues = {
  panel_date: string
  context: string
  treatment_id: string
  infusion_id: string
  recent_infection: Tri
  recent_infection_details: string
  other_tests: string
  interpretation: string
  /** رمز التحليل → القيمة كنص. '' = لم يُسجّل. يشمل تحاليل محفوظة لا تعرفها القوائم، فلا تضيع عند التعديل */
  results: Record<string, string>
}

export type LabBody = {
  panel_date: string
  context: string
  treatment_id: number | null
  infusion_id: number | null
  recent_infection: boolean | null
  recent_infection_details: string | null
  other_tests: string | null
  interpretation: string | null
  results: LabResultRow[]
  revision?: string
}

export const TEXT_MAX = 5000
export const DETAILS_MAX = 255
export const RESULT_TEXT_MAX = 255
export const MIN_DATE = '1950-01-01'
export const QUALITATIVE = ['negative', 'positive', 'not_done'] as const
export const QUALITATIVE_LABELS: Record<string, string> = { negative: 'سلبي', positive: 'إيجابي', not_done: 'لم يُجرَ' }
/** بطاقات آخر النتائج في صفحة التحاليل (ترتيب العرض فقط، والتعريفات من القوائم) */
export const CARD_CODES = ['WBC', 'HB', 'PLT', 'ANC', 'ALC'] as const
/** «لم يُجرَ»: قيمة محفوظة، وليست صفراً ولا «لم يُسجّل» */
export const NOT_DONE = 'not_done'
/** أعمدة سجل التحاليل */
export const LIST_CODES = ['WBC', 'HB', 'PLT', 'ANC', 'ALC'] as const
/** السياقات التي يرتبط بها كل نوع ربط، كما في LabPanelRequest (prohibited_unless) */
export const LINK_CONTEXT = { treatment_id: 'pre_treatment', infusion_id: 'infusion' } as const

const str = (value: Maybe<string | number>) => (value === null || value === undefined ? '' : String(value))
const text = (value: string) => (value.trim() === '' ? null : value.trim())

/** الأرقام العربية والفارسية إلى لاتينية، والفاصلة العشرية العربية إلى نقطة */
export function asciiDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.')
    .trim()
}

/** رقم غير سالب بثلاث منازل عشرية على الأكثر، بلا أس ولا NaN ولا Infinity */
const NUMBER = /^\d+(\.\d{1,3})?$/
const LONG_NUMBER = /^\d+\.\d{4,}$/

/** القيمة الرقمية كما تُعرض وتُكتب: '4.125' لا '4.125000' */
export const numberText = (value: Maybe<number | string>) => {
  if (value === null || value === undefined || value === '') return ''
  const number = Number(value)
  return Number.isFinite(number) ? String(number) : String(value)
}

export const sortTests = <T extends Pick<LabTestDef, 'code' | 'sort_order'>>(tests: readonly T[]): T[] =>
  [...tests].sort((a, b) => (a.sort_order ?? 999) - (b.sort_order ?? 999) || a.code.localeCompare(b.code))

const defOf = (tests: readonly LabTestDef[], code: string) => tests.find((test) => test.code === code)

const hasValue = (value: LabValue | undefined) => value !== undefined && value !== null && value !== ''

/** التحاليل المعروضة لتحاليل المريض: المعتمدة للإدخال، والموقوفة فقط إن كان لها قيمة محفوظة (تاريخية) */
export function testsInUse<T extends Pick<LabRecord, 'results'>>(tests: readonly LabTestDef[], panels: readonly T[]): LabTestDef[] {
  return tests.filter((test) => !test.retired || panels.some((panel) => panel.results.some((row) => row.code === test.code && hasValue(row.value))))
}

/** القيمة المحفوظة كما تُكتب في النموذج: الرقمية بلا أصفار زائدة، والوصفية كما هي */
function valueText(def: LabTestDef | undefined, value: LabValue): string {
  if (value === null || value === undefined) return ''
  if (def?.result_type === 'numeric' || (!def && typeof value === 'number')) return numberText(value)
  return String(value)
}

export function emptyLabForm(overrides: Partial<LabFormValues> = {}): LabFormValues {
  return {
    panel_date: '',
    context: '',
    treatment_id: '',
    infusion_id: '',
    recent_infection: '',
    recent_infection_details: '',
    other_tests: '',
    interpretation: '',
    results: {},
    ...overrides,
  }
}

export function labToForm(record: LabRecord, tests: readonly LabTestDef[]): LabFormValues {
  const results: Record<string, string> = {}
  for (const row of record.results) results[row.code] = valueText(defOf(tests, row.code), row.value)
  return {
    panel_date: record.panel_date,
    context: record.context,
    treatment_id: str(record.treatment_id),
    infusion_id: str(record.infusion_id),
    recent_infection: record.recent_infection === true ? 'true' : record.recent_infection === false ? 'false' : '',
    recent_infection_details: str(record.recent_infection_details),
    other_tests: str(record.other_tests),
    interpretation: str(record.interpretation),
    results,
  }
}

/** قيمة النتيجة في الجسم حسب نوعها في القوائم. تحليل لا تعرفه القوائم يُرسل كما حُفظ (رقماً إن كان رقماً) */
function resultValue(def: LabTestDef | undefined, raw: string, original: LabValue | undefined): LabValue {
  const trimmed = raw.trim()
  // الموقوف يُرسل كما حُفظ تماماً (الخادم يقبله كما هو فقط)
  if (def?.retired && original !== undefined && original !== null && valueText(def, original) === trimmed) return original
  if (def?.result_type === 'numeric' && trimmed === NOT_DONE && def.allows_not_done) return NOT_DONE
  if (def?.result_type === 'numeric') return Number(asciiDigits(trimmed))
  if (def) return trimmed
  if (typeof original === 'number' && valueText(undefined, original) === trimmed) return original
  return trimmed
}

/**
 * الجسم الكامل لـ POST/PUT. كل الحقول حاضرة (التعديل كامل: FormRules::optional يطلب حضورها)، فلا يُفرغ شيء لم يُعرض.
 * الربط بعلاج أو جلسة يُرسل في سياقه فقط. النتائج الفارغة لا تُرسل أبداً (لا تُرسل صفراً). الترتيب ثابت بترتيب القوائم.
 */
export function toLabPayload(values: LabFormValues, tests: readonly LabTestDef[], options: { revision?: string; saved?: readonly LabResultRow[] } = {}): LabBody {
  const order = new Map(sortTests(tests).map((test, index) => [test.code, index]))
  const codes = Object.keys(values.results)
    .filter((code) => values.results[code].trim() !== '')
    .sort((a, b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999) || a.localeCompare(b))
  const infection = values.recent_infection === 'true' ? true : values.recent_infection === 'false' ? false : null
  const body: LabBody = {
    panel_date: values.panel_date,
    context: values.context,
    treatment_id: values.context === LINK_CONTEXT.treatment_id && values.treatment_id !== '' ? Number(values.treatment_id) : null,
    infusion_id: values.context === LINK_CONTEXT.infusion_id && values.infusion_id !== '' ? Number(values.infusion_id) : null,
    recent_infection: infection,
    recent_infection_details: infection === true ? text(values.recent_infection_details) : null,
    other_tests: text(values.other_tests),
    interpretation: text(values.interpretation),
    results: codes.map((code) => ({ code, value: resultValue(defOf(tests, code), values.results[code], options.saved?.find((row) => row.code === code)?.value) })),
  }
  if (options.revision !== undefined) body.revision = options.revision
  return body
}

/** قيم مدخلة في حقول لم تعد تنطبق، فلن تُرسل: تُعرض للتأكيد قبل الحفظ، ولا تُمسح بصمت */
export function hiddenLosses(values: LabFormValues): string[] {
  const lost: string[] = []
  if (values.recent_infection !== 'true' && values.recent_infection_details.trim() !== '') lost.push('recent_infection_details')
  if (values.context !== LINK_CONTEXT.treatment_id && values.treatment_id !== '') lost.push('treatment_id')
  if (values.context !== LINK_CONTEXT.infusion_id && values.infusion_id !== '') lost.push('infusion_id')
  return lost
}

export type ValidationContext = {
  today: string
  tests: readonly LabTestDef[]
  contexts: readonly string[]
  /** تعديل سجل قائم: التفسير وحده يكفي ليبقى السجل قابلاً للتعديل (كما في الخادم) */
  existing: boolean
  /** نتائج النسخة المحفوظة: قيمة تحليل موقوف تُقبل كما حُفظت فقط */
  saved?: readonly LabResultRow[]
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** قواعد LabPanelRequest وLabValues نفسها. الرسائل بالعربية والحقول بمساراتها في النموذج (results.WBC) */
export function validateLab(values: LabFormValues, context: ValidationContext): Record<string, string> {
  const errors: Record<string, string> = {}
  const date = values.panel_date.trim()
  if (date === '') errors.panel_date = 'تاريخ التحليل مطلوب.'
  else if (!DATE.test(date)) errors.panel_date = 'التاريخ غير صحيح.'
  else if (date > context.today) errors.panel_date = 'لا يكون تاريخ التحليل في المستقبل.'
  else if (date <= MIN_DATE) errors.panel_date = 'التاريخ قديم جداً، تحقق منه.'

  if (values.context === '') errors.context = 'اختر سياق التحليل.'
  else if (context.contexts.length && !context.contexts.includes(values.context)) errors.context = 'سياق غير معروف.'

  if (values.recent_infection === 'true' && values.recent_infection_details.length > DETAILS_MAX) errors.recent_infection_details = `التفاصيل حتى ${DETAILS_MAX} حرف.`
  if (values.other_tests.length > TEXT_MAX) errors.other_tests = `حتى ${TEXT_MAX} حرف.`
  if (values.interpretation.length > TEXT_MAX) errors.interpretation = `حتى ${TEXT_MAX} حرف.`

  const numbers: Record<string, number> = {}
  for (const [code, raw] of Object.entries(values.results)) {
    const value = raw.trim()
    if (value === '') continue
    const def = defOf(context.tests, code)
    const name = def?.name_en ?? code
    if (!def) continue // محفوظ ولا تعرفه القوائم: يُرسل كما هو ويحكم الخادم
    if (def.retired) {
      const stored = context.saved?.find((row) => row.code === code)?.value
      if (stored === undefined || stored === null || valueText(def, stored) !== value) errors[`results.${code}`] = `أوقفت العيادة إدخال ${name}، فلا تُقبل له قيمة جديدة. القيمة المحفوظة سابقاً تبقى كما هي.`
      continue
    }
    if (def.result_type === 'numeric' && value === NOT_DONE) {
      if (!def.allows_not_done) errors[`results.${code}`] = `قيمة ${name} رقم لا يقل عن صفر.`
      continue
    }
    if (def.result_type === 'numeric') {
      const ascii = asciiDigits(value)
      if (LONG_NUMBER.test(ascii)) errors[`results.${code}`] = `${name}: ثلاث منازل عشرية على الأكثر.`
      else if (!NUMBER.test(ascii)) errors[`results.${code}`] = `قيمة ${name} رقم لا يقل عن صفر.`
      else if (def.max != null && Number(ascii) > def.max) errors[`results.${code}`] = `قيمة ${name} كبيرة جداً. تأكد أنها بوحدة ${def.unit ?? ''}.`.replace(' .', '.')
      else numbers[code] = Number(ascii)
    } else if (def.result_type === 'qualitative') {
      if (!(QUALITATIVE as readonly string[]).includes(value)) errors[`results.${code}`] = `اختر نتيجة ${name}.`
    } else if (value.length > RESULT_TEXT_MAX) errors[`results.${code}`] = `${name}: حتى ${RESULT_TEXT_MAX} حرف.`
  }

  // العدلات واللمفاويات جزء من الكريات البيض (LabValues::check)، وتُفحص فقط إن لم يكن في النتائج خطأ آخر
  const wbc = numbers.WBC
  if (wbc !== undefined && !Object.keys(errors).some((key) => key.startsWith('results.'))) {
    for (const code of ['ANC', 'ALC']) {
      if (numbers[code] !== undefined && numbers[code] > wbc) errors[`results.${code}`] = `${code} لا يمكن أن يتجاوز الكريات البيض (WBC). تأكد من الوحدة: ×10³/µL.`
    }
  }

  const hasResult = Object.values(values.results).some((raw) => raw.trim() !== '')
  if (!hasResult && values.other_tests.trim() === '' && values.recent_infection === '' && !(context.existing && values.interpretation.trim() !== '')) {
    errors.results = 'أدخل نتيجة تحليل واحدة على الأقل، أو تحاليل أخرى، أو حالة العدوى الحديثة.'
  }
  return errors
}

/** أخطاء مسطّحة (results.WBC) إلى بنية react-hook-form */
export function nestErrors(flat: Record<string, string>): Record<string, unknown> {
  const nested: Record<string, unknown> = {}
  for (const [path, message] of Object.entries(flat)) {
    const parts = path.split('.')
    let node = nested
    for (const part of parts.slice(0, -1)) {
      node[part] = (node[part] as Record<string, unknown> | undefined) ?? {}
      node = node[part] as Record<string, unknown>
    }
    node[parts[parts.length - 1]] = { type: 'validate', message }
  }
  return nested
}

const FIELD_LABELS: Record<string, string> = {
  panel_date: 'تاريخ التحليل',
  context: 'السياق',
  treatment_id: 'العلاج المرتبط',
  infusion_id: 'جلسة التسريب المرتبطة',
  recent_infection: 'عدوى حديثة',
  recent_infection_details: 'تفاصيل العدوى',
  other_tests: 'تحاليل أخرى',
  interpretation: 'التفسير والمراجعة',
  results: 'النتائج',
}

export function fieldLabel(path: string, tests: readonly LabTestDef[] = []): string {
  if (path.startsWith('results.')) {
    const code = path.slice('results.'.length)
    const def = defOf(tests, code)
    return def ? `${def.name_ar} (${code})` : code
  }
  return FIELD_LABELS[path] ?? path
}

/**
 * مفتاح خطأ الخادم إلى حقل النموذج بالرمز المرسل في ذلك الموضع: results.2.value → results.<رمز السطر 2 في الجسم المرسل>.
 * ما لا يقابله حقل يُعرض رسالة عامة (null).
 */
export function formPathForServerKey(key: string, body: Readonly<LabBody> | null): string | null {
  const parts = key.split('.')
  if (parts[0] === 'results') {
    if (parts.length === 1) return 'results'
    const row = body?.results[Number(parts[1])]
    return row ? `results.${row.code}` : 'results'
  }
  return key in FIELD_LABELS && key !== 'results' ? key : null
}

/* ───────────── الأقسام ───────────── */

export const SECTION_IDS = ['info', 'blood', 'organs', 'infection', 'other', 'review'] as const
export type SectionId = (typeof SECTION_IDS)[number]

/** قسم التحليل من مجموعته في القوائم. مجموعة لا يعرفها النموذج (أو تحليل لا تعرفه القوائم) في «نتائج أخرى» */
export function sectionOfGroup(group: Maybe<string>): SectionId {
  return group === 'blood' || group === 'organs' || group === 'infection' ? group : 'other'
}

export function sectionOf(path: string, tests: readonly LabTestDef[] = []): SectionId {
  if (path.startsWith('results.')) return sectionOfGroup(defOf(tests, path.slice('results.'.length))?.group)
  if (path === 'results') return 'blood'
  if (path === 'recent_infection' || path === 'recent_infection_details' || path === 'other_tests') return 'other'
  if (path === 'interpretation') return 'review'
  return 'info'
}

/* ───────────── وحدات الدمج عند التعارض (409 lab_changed) ───────────── */

/**
 * كل تحليل وحدة برمزه، والسياق مع العلاج والجلسة وحدة واحدة، والعدوى بتفاصيلها وحدة، والتاريخ والتفسير والتحاليل الأخرى كل منها وحدة.
 * إفراغ نتيجة تعديل مقصود ('' يختلف عن القيمة المحفوظة).
 */
export function labUnits(values: LabFormValues): Record<string, unknown> {
  const units: Record<string, unknown> = {
    panel_date: values.panel_date,
    link: { context: values.context, treatment_id: values.treatment_id, infusion_id: values.infusion_id },
    infection: { recent_infection: values.recent_infection, details: values.recent_infection === 'true' ? values.recent_infection_details.trim() : '' },
    other_tests: values.other_tests.trim(),
    interpretation: values.interpretation.trim(),
  }
  for (const [code, raw] of Object.entries(values.results)) units[`result.${code}`] = asciiDigits(raw)
  return units
}

export function formFromUnits(units: Record<string, unknown>): LabFormValues {
  const link = (units.link ?? {}) as Record<string, string>
  const infection = (units.infection ?? {}) as { recent_infection?: Tri; details?: string }
  const results: Record<string, string> = {}
  for (const [key, value] of Object.entries(units)) if (key.startsWith('result.') && typeof value === 'string' && value !== '') results[key.slice('result.'.length)] = value
  return {
    panel_date: String(units.panel_date ?? ''),
    context: link.context ?? '',
    treatment_id: link.treatment_id ?? '',
    infusion_id: link.infusion_id ?? '',
    recent_infection: infection.recent_infection ?? '',
    recent_infection_details: infection.details ?? '',
    other_tests: String(units.other_tests ?? ''),
    interpretation: String(units.interpretation ?? ''),
    results,
  }
}

export function labelForUnit(key: string, tests: readonly LabTestDef[] = []): string {
  if (key.startsWith('result.')) return fieldLabel(`results.${key.slice('result.'.length)}`, tests)
  if (key === 'link') return 'السياق والارتباط'
  if (key === 'infection') return 'العدوى الحديثة'
  return FIELD_LABELS[key] ?? key
}

/* ───────────── العرض ───────────── */

/** النتيجة كما تُعرض: الرقم بلا أصفار زائدة، والوصفية بالعربية. لا شيء = null (لم يُسجّل، لا صفر) */
export function displayValue(value: LabValue | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return numberText(value)
  if (QUALITATIVE_LABELS[value]) return QUALITATIVE_LABELS[value]
  return value
}

export const numericValue = (value: LabValue | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (!NUMBER.test(value) && !/^\d+\.\d+$/.test(value)) return null
  return Number(value)
}

export const resultOf = (panel: Pick<LabRecord, 'results'>, code: string): LabValue | undefined => panel.results.find((row) => row.code === code)?.value

type Dated = Pick<LabRecord, 'id' | 'panel_date' | 'results'>

/** الأقدم أولاً، والتحاليل في اليوم نفسه بترتيب إدخالها: ترتيب ثابت للجدول الزمني والمخطط */
export const chronological = <T extends Pick<LabRecord, 'id' | 'panel_date'>>(panels: readonly T[]): T[] =>
  [...panels].sort((a, b) => a.panel_date.localeCompare(b.panel_date) || a.id - b.id)

/** الأحدث أولاً */
export const newestFirst = <T extends Pick<LabRecord, 'id' | 'panel_date'>>(panels: readonly T[]): T[] =>
  [...panels].sort((a, b) => b.panel_date.localeCompare(a.panel_date) || b.id - a.id)

export type LatestCard = {
  code: string
  latest: { value: number; date: string; panelId: number } | null
  previous: { value: number; date: string; panelId: number } | null
  /** الفرق العددي فقط (آخر − سابق) بثلاث منازل، دون حكم أو لون */
  difference: number | null
  direction: 'up' | 'down' | 'same' | null
}

/** آخر قيمة رقمية مسجّلة لكل تحليل بتاريخها، والتي قبلها. «لم يُجرَ» والفراغ ليسا قيمة */
export function latestByTest<T extends Dated>(panels: readonly T[], codes: readonly string[]): LatestCard[] {
  const ordered = newestFirst(panels)
  return codes.map((code) => {
    const points = ordered.flatMap((panel) => {
      const value = numericValue(resultOf(panel, code))
      return value === null ? [] : [{ value, date: panel.panel_date, panelId: panel.id }]
    })
    const [latest = null, previous = null] = points
    const difference = latest && previous ? Math.round((latest.value - previous.value) * 1000) / 1000 : null
    return { code, latest, previous, difference, direction: difference === null ? null : difference > 0 ? 'up' : difference < 0 ? 'down' : 'same' }
  })
}

/* ───────────── السجل وتصفيته ───────────── */

export type ListFilters = { from: string; to: string; context: string; test: string; treatment: string; infusion: string }
export const NO_LIST_FILTERS: ListFilters = { from: '', to: '', context: '', test: '', treatment: '', infusion: '' }
export const hasListFilters = (filters: ListFilters) => Object.values(filters).some((value) => value !== '')

type Filterable = Dated & Pick<LabRecord, 'context' | 'treatment_id' | 'infusion_id'>

export function filterLabs<T extends Filterable>(panels: readonly T[], filters: ListFilters): T[] {
  return panels.filter(
    (panel) =>
      (filters.from === '' || panel.panel_date >= filters.from) &&
      (filters.to === '' || panel.panel_date <= filters.to) &&
      (filters.context === '' || panel.context === filters.context) &&
      (filters.test === '' || panel.results.some((row) => row.code === filters.test)) &&
      (filters.treatment === '' || String(panel.treatment_id ?? '') === filters.treatment) &&
      (filters.infusion === '' || String(panel.infusion_id ?? '') === filters.infusion),
  )
}

export function labSummary<T extends Pick<LabRecord, 'id' | 'panel_date'>>(panels: readonly T[]) {
  return { count: panels.length, last: newestFirst(panels)[0] ?? null }
}

/** ترقيم التحاليل المتعددة في يوم واحد: «1 من 2». تحليل وحيد في يومه = null */
export function sameDayIndex<T extends Pick<LabRecord, 'id' | 'panel_date'>>(panels: readonly T[]): Map<number, { index: number; of: number }> {
  const byDay = new Map<string, T[]>()
  for (const panel of chronological(panels)) byDay.set(panel.panel_date, [...(byDay.get(panel.panel_date) ?? []), panel])
  const result = new Map<number, { index: number; of: number }>()
  for (const list of byDay.values()) if (list.length > 1) list.forEach((panel, index) => result.set(panel.id, { index: index + 1, of: list.length }))
  return result
}

/* ───────────── الجدول الزمني ───────────── */

export type TimelineOptions = { from: string; to: string; group: string; recordedOnly: boolean }

/** الصفوف تحاليل والأعمدة تحاليل المريض بالترتيب الزمني. «المسجّل فقط» يخفي التحاليل التي لا قيمة لها في المدى */
export function timeline<T extends Dated>(panels: readonly T[], tests: readonly LabTestDef[], options: TimelineOptions) {
  const columns = chronological(panels).filter((panel) => (options.from === '' || panel.panel_date >= options.from) && (options.to === '' || panel.panel_date <= options.to))
  const known = new Set(tests.map((test) => test.code))
  const extra = [...new Set(columns.flatMap((panel) => panel.results.map((row) => row.code)))].filter((code) => !known.has(code)).sort()
  const defs: LabTestDef[] = [...sortTests(tests), ...extra.map((code) => ({ code, name_ar: code, name_en: code, result_type: 'text', group: 'other' }))]
  const rows = defs
    .filter((def) => options.group === '' || sectionOfGroup(def.group) === options.group)
    .map((def) => ({ def, values: columns.map((panel) => resultOf(panel, def.code)) }))
    // الموقوف (IgG الكلي) صفاً فقط حين له قيمة تاريخية في المدى
    .filter((row) => (!options.recordedOnly && !row.def.retired) || row.values.some(hasValue))
  return { columns, rows }
}

/* ───────────── المقارنة ───────────── */

export type CompareRow = {
  code: string
  def: LabTestDef | undefined
  first: LabValue | undefined
  second: LabValue | undefined
  /** للرقمين فقط، بالوحدة نفسها: الثاني − الأول. لا نسبة ولا حكم */
  difference: number | null
  /** للوصفية: تغيّرت أم لا، نصاً. null حين تغيب إحدى القيمتين */
  changed: boolean | null
}

export function compareLabs(first: Pick<LabRecord, 'results'>, second: Pick<LabRecord, 'results'>, tests: readonly LabTestDef[]): CompareRow[] {
  const order = new Map(sortTests(tests).map((test, index) => [test.code, index]))
  const codes = [...new Set([...first.results, ...second.results].map((row) => row.code))].sort((a, b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999) || a.localeCompare(b))
  return codes.map((code) => {
    const def = defOf(tests, code)
    const a = resultOf(first, code)
    const b = resultOf(second, code)
    const numeric = def?.result_type === 'numeric'
    const x = numeric ? numericValue(a) : null
    const y = numeric ? numericValue(b) : null
    // «لم يُجرَ» في تحليل رقمي ليس رقماً: لا فرق عددي معه، بل «تغيّرت» أو «دون تغيير» نصاً
    const textual = !numeric || x === null || y === null
    return {
      code,
      def,
      first: a,
      second: b,
      difference: x !== null && y !== null ? Math.round((y - x) * 1000) / 1000 : null,
      changed: textual && hasValue(a) && hasValue(b) ? a !== b : null,
    }
  })
}

/* ───────────── المخطط ───────────── */

export type ChartPoint = { panelId: number; date: string; value: number; sameDay: { index: number; of: number } | null; context: string }

/** نقاط تحليل رقمي واحد بالترتيب الزمني ضمن المدى. لا صفر لقيمة غائبة، و«لم يُجرَ» ليس نقطة */
export function chartSeries<T extends Filterable>(panels: readonly T[], code: string, range: { from: string; to: string }): ChartPoint[] {
  const inRange = chronological(panels).filter((panel) => (range.from === '' || panel.panel_date >= range.from) && (range.to === '' || panel.panel_date <= range.to))
  const withValue = inRange.flatMap((panel) => {
    const value = numericValue(resultOf(panel, code))
    return value === null ? [] : [{ panel, value }]
  })
  const days = sameDayIndex(withValue.map(({ panel }) => panel))
  return withValue.map(({ panel, value }) => ({ panelId: panel.id, date: panel.panel_date, value, sameDay: days.get(panel.id) ?? null, context: panel.context }))
}

/** مدى المحور من القيم نفسها (لا مدى مرجعي): من الصفر أو أقل قيمة، إلى أعلى قيمة مع هامش، بخطوات مقروءة */
export function axisFor(values: readonly number[]): { min: number; max: number; ticks: number[] } {
  if (values.length === 0) return { min: 0, max: 1, ticks: [0, 0.5, 1] }
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || Math.abs(high) || 1
  const rough = span / 4
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rough) ?? rough
  const min = Math.max(0, Math.floor((low - (high === low ? step : 0)) / step) * step)
  const max = Math.ceil((high + (high === low ? step : 0)) / step) * step
  const ticks: number[] = []
  for (let tick = min; tick <= max + step / 1000; tick += step) ticks.push(Math.round(tick * 1000) / 1000)
  return { min, max, ticks }
}

/** أيام بين تاريخين (للمحور الزمني الحقيقي) */
export const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
