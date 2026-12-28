import { z } from 'zod'
import { toAsciiDigits } from '../../../lib/digits'
import { clinicToday, clinicYear } from '../../../lib/format'
import type { DiagnosticTestRule } from '../../lookups/api'
import type { JsonBody } from '../api'

/*
 * نموذج تسجيل مريض: القيم نصوص كما في الحقول، ثم toPayload يبني طلب POST /patients.
 * قاعدة عامة: الحقل الفارغ يُحذف من الطلب (لا null ولا 0 ولا false ولا unknown).
 * «لم يُسجَّل» (فارغ) يختلف عن «لا» وعن «غير معروف»: الأخيران خياران صريحان.
 */

export const FINDING_CATEGORIES = ['dx_evidence', 'dis_region', 'dit_evidence', 'dx_supportive', 'exclusion_test'] as const
export type FindingCategory = (typeof FINDING_CATEGORIES)[number]
/** القوائم التي فيها خيار «أخرى» يحتاج تفصيلاً */
export const FINDING_OTHER: Partial<Record<FindingCategory, true>> = { dx_evidence: true, dit_evidence: true, exclusion_test: true }

/** حقول فحوص 1.4 الرقمية وحدودها كما في الخادم (FormRules::diagnosticTest) */
export const NUMERIC_TEST_FIELDS = {
  kflc_index: { min: 0, max: 99999, integer: false },
  rnfl_right_um: { min: 1, max: 500, integer: false },
  rnfl_left_um: { min: 1, max: 500, integer: false },
} as const
type NumericTestField = keyof typeof NUMERIC_TEST_FIELDS
export const NOT_DONE = 'not_done'

export type DiagnosticTestValues = {
  result: string
  method: string
  test_date: string
  kflc_index: string
  rnfl_right_um: string
  rnfl_left_um: string
  notes: string
}
const emptyTest = (): DiagnosticTestValues => ({ result: '', method: '', test_date: '', kflc_index: '', rnfl_right_um: '', rnfl_left_um: '', notes: '' })

export type DatePrecision = '' | 'day' | 'month' | 'year'
export type YesNo = '' | 'yes' | 'no'

export type PatientFormValues = {
  // 01 الحقول الستة الإلزامية
  national_id: string
  full_name: string
  sex: string
  hospital_id: string
  registration_precision: Exclude<DatePrecision, ''>
  registration_date: string
  registration_month: string
  registration_year: string
  diagnosis: string
  diagnosis_other: string
  // 02 المعلومات الشخصية والاجتماعية
  phone: string
  relative_phone: string
  governorate: string
  area_type: string
  birth_year: string
  birth_month: string
  marital_status: string
  education_level: string
  occupation: string
  employment_status: string
  smoking_status: string
  pack_years: string
  height_cm: string
  weight_kg: string
  family_history_ms: string
  ebv_history: string
  reproductive_status: string
  follow_up_status: string
  follow_up_status_date: string
  notes: string
  // 03 الأمراض المرافقة والحساسية والأدوية
  no_comorbidities: boolean
  comorbidity_codes: string[]
  comorbidity_details: Record<string, string>
  no_known_allergies: boolean
  /** record_id: سطر محفوظ من قبل (عند التعديل). سطر بلا record_id يُضاف، وسطر محذوف من القائمة يُحذف */
  allergies: { allergen: string; reaction: string; record_id?: number }[]
  medications: { drug_name: string; dose: string; is_current: boolean; record_id?: number }[]
  // 04 تاريخ المرض
  first_symptom_year: string
  first_symptom_month: string
  first_attack_severity: string
  first_attack_recovery: string
  prior_dmt: string
  relapses_before_registration: string
  relapses_12m_before_registration: string
  symptom_codes: string[]
  symptom_details: Record<string, string>
  // 05 التشخيص ونمط المرض
  phenotype: string
  disease_activity: string
  date_precision: DatePrecision
  date_day: string
  date_month: string
  date_year: string
  // 06 أساس التشخيص والفحوص
  mcdonald_2024_met: string
  diagnostic_pathway: string
  dis_met: YesNo
  dit_met: string
  alternatives_excluded: string
  diagnosis_notes: string
  findings: Record<FindingCategory, string[]>
  finding_other: Partial<Record<FindingCategory, string>>
  /**
   * تفاصيل محفوظة لأسس لا يعرض النموذج حقل تفاصيلها (كل رمز غير «أخرى»)، بمفتاح findingKey(الفئة، الرمز).
   * تبقى كما هي ما دام الرمز مختاراً، فالتصحيح لا يمسح ما لم يعدّله الطبيب. إلغاء اختيار الرمز يزيلها معه.
   */
  finding_details: Record<string, string>
  tests: Record<string, DiagnosticTestValues>
  // 07 الموافقة البحثية والمرفقات
  research_consent: YesNo
  consent_date: string
  /** يبقى في ذاكرة الصفحة فقط، ويُرفع بطلب مستقل بعد حفظ المريض */
  consent_file: File | null
}

export function emptyPatientForm(testRules: DiagnosticTestRule[]): PatientFormValues {
  return {
    national_id: '',
    full_name: '',
    sex: '',
    hospital_id: '',
    registration_precision: 'day',
    registration_date: clinicToday(),
    registration_month: '',
    registration_year: '',
    diagnosis: '',
    diagnosis_other: '',
    phone: '',
    relative_phone: '',
    governorate: '',
    area_type: '',
    birth_year: '',
    birth_month: '',
    marital_status: '',
    education_level: '',
    occupation: '',
    employment_status: '',
    smoking_status: '',
    pack_years: '',
    height_cm: '',
    weight_kg: '',
    family_history_ms: '',
    ebv_history: '',
    reproductive_status: '',
    follow_up_status: '',
    follow_up_status_date: '',
    notes: '',
    no_comorbidities: false,
    comorbidity_codes: [],
    comorbidity_details: {},
    no_known_allergies: false,
    allergies: [],
    medications: [],
    first_symptom_year: '',
    first_symptom_month: '',
    first_attack_severity: '',
    first_attack_recovery: '',
    prior_dmt: '',
    relapses_before_registration: '',
    relapses_12m_before_registration: '',
    symptom_codes: [],
    symptom_details: {},
    phenotype: '',
    disease_activity: '',
    date_precision: '',
    date_day: '',
    date_month: '',
    date_year: '',
    mcdonald_2024_met: '',
    diagnostic_pathway: '',
    dis_met: '',
    dit_met: '',
    alternatives_excluded: '',
    diagnosis_notes: '',
    findings: { dx_evidence: [], dis_region: [], dit_evidence: [], dx_supportive: [], exclusion_test: [] },
    finding_other: {},
    finding_details: {},
    tests: Object.fromEntries(testRules.map((rule) => [rule.code, emptyTest()])),
    research_consent: '',
    consent_date: '',
    consent_file: null,
  }
}

/* ───────────── الأقسام: لفتح القسم الذي فيه خطأ وعدّ أخطائه ───────────── */

export const SECTION_IDS = ['core', 'personal', 'lists', 'history', 'diagnosis', 'basis', 'consent'] as const
export type SectionId = (typeof SECTION_IDS)[number]

const SECTION_FIELDS: Record<Exclude<SectionId, 'core'>, string[]> = {
  personal: [
    'phone', 'relative_phone', 'governorate', 'area_type', 'birth_year', 'birth_month', 'marital_status',
    'education_level', 'occupation', 'employment_status', 'smoking_status', 'pack_years', 'height_cm', 'weight_kg',
    'family_history_ms', 'ebv_history', 'reproductive_status', 'follow_up_status', 'follow_up_status_date', 'notes',
  ],
  lists: ['no_comorbidities', 'comorbidity_codes', 'comorbidity_details', 'no_known_allergies', 'allergies', 'medications'],
  history: [
    'first_symptom_year', 'first_symptom_month', 'first_attack_severity', 'first_attack_recovery', 'prior_dmt',
    'relapses_before_registration', 'relapses_12m_before_registration', 'symptom_codes', 'symptom_details',
  ],
  diagnosis: ['phenotype', 'disease_activity', 'date_precision', 'date_day', 'date_month', 'date_year'],
  basis: [
    'mcdonald_2024_met', 'diagnostic_pathway', 'dis_met', 'dit_met', 'alternatives_excluded', 'diagnosis_notes',
    'findings', 'finding_other', 'finding_details', 'findings_error', 'tests',
  ],
  consent: ['research_consent', 'consent_date', 'consent_file'],
}

export function sectionOf(path: string): SectionId {
  const root = path.split('.')[0]
  for (const [section, fields] of Object.entries(SECTION_FIELDS)) {
    if (fields.includes(root)) return section as SectionId
  }
  return 'core'
}

/* ───────────── أدوات القيم ───────────── */

const clean = (value: string) => toAsciiDigits(value).trim()
const isBlank = (value: string) => clean(value) === ''
const INTEGER = /^\d+$/
const DECIMAL = /^\d+(\.\d+)?$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function validDate(value: string) {
  if (!ISO_DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** تاريخ حدث مضى: بعد الحد الأدنى (حصراً كما في الخادم) وحتى اليوم بتوقيت دمشق */
function pastDateIssue(value: string, after: string): string | null {
  if (!validDate(value)) return 'أدخل تاريخاً صحيحاً.'
  if (value <= after) return 'التاريخ قديم جداً.'
  if (value > clinicToday()) return 'التاريخ لا يمكن أن يكون في المستقبل.'
  return null
}

function rangeIssue(value: string, { min, max, integer }: { min: number; max: number; integer: boolean }): string | null {
  const text = clean(value)
  if (!(integer ? INTEGER : DECIMAL).test(text)) return integer ? 'أدخل رقماً صحيحاً.' : 'أدخل رقماً.'
  const number = Number(text)
  if (number < min || number > max) return `القيمة بين ${min} و${max}.`
  return null
}

const pad = (value: string) => clean(value).padStart(2, '0')

type PartialDate = { date: string; precision: Exclude<DatePrecision, ''> }

/** تاريخ بدقة الشهر أو السنة: يُحفظ أول يوم منهما مع الدقة، ولا يُعرض كيوم معروف */
function partialDate(precision: DatePrecision, day: string, month: string, year: string): PartialDate | null {
  switch (precision) {
    case 'day':
      return isBlank(day) ? null : { date: clean(day), precision: 'day' }
    case 'month':
      return isBlank(year) || isBlank(month) ? null : { date: `${clean(year)}-${pad(month)}-01`, precision: 'month' }
    case 'year':
      return isBlank(year) ? null : { date: `${clean(year)}-01-01`, precision: 'year' }
    default:
      return null
  }
}

export const diagnosisDate = (values: PatientFormValues) => partialDate(values.date_precision, values.date_day, values.date_month, values.date_year)
export const registrationDate = (values: PatientFormValues) =>
  partialDate(values.registration_precision, values.registration_date, values.registration_month, values.registration_year)

/** فحص لم يُجرَ: تُخفى حقوله الأخرى ولا تُرسل، وتبقى الملاحظات */
export const testIsNotDone = (test: DiagnosticTestValues) => test.result === NOT_DONE

/* ───────────── التحقق في المتصفح (الخادم يبقى المرجع) ───────────── */

type Issue = { path: (string | number)[]; message: string }

/**
 * create: تسجيل مريض جديد (مع التشخيص).
 * edit: تعديل مريض مسجّل. التشخيص مطلوب فقط إن كان يُعدَّل في الصفحة (withDiagnosis)، والفحوص لا تُعدَّل هنا.
 */
export type FormMode = 'create' | 'edit'

function validate(values: PatientFormValues, testRules: DiagnosticTestRule[], mode: FormMode, withDiagnosis: boolean): Issue[] {
  const issues: Issue[] = []
  const add = (path: string | (string | number)[], message: string) =>
    issues.push({ path: Array.isArray(path) ? path : path.split('.'), message })
  const thisYear = clinicYear()

  const text = (field: keyof PatientFormValues, max: number, required = false, label = '') => {
    const value = clean(String(values[field]))
    if (required && value === '') add(field, `أدخل ${label}.`)
    else if (value.length > max) add(field, `الحد الأقصى ${max} محرفاً.`)
  }
  const number = (field: keyof PatientFormValues, limits: { min: number; max: number; integer: boolean }) => {
    const value = String(values[field])
    if (isBlank(value)) return
    const issue = rangeIssue(value, limits)
    if (issue) add(field, issue)
  }
  const date = (field: keyof PatientFormValues, after = '1950-01-01') => {
    const value = clean(String(values[field]))
    if (value === '') return
    const issue = pastDateIssue(value, after)
    if (issue) add(field, issue)
  }
  /** شهر/سنة أو سنة فقط: السنة مطلوبة، والتاريخ الناتج لا يسبق الحد ولا يتجاوز اليوم */
  const partial = (precision: DatePrecision, fields: { month: keyof PatientFormValues; year: keyof PatientFormValues }, minYear: number, required: boolean) => {
    const year = String(values[fields.year])
    const month = String(values[fields.month])
    if (isBlank(year)) {
      if (required || (precision === 'month' && !isBlank(month))) add(fields.year, precision === 'month' ? 'أدخل السنة مع الشهر.' : 'أدخل السنة.')
    } else {
      const issue = rangeIssue(year, { min: minYear, max: thisYear, integer: true })
      if (issue) add(fields.year, issue)
    }
    if (precision === 'month' && isBlank(month) && (required || !isBlank(year))) add(fields.month, 'اختر الشهر، أو اختر «السنة فقط».')
  }

  // 01: الحقول الستة
  text('national_id', 30, true, 'الرقم الوطني')
  text('full_name', 150, true, 'الاسم الكامل')
  if (!values.sex) add('sex', 'اختر الجنس.')
  if (!values.hospital_id) add('hospital_id', 'اختر المستشفى.')
  if (values.registration_precision === 'day') {
    if (isBlank(values.registration_date)) add('registration_date', 'أدخل تاريخ التسجيل.')
    else date('registration_date')
  } else {
    partial(values.registration_precision, { month: 'registration_month', year: 'registration_year' }, 1951, true)
    const built = registrationDate(values)
    if (built && built.date > clinicToday() && INTEGER.test(clean(values.registration_year))) {
      add('registration_year', 'التاريخ لا يمكن أن يكون في المستقبل.')
    }
  }
  if (withDiagnosis) {
    if (!values.diagnosis) add('diagnosis', 'اختر التشخيص.')
    if (values.diagnosis === 'other') text('diagnosis_other', 150, true, 'التشخيص الآخر')
  }

  // 02
  text('phone', 30)
  text('relative_phone', 30)
  number('birth_year', { min: 1900, max: thisYear, integer: true })
  if (!isBlank(values.birth_month) && isBlank(values.birth_year)) add('birth_year', 'أدخل سنة الميلاد مع الشهر.')
  text('occupation', 100)
  number('pack_years', { min: 0, max: 300, integer: false })
  number('height_cm', { min: 30, max: 250, integer: false })
  number('weight_kg', { min: 1, max: 400, integer: false })
  // عند التعديل حالة المتابعة محفوظة دائماً (الافتراضي «قيد المتابعة»)، فلا تُفرَّغ
  if (mode === 'edit' && !values.follow_up_status) add('follow_up_status', 'اختر حالة المتابعة.')
  date('follow_up_status_date')
  text('notes', 5000)

  // 03: «لا يوجد» مع سجلات تعارض يحلّه الطبيب، ولا يُمسح شيء تلقائياً
  if (values.no_comorbidities && values.comorbidity_codes.length > 0) {
    add('no_comorbidities', 'اخترت «لا توجد أمراض مرافقة» مع أمراض محددة. ألغِ أحدهما.')
  }
  for (const code of values.comorbidity_codes) {
    if (clean(values.comorbidity_details[code] ?? '').length > 255) add(['comorbidity_details', code], 'الحد الأقصى 255 محرفاً.')
  }
  if (values.no_known_allergies && values.allergies.length > 0) {
    add('no_known_allergies', 'اخترت «لا توجد حساسية دوائية معروفة» مع حساسية مسجّلة. احذف الأسطر أو ألغِ الاختيار.')
  }
  values.allergies.forEach((row, index) => {
    if (isBlank(row.allergen)) add(['allergies', index, 'allergen'], 'أدخل مادة الحساسية أو احذف السطر.')
    else if (clean(row.allergen).length > 150) add(['allergies', index, 'allergen'], 'الحد الأقصى 150 محرفاً.')
    if (clean(row.reaction).length > 255) add(['allergies', index, 'reaction'], 'الحد الأقصى 255 محرفاً.')
  })
  values.medications.forEach((row, index) => {
    if (isBlank(row.drug_name)) add(['medications', index, 'drug_name'], 'أدخل اسم الدواء أو احذف السطر.')
    else if (clean(row.drug_name).length > 150) add(['medications', index, 'drug_name'], 'الحد الأقصى 150 محرفاً.')
    if (clean(row.dose).length > 150) add(['medications', index, 'dose'], 'الحد الأقصى 150 محرفاً.')
  })

  // 04: السنة لا تُطلب إلا مع الشهر
  number('first_symptom_year', { min: 1900, max: thisYear, integer: true })
  if (!isBlank(values.first_symptom_month) && isBlank(values.first_symptom_year)) {
    add('first_symptom_year', 'أدخل سنة أول عرض مع الشهر.')
  }
  number('relapses_before_registration', { min: 0, max: 1000, integer: true })
  number('relapses_12m_before_registration', { min: 0, max: 1000, integer: true })
  const total = clean(values.relapses_before_registration)
  const recent = clean(values.relapses_12m_before_registration)
  if (INTEGER.test(total) && INTEGER.test(recent) && Number(recent) > Number(total)) {
    add('relapses_12m_before_registration', 'انتكاسات آخر 12 شهراً لا يمكن أن تتجاوز العدد الكلي.')
  }
  for (const code of values.symptom_codes) {
    if (clean(values.symptom_details[code] ?? '').length > 255) add(['symptom_details', code], 'الحد الأقصى 255 محرفاً.')
  }

  // 05
  if (values.date_precision === 'day' && !isBlank(values.date_day)) {
    const issue = pastDateIssue(clean(values.date_day), '1900-01-01')
    if (issue) add('date_day', issue)
  }
  if (values.date_precision === 'month' || values.date_precision === 'year') {
    partial(values.date_precision, { month: 'date_month', year: 'date_year' }, 1901, false)
    const built = diagnosisDate(values)
    if (built && built.date > clinicToday() && INTEGER.test(clean(values.date_year))) add('date_year', 'التاريخ لا يمكن أن يكون في المستقبل.')
  }

  // 06
  text('diagnosis_notes', 5000)
  for (const category of FINDING_CATEGORIES) {
    if (clean(values.finding_other[category] ?? '').length > 255) add(['finding_other', category], 'الحد الأقصى 255 محرفاً.')
  }
  // الفحوص: التاريخ أو الطريقة أو الملاحظات وحدها لا تكفي، والفحص الذي لم يُجرَ بلا قيم
  for (const rule of testRules) {
    const test = values.tests[rule.code]
    if (!test) continue
    for (const issue of testIssues(test, rule)) add(['tests', rule.code, issue.field], issue.message)
  }

  // 07: الموافقة لا تُفترض، والتاريخ والملف مع «نعم» فقط
  if (values.research_consent === 'yes') date('consent_date')

  return issues
}

/**
 * فحص واحد من 1.4 بقواعد التسجيل نفسها: في نموذج التسجيل، وفي تبويب الفحوص (required = سجل يُحفظ وحده،
 * فيلزم فيه نتيجة أو قيمة). الخادم يبقى المرجع، ومنه قاعدة عدم إعادة الفحص الإيجابي.
 */
export function testIssues(test: DiagnosticTestValues, rule: DiagnosticTestRule, required = false): { field: keyof DiagnosticTestValues; message: string }[] {
  const issues: { field: keyof DiagnosticTestValues; message: string }[] = []
  if (clean(test.notes).length > 500) issues.push({ field: 'notes', message: 'الحد الأقصى 500 محرف.' })
  if (testIsNotDone(test)) return issues
  let hasValue = false
  for (const field of rule.fields) {
    if (!(field in NUMERIC_TEST_FIELDS)) continue
    const value = test[field as NumericTestField]
    if (isBlank(value)) continue
    hasValue = true
    const issue = rangeIssue(value, NUMERIC_TEST_FIELDS[field as NumericTestField])
    if (issue) issues.push({ field: field as NumericTestField, message: issue })
  }
  if (!isBlank(test.test_date)) {
    const issue = pastDateIssue(clean(test.test_date), '1950-01-01')
    if (issue) issues.push({ field: 'test_date', message: issue })
  }
  const extra = (rule.fields.includes('method') && test.method !== '') || !isBlank(test.test_date) || !isBlank(test.notes)
  if (!test.result && !hasValue && (extra || required)) {
    issues.push({ field: 'result', message: required ? 'أدخل نتيجة الفحص أو قيمته.' : 'أدخل نتيجة الفحص، أو امسح التاريخ والملاحظات.' })
  }
  return issues
}

/** التشخيص وأساسه وحدهما (القسمان 05 و06 دون الفحوص): لتصحيح التشخيص الحالي أو تسجيل تشخيص جديد */
export function diagnosisFormSchema() {
  return z.custom<PatientFormValues>().superRefine((values, context) => {
    for (const issue of validate(values, [], 'edit', true)) {
      const root = String(issue.path[0])
      const section = sectionOf(issue.path.join('.'))
      if (root === 'diagnosis' || root === 'diagnosis_other' || section === 'diagnosis' || section === 'basis') {
        context.addIssue({ code: 'custom', path: issue.path, message: issue.message })
      }
    }
  })
}

/** حقول القسمين 05 و06 في النموذج، لتفريغها عند تسجيل تشخيص جديد */
export const DIAGNOSIS_FORM_FIELDS = [
  'diagnosis', 'diagnosis_other', ...SECTION_FIELDS.diagnosis,
  ...SECTION_FIELDS.basis.filter((field) => field !== 'tests' && field !== 'findings_error'),
] as (keyof PatientFormValues)[]

/** schema لـ zodResolver: القيم تمر كما هي، والأخطاء بمساراتها في النموذج */
export function patientFormSchema(testRules: DiagnosticTestRule[], mode: FormMode = 'create', withDiagnosis = mode === 'create') {
  return z.custom<PatientFormValues>().superRefine((values, context) => {
    for (const issue of validate(values, testRules, mode, withDiagnosis)) context.addIssue({ code: 'custom', path: issue.path, message: issue.message })
  })
}

/* ───────────── بناء الطلب ───────────── */

function put(body: JsonBody, key: string, value: string) {
  const text = clean(value)
  if (text !== '') body[key] = text
}
function putNumber(body: JsonBody, key: string, value: string) {
  const text = clean(value)
  if (text !== '') body[key] = Number(text) // الصفر يبقى صفراً
}

export function toPayload(values: PatientFormValues, testRules: DiagnosticTestRule[]): JsonBody {
  const body: JsonBody = {}
  put(body, 'national_id', values.national_id)
  put(body, 'full_name', values.full_name)
  body.sex = values.sex
  body.hospital_id = Number(values.hospital_id)
  const registered = registrationDate(values)
  if (registered) {
    body.registration_date = registered.date
    body.registration_date_precision = registered.precision
  }

  // 02
  put(body, 'phone', values.phone)
  put(body, 'relative_phone', values.relative_phone)
  put(body, 'governorate', values.governorate)
  put(body, 'area_type', values.area_type)
  putNumber(body, 'birth_year', values.birth_year)
  putNumber(body, 'birth_month', values.birth_month)
  put(body, 'marital_status', values.marital_status)
  put(body, 'education_level', values.education_level)
  put(body, 'occupation', values.occupation)
  put(body, 'employment_status', values.employment_status)
  put(body, 'smoking_status', values.smoking_status)
  putNumber(body, 'pack_years', values.pack_years)
  putNumber(body, 'height_cm', values.height_cm)
  putNumber(body, 'weight_kg', values.weight_kg)
  put(body, 'family_history_ms', values.family_history_ms)
  put(body, 'ebv_history', values.ebv_history)
  // للإناث فقط: القيمة تبقى في النموذج لكنها لا تُرسل لغير الأنثى
  if (values.sex === 'female') put(body, 'reproductive_status', values.reproductive_status)
  // اختياري عند الإنشاء: يُحذف المفتاح ولا يُرسل null
  put(body, 'follow_up_status', values.follow_up_status)
  put(body, 'follow_up_status_date', values.follow_up_status_date)
  put(body, 'notes', values.notes)

  // 03: «لم يُسجّل» = لا شيء يُرسل. «لا يوجد» صريح فقط
  if (values.no_comorbidities) body.no_comorbidities = true
  if (values.comorbidity_codes.length > 0) {
    body.comorbidities = values.comorbidity_codes.map((code) => {
      const row: JsonBody = { comorbidity: code }
      put(row, 'details', values.comorbidity_details[code] ?? '')
      return row
    })
  }
  if (values.no_known_allergies) body.no_known_allergies = true
  if (values.allergies.length > 0) {
    body.allergies = values.allergies.map((item) => {
      const row: JsonBody = { allergen: clean(item.allergen) }
      put(row, 'reaction', item.reaction)
      return row
    })
  }
  if (values.medications.length > 0) {
    body.medications = values.medications.map((item) => {
      const row: JsonBody = { drug_name: clean(item.drug_name), is_current: item.is_current }
      put(row, 'dose', item.dose)
      return row
    })
  }

  // 05 و06: التشخيص. النمط مع MS فقط، والتشخيص الآخر مع «أخرى» فقط
  const diagnosis: JsonBody = { diagnosis: values.diagnosis }
  if (values.diagnosis === 'ms') put(diagnosis, 'phenotype', values.phenotype)
  if (values.diagnosis === 'other') put(diagnosis, 'diagnosis_other', values.diagnosis_other)
  put(diagnosis, 'disease_activity', values.disease_activity)
  const diagnosed = diagnosisDate(values)
  if (diagnosed) {
    diagnosis.diagnosis_date = diagnosed.date
    diagnosis.diagnosis_date_precision = diagnosed.precision
  }
  put(diagnosis, 'mcdonald_2024_met', values.mcdonald_2024_met)
  put(diagnosis, 'diagnostic_pathway', values.diagnostic_pathway)
  if (values.dis_met) diagnosis.dis_met = values.dis_met === 'yes'
  put(diagnosis, 'dit_met', values.dit_met)
  put(diagnosis, 'alternatives_excluded', values.alternatives_excluded)
  put(diagnosis, 'notes', values.diagnosis_notes)
  const findings = findingRows(values)
  if (findings.length > 0) diagnosis.findings = findings
  body.diagnosis = diagnosis

  const tests = diagnosticTestRows(values, testRules)
  if (tests.length > 0) body.diagnostic_tests = tests

  // 04: لا يُرسل إن كان فارغاً كله
  const history: JsonBody = {}
  putNumber(history, 'first_symptom_year', values.first_symptom_year)
  putNumber(history, 'first_symptom_month', values.first_symptom_month)
  put(history, 'first_attack_severity', values.first_attack_severity)
  put(history, 'first_attack_recovery', values.first_attack_recovery)
  put(history, 'prior_dmt', values.prior_dmt)
  putNumber(history, 'relapses_before_registration', values.relapses_before_registration)
  putNumber(history, 'relapses_12m_before_registration', values.relapses_12m_before_registration)
  if (values.symptom_codes.length > 0) {
    history.symptoms = [...new Set(values.symptom_codes)].map((code) => {
      const row: JsonBody = { neuro_system: code }
      put(row, 'details', values.symptom_details[code] ?? '')
      return row
    })
  }
  if (Object.keys(history).length > 0) body.history = history

  // 07: الموافقة صريحة فقط، والتاريخ مع «نعم»
  if (values.research_consent) body.research_consent = values.research_consent === 'yes'
  if (values.research_consent === 'yes') put(body, 'consent_date', values.consent_date)

  return body
}

/** طلب التعديل: مثل JsonBody، وnull فيه يمسح القيمة المحفوظة */
type UpdateValue = string | number | boolean | null | UpdateValue[] | { [key: string]: UpdateValue }
export type UpdateBody = { [key: string]: UpdateValue }

/**
 * طلب PUT /patients/{id}: البيانات الأساسية 1.1 كاملة، فالخادم يرفض حقلاً منسياً.
 * الحقل الفارغ يُرسل null (يمسح القيمة المحفوظة)، والقائمة الفارغة [].
 * الحساسية والأدوية تحمل id السطر المحفوظ: ما لا يُرسل منها يُحذف، وما بلا id يُضاف.
 */
export function toUpdatePayload(values: PatientFormValues): UpdateBody {
  const text = (value: string) => (clean(value) === '' ? null : clean(value))
  const number = (value: string) => (clean(value) === '' ? null : Number(clean(value)))
  const registered = registrationDate(values)
  const consent = values.research_consent === '' ? null : values.research_consent === 'yes'

  return {
    national_id: clean(values.national_id),
    full_name: clean(values.full_name),
    sex: values.sex,
    hospital_id: Number(values.hospital_id),
    registration_date: registered?.date ?? null,
    registration_date_precision: registered?.precision ?? values.registration_precision,
    phone: text(values.phone),
    relative_phone: text(values.relative_phone),
    governorate: text(values.governorate),
    area_type: text(values.area_type),
    birth_year: number(values.birth_year),
    birth_month: number(values.birth_month),
    marital_status: text(values.marital_status),
    education_level: text(values.education_level),
    occupation: text(values.occupation),
    employment_status: text(values.employment_status),
    smoking_status: text(values.smoking_status),
    pack_years: number(values.pack_years),
    height_cm: number(values.height_cm),
    weight_kg: number(values.weight_kg),
    family_history_ms: text(values.family_history_ms),
    ebv_history: text(values.ebv_history),
    // للإناث فقط: القيمة تُمسح لغير الأنثى
    reproductive_status: values.sex === 'female' ? text(values.reproductive_status) : null,
    follow_up_status: values.follow_up_status,
    follow_up_status_date: text(values.follow_up_status_date),
    notes: text(values.notes),
    research_consent: consent,
    consent_date: consent === true ? text(values.consent_date) : null,
    no_comorbidities: values.no_comorbidities,
    comorbidities: values.comorbidity_codes.map((code) => ({ comorbidity: code, details: text(values.comorbidity_details[code] ?? '') })),
    no_known_allergies: values.no_known_allergies,
    allergies: values.allergies.map((row) => ({
      ...(row.record_id !== undefined && { id: row.record_id }),
      allergen: clean(row.allergen),
      reaction: text(row.reaction),
    })),
    medications: values.medications.map((row) => ({
      ...(row.record_id !== undefined && { id: row.record_id }),
      drug_name: clean(row.drug_name),
      dose: text(row.dose),
      is_current: row.is_current,
    })),
  }
}

const nullableText = (value: string) => (clean(value) === '' ? null : clean(value))
const nullableNumber = (value: string) => (clean(value) === '' ? null : Number(clean(value)))

/** PUT /patients/{id}/history: كل حقول 1.2، و[] لأنواع العرض الأول إن لم يُختر شيء */
export function toHistoryPayload(values: PatientFormValues): UpdateBody {
  return {
    first_symptom_year: nullableNumber(values.first_symptom_year),
    first_symptom_month: nullableNumber(values.first_symptom_month),
    first_attack_severity: nullableText(values.first_attack_severity),
    first_attack_recovery: nullableText(values.first_attack_recovery),
    prior_dmt: nullableText(values.prior_dmt),
    relapses_before_registration: nullableNumber(values.relapses_before_registration),
    relapses_12m_before_registration: nullableNumber(values.relapses_12m_before_registration),
    symptoms: [...new Set(values.symptom_codes)].map((code) => ({ neuro_system: code, details: nullableText(values.symptom_details[code] ?? '') })),
  }
}

/**
 * التشخيص الحالي وأساسه (القسمان 05 و06 دون الفحوص) بكل حقوله، وnull للفارغ.
 * النمط مع MS فقط، والتشخيص الآخر مع «أخرى» فقط، والتاريخ بدقته.
 */
export function toDiagnosisPayload(values: PatientFormValues): UpdateBody {
  const diagnosed = diagnosisDate(values)
  return {
    diagnosis: values.diagnosis,
    diagnosis_other: values.diagnosis === 'other' ? nullableText(values.diagnosis_other) : null,
    phenotype: values.diagnosis === 'ms' ? nullableText(values.phenotype) : null,
    disease_activity: nullableText(values.disease_activity),
    diagnosis_date: diagnosed?.date ?? null,
    // الدقة مع التاريخ فقط (الخادم يجعلها day دونه)
    ...(diagnosed && { diagnosis_date_precision: diagnosed.precision }),
    mcdonald_2024_met: nullableText(values.mcdonald_2024_met),
    diagnostic_pathway: nullableText(values.diagnostic_pathway),
    dis_met: values.dis_met === '' ? null : values.dis_met === 'yes',
    dit_met: nullableText(values.dit_met),
    alternatives_excluded: nullableText(values.alternatives_excluded),
    notes: nullableText(values.diagnosis_notes),
    // كل سطر يحمل details صراحة (null = لا تفاصيل): الخادم يحتفظ بتفاصيل سطر لا يحمل المفتاح أصلاً
    findings: findingRows(values).map((row) => ({ ...row, details: typeof row.details === 'string' ? row.details : null })),
  }
}

/** هوية سطر أساس التشخيص: الفئة + الرمز */
export const findingKey = (category: string, code: string) => `${category}:${code}`

/** الرمز الذي يعرض النموذج حقل تفاصيله («أخرى» في قوائمها) */
export const findingHasDetailsField = (category: string, code: string) => code === 'other' && FINDING_OTHER[category as FindingCategory] === true

/** findings[] بالترتيب: يُستخدم أيضاً لمعرفة فئة الخطأ findings.N من الخادم */
export function findingRows(values: PatientFormValues): JsonBody[] {
  const rows: JsonBody[] = []
  for (const category of FINDING_CATEGORIES) {
    for (const code of new Set(values.findings[category])) {
      const row: JsonBody = { category, code }
      if (findingHasDetailsField(category, code)) put(row, 'details', values.finding_other[category] ?? '')
      else put(row, 'details', values.finding_details[findingKey(category, code)] ?? '')
      rows.push(row)
    }
  }
  return rows
}

/** الفحوص التي أُدخل فيها شيء فقط، بحقولها المسموحة. الترتيب يُستخدم أيضاً لأخطاء diagnostic_tests.N */
export function diagnosticTestRows(values: PatientFormValues, testRules: DiagnosticTestRule[]): JsonBody[] {
  return testRules.flatMap((rule) => {
    const test = values.tests[rule.code]
    const row = test ? testRow(test, rule) : null
    return row ? [row] : []
  })
}

/** فحص واحد للإنشاء: ما أُدخل فقط بحقوله المسموحة، أو null إن لم يُدخل شيء */
export function testRow(test: DiagnosticTestValues, rule: DiagnosticTestRule): JsonBody | null {
  const row: JsonBody = {}
  put(row, 'result', test.result)
  if (!testIsNotDone(test)) {
    if (rule.fields.includes('method')) put(row, 'method', test.method)
    put(row, 'test_date', test.test_date)
    for (const field of rule.fields) {
      if (field in NUMERIC_TEST_FIELDS) putNumber(row, field, test[field as NumericTestField])
    }
  }
  put(row, 'notes', test.notes)
  return Object.keys(row).length > 0 ? { test_type: rule.code, ...row } : null
}

/**
 * تصحيح فحص محفوظ (PUT): كل الحقول، وnull للفارغ (يمسح المحفوظ). «لم يُجرَ» يمسح التاريخ والطريقة والقيم،
 * والحقول التي لا تخص الفحص تُرسل null. إعادة الطلب نفسه لا تغيّر شيئاً.
 */
export function testUpdateBody(test: DiagnosticTestValues, rule: DiagnosticTestRule): UpdateBody {
  const done = !testIsNotDone(test)
  const field = (name: keyof DiagnosticTestValues) => (done && rule.fields.includes(name) ? nullableNumber(test[name]) : null)
  return {
    test_type: rule.code,
    result: nullableText(test.result),
    method: done && rule.fields.includes('method') ? nullableText(test.method) : null,
    test_date: done ? nullableText(test.test_date) : null,
    kflc_index: field('kflc_index'),
    rnfl_right_um: field('rnfl_right_um'),
    rnfl_left_um: field('rnfl_left_um'),
    notes: nullableText(test.notes),
  }
}

export const emptyTestValues = (): DiagnosticTestValues => emptyTest()

/** عدد مناطق DIS المحددة من خمس: قيمة مشتقة للعرض فقط، لا تستنتج استيفاء DIS */
export const DIS_REGIONS_TOTAL = 5

/* ───────────── أخطاء الخادم 422 ← حقول النموذج ───────────── */

const HISTORY_FIELDS = new Set(SECTION_FIELDS.history)
const DIAGNOSIS_RENAMES: Record<string, string> = { diagnosis: 'diagnosis', notes: 'diagnosis_notes' }

/** مسار الحقل في النموذج لمفتاح خطأ Laravel، أو null إن لم يكن له حقل */
export function formPathForServerKey(key: string, values: PatientFormValues, testRules: DiagnosticTestRule[]): string | null {
  const parts = key.split('.')
  const [root, second, third] = parts

  if (root === 'registration_date' || root === 'registration_date_precision') {
    return values.registration_precision === 'day' ? 'registration_date' : 'registration_year'
  }
  if (root === 'diagnosis') {
    if (second === undefined) return 'diagnosis'
    if (second === 'diagnosis_date' || second === 'diagnosis_date_precision') {
      return values.date_precision === 'day' ? 'date_day' : values.date_precision ? 'date_year' : 'date_precision'
    }
    if (second === 'findings') {
      const row = third === undefined ? undefined : findingRows(values)[Number(third)]
      return row ? `findings.${String(row.category)}` : 'findings_error'
    }
    return DIAGNOSIS_RENAMES[second] ?? second
  }
  if (root === 'history') {
    if (second === undefined) return 'first_symptom_year'
    if (second === 'symptoms') return 'symptom_codes'
    return HISTORY_FIELDS.has(second) ? second : null
  }
  if (root === 'diagnostic_tests') {
    const row = second === undefined ? undefined : diagnosticTestRows(values, testRules)[Number(second)]
    if (!row) return 'findings_error'
    return `tests.${String(row.test_type)}.${third && third in emptyTest() ? third : 'result'}`
  }
  if (root === 'comorbidities') return second === undefined ? 'no_comorbidities' : 'comorbidity_codes'
  if (root === 'allergies' || root === 'medications') {
    if (second === undefined) return root === 'allergies' ? 'no_known_allergies' : 'medications'
    // id سطر لا يخص هذا المريض: الخطأ على أول حقل في السطر
    if (third === 'id') return `${root}.${second}.${root === 'allergies' ? 'allergen' : 'drug_name'}`
    return third ? `${root}.${second}.${third}` : `${root}.${second}`
  }
  const flat: string[] = [...SECTION_FIELDS.personal, 'national_id', 'full_name', 'sex', 'hospital_id', 'research_consent', 'consent_date']
  if (flat.includes(root) && parts.length === 1) return root
  if (root === 'no_comorbidities' || root === 'no_known_allergies') return root
  return null
}

/** التسميات العربية للحقول، لملخص الأخطاء ولاستبدال أي اسم تقني يرد في رسالة الخادم */
export const FIELD_LABELS: Record<string, string> = {
  national_id: 'الرقم الوطني',
  full_name: 'الاسم الكامل',
  sex: 'الجنس',
  hospital_id: 'المستشفى',
  registration_precision: 'دقة تاريخ التسجيل',
  registration_date: 'تاريخ التسجيل',
  registration_month: 'شهر التسجيل',
  registration_year: 'سنة التسجيل',
  diagnosis: 'التشخيص',
  phenotype: 'نمط التصلب المتعدد',
  diagnosis_other: 'التشخيص الآخر',
  phone: 'رقم الهاتف',
  relative_phone: 'هاتف قريب',
  governorate: 'المحافظة',
  area_type: 'مدينة أو ريف',
  birth_year: 'سنة الميلاد',
  birth_month: 'شهر الميلاد',
  marital_status: 'الحالة الاجتماعية',
  education_level: 'المستوى التعليمي',
  occupation: 'المهنة',
  employment_status: 'الوضع الوظيفي',
  smoking_status: 'التدخين',
  pack_years: 'علب-سنة',
  height_cm: 'الطول',
  weight_kg: 'الوزن',
  family_history_ms: 'القصة العائلية للتصلب المتعدد',
  ebv_history: 'قصة EBV',
  reproductive_status: 'الحالة الإنجابية',
  follow_up_status: 'حالة المتابعة',
  follow_up_status_date: 'تاريخ حالة المتابعة',
  notes: 'الملاحظات العامة',
  research_consent: 'موافقة البحث العلمي',
  consent_date: 'تاريخ الموافقة',
  consent_file: 'نسخة الموافقة الموقّعة',
  no_comorbidities: 'لا توجد أمراض مرافقة',
  comorbidity_codes: 'الأمراض المرافقة',
  no_known_allergies: 'لا توجد حساسية دوائية معروفة',
  allergies: 'الحساسية الدوائية',
  medications: 'الأدوية الدائمة',
  first_symptom_year: 'سنة أول عرض',
  first_symptom_month: 'شهر أول عرض',
  first_attack_severity: 'شدة النوبة الأولى',
  first_attack_recovery: 'التعافي من النوبة الأولى',
  prior_dmt: 'علاج DMT قبل التسجيل',
  relapses_before_registration: 'عدد الانتكاسات الكلي قبل التسجيل',
  relapses_12m_before_registration: 'الانتكاسات في آخر 12 شهراً',
  symptom_codes: 'نوع العرض الأول',
  disease_activity: 'نشاط المرض',
  date_precision: 'دقة تاريخ التشخيص',
  date_day: 'تاريخ التشخيص',
  date_month: 'شهر التشخيص',
  date_year: 'سنة التشخيص',
  mcdonald_2024_met: 'استيفاء معايير McDonald 2024',
  diagnostic_pathway: 'المسار التشخيصي',
  dis_met: 'الانتشار في المكان (DIS)',
  dit_met: 'الانتشار في الزمن (DIT)',
  alternatives_excluded: 'استبعاد التشخيصات البديلة',
  diagnosis_notes: 'ملاحظات تشخيصية',
  findings_error: 'أسس التشخيص',
  'findings.dx_evidence': 'الأدلة المتوفرة',
  'findings.dis_region': 'المناطق النموذجية المصابة',
  'findings.dit_evidence': 'الدليل المستخدم لـ DIT',
  'findings.dx_supportive': 'الأدلة المساندة',
  'findings.exclusion_test': 'فحوص الاستبعاد',
}

const TEST_FIELD_LABELS: Record<string, string> = {
  result: 'النتيجة',
  method: 'الطريقة',
  test_date: 'تاريخ الفحص',
  kflc_index: 'مشعر KFLC',
  rnfl_right_um: 'RNFL يمين',
  rnfl_left_um: 'RNFL يسار',
  notes: 'الملاحظات',
}

/** testNames: أسماء الفحوص من القوائم، مثل «OCB في CSF» */
export function labelForPath(path: string, testNames: Record<string, string> = {}): string {
  if (FIELD_LABELS[path]) return FIELD_LABELS[path]
  const [root, key, field] = path.split('.')
  if (root === 'allergies') return field === 'reaction' ? 'رد الفعل التحسسي' : 'مادة الحساسية'
  if (root === 'medications') return field === 'dose' ? 'الجرعة' : 'اسم الدواء'
  if (root === 'tests') return `${testNames[key] ?? key}: ${TEST_FIELD_LABELS[field] ?? 'النتيجة'}`
  if (root === 'comorbidity_details') return 'الأمراض المرافقة: التفاصيل'
  if (root === 'symptom_details') return 'نوع العرض الأول: التفاصيل'
  if (root === 'finding_other') return 'أسس التشخيص: تفاصيل «أخرى»'
  return FIELD_LABELS[root] ?? 'الحقل'
}
