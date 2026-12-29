import { z } from 'zod'
import { toAsciiDigits } from '../../lib/digits'
import type { JsonBody, JsonRequest } from '../patients/api'
import {
  ASSESSMENT_LABELS,
  checkAssessmentValues,
  emptyAssessmentForm,
  hasAssessmentContent,
  toAssessmentPayload,
  toAssessmentUpdate,
  valuesFromAssessment,
  type AssessmentFormValues,
} from '../patients/registration/assessmentValues'
import type { UpdateBody } from '../patients/registration/patientValues'
import type { Visit } from './api'

/*
 * نموذج الزيارة (VisitRequest): الإلزامي المستشفى والتاريخ والنوع فقط. كل ما لم يُدخل لا يُرسل:
 * سؤال بلا إجابة غير «غير معروف»، وعرض بلا درجة غير «غائب»، والصفر قيمة تُرسل كما هي.
 * القيم في ذاكرة الصفحة فقط: لا مسودات ولا تخزين في المتصفح.
 */

export const SECTION_IDS = ['visit', 'since', 'treatment', 'neuro', 'symptoms', 'decision', 'orders', 'notes'] as const
export type SectionId = (typeof SECTION_IDS)[number]

/** الموعد المرتبط: '' لم يُختر بعد، 'none' زيارة مستقلة، أو معرّف موعد اليوم */
export const INDEPENDENT = 'none'

export type VisitFormValues = {
  appointment: string
  hospital_id: string
  visit_date: string
  visit_type: string
  doctor_id: string
  answers: Record<string, { answer: string; notes: string }>
  treatment_id: string
  adherence: string
  weight_kg: string
  employment_status: string
  smoking_status: string
  assessment: AssessmentFormValues
  symptoms: Record<string, string>
  most_bothersome_symptom: string
  disease_status: string
  treatment_decision: string
  treatment_decision_other: string
  orders: string[]
  order_details: Record<string, string>
  referrals: string[]
  referral_details: Record<string, string>
  clinical_notes: string
  next_date: string
  next_time: string
}

type Codes = { questions: string[]; symptoms: string[]; orders: string[]; referrals: string[] }

export function emptyVisitForm(codes: Codes, start: { today: string; hospitalId: number; appointment?: string; visitType?: string }): VisitFormValues {
  const blank = (list: string[]) => Object.fromEntries(list.map((code) => [code, '']))
  return {
    appointment: start.appointment ?? '',
    hospital_id: String(start.hospitalId),
    visit_date: start.today,
    visit_type: start.visitType ?? '',
    doctor_id: '',
    answers: Object.fromEntries(codes.questions.map((code) => [code, { answer: '', notes: '' }])),
    treatment_id: '',
    adherence: '',
    weight_kg: '',
    employment_status: '',
    smoking_status: '',
    // التقييم داخل الزيارة: لا مصدر ولا تاريخ ولا فاحص هنا، فالخادم يأخذها من الزيارة
    assessment: { ...emptyAssessmentForm(), context: 'visit', assessment_date: '' },
    symptoms: blank(codes.symptoms),
    most_bothersome_symptom: '',
    disease_status: '',
    treatment_decision: '',
    treatment_decision_other: '',
    orders: [],
    order_details: blank(codes.orders),
    referrals: [],
    referral_details: blank(codes.referrals),
    clinical_notes: '',
    next_date: '',
    next_time: '',
  }
}

const clean = (value: string) => toAsciiDigits(value).trim()
const DATE = /^\d{4}-\d{2}-\d{2}$/
const DECIMAL = /^\d+(\.\d+)?$/

/** ما يحتاجه التحقق من خارج النموذج: اليوم، ومواعيد اليوم المتاحة، وأيام فيها موعد متابعة محجوز */
export type VisitRules = {
  today: string
  /** null: لم تُحمَّل مواعيد ذلك اليوم بعد (أو تعذّر تحميلها) */
  candidates: number[] | null
  takenDates: ReadonlySet<string>
  /** false عند تعديل زيارة: الربط بموعد يُقرَّر عند الإنشاء وحده، فلا اختيار موعد في النموذج */
  linking?: boolean
}

export function visitFormSchema(rules: VisitRules) {
  return z.custom<VisitFormValues>().superRefine((values, context) => {
    const add = (path: string, message: string) => context.addIssue({ code: 'custom', path: path.split('.'), message })
    const max = (path: string, text: string, limit: number) => {
      if (text.length > limit) add(path, `الحد الأقصى ${limit} محرف.`)
    }

    if (!values.hospital_id) add('hospital_id', 'اختر المستشفى.')
    const date = clean(values.visit_date)
    if (date === '') add('visit_date', 'أدخل تاريخ الزيارة.')
    else if (!DATE.test(date)) add('visit_date', 'أدخل تاريخاً صحيحاً.')
    else if (date > rules.today) add('visit_date', 'تاريخ الزيارة لا يمكن أن يكون في المستقبل.')
    else if (date <= '1950-01-01') add('visit_date', 'التاريخ قديم جداً.')
    if (!values.visit_type) add('visit_type', 'اختر نوع الزيارة.')

    if (rules.linking !== false && values.appointment !== INDEPENDENT) {
      if (rules.candidates === null) add('appointment', 'لم تُحمَّل مواعيد هذا اليوم بعد. أعد تحميلها، أو احفظها «زيارة مستقلة».')
      else if (values.appointment === '' && rules.candidates.length > 0) add('appointment', 'اختر الموعد الذي تكمله هذه الزيارة، أو «زيارة مستقلة».')
      else if (values.appointment !== '' && !rules.candidates.includes(Number(values.appointment)))
        add('appointment', 'لم يعد هذا الموعد متاحاً للربط في تاريخ الزيارة. اختر موعداً آخر أو «زيارة مستقلة».')
    }

    for (const [question, { answer, notes }] of Object.entries(values.answers)) {
      max(`answers.${question}.notes`, clean(notes), 500)
      if (answer === '' && clean(notes) !== '') add(`answers.${question}.answer`, 'اختر الإجابة، أو احذف الملاحظة.')
    }

    const weight = clean(values.weight_kg)
    if (weight !== '') {
      if (!DECIMAL.test(weight)) add('weight_kg', 'أدخل رقماً.')
      else if (Number(weight) < 1 || Number(weight) > 400) add('weight_kg', 'القيمة بين 1 و400.')
    }

    checkAssessmentValues(values.assessment, (field, message) => add(`assessment.${field}`, message))
    max('most_bothersome_symptom', clean(values.most_bothersome_symptom), 255)

    if (values.treatment_decision === 'other') {
      const other = clean(values.treatment_decision_other)
      if (other === '') add('treatment_decision_other', 'وضّح القرار العلاجي.')
      max('treatment_decision_other', other, 255)
    }

    for (const code of values.orders) max(`order_details.${code}`, clean(values.order_details[code] ?? ''), 255)
    for (const code of values.referrals) max(`referral_details.${code}`, clean(values.referral_details[code] ?? ''), 255)
    max('clinical_notes', values.clinical_notes.trim(), 10000)

    const next = clean(values.next_date)
    if (next === '' && clean(values.next_time) !== '') add('next_date', 'أدخل تاريخ الموعد القادم، أو احذف الوقت.')
    if (next !== '') {
      if (!DATE.test(next)) add('next_date', 'أدخل تاريخاً صحيحاً.')
      else if (DATE.test(date) && next <= date) add('next_date', 'الموعد القادم يجب أن يكون بعد تاريخ الزيارة.')
      else if (rules.takenDates.has(next)) add('next_date', 'للمريض موعد متابعة محجوز في هذا التاريخ. راجعه في مواعيد المريض، أو اختر تاريخاً آخر.')
    }
  })
}

/** الطلب كما يُرسل مرة واحدة. appointment_id يُرسل دائماً: null زيارة مستقلة، فلا يكمل الخادم موعداً بالتاريخ وحده */
export function toVisitPayload(values: VisitFormValues, linked: { id: number; revision: string } | null, order: Codes): JsonRequest {
  const body: JsonRequest = {
    hospital_id: Number(values.hospital_id),
    visit_date: clean(values.visit_date),
    visit_type: values.visit_type,
    appointment_id: linked ? linked.id : null,
  }
  if (linked) body.appointment_revision = linked.revision
  const put = (field: keyof VisitFormValues) => {
    const text = clean(String(values[field]))
    if (text !== '') body[field] = text
  }
  if (values.doctor_id) body.doctor_id = Number(values.doctor_id)

  const answers = order.questions.flatMap((question) => {
    const entry = values.answers[question]
    if (!entry || entry.answer === '') return []
    const notes = clean(entry.notes)
    const item: JsonBody = { question, answer: entry.answer }
    if (notes) item.notes = notes
    return [item]
  })
  if (answers.length) body.answers = answers

  if (values.treatment_id) body.treatment_id = Number(values.treatment_id)
  put('adherence')
  if (clean(values.weight_kg) !== '') body.weight_kg = Number(clean(values.weight_kg))
  put('employment_status')
  put('smoking_status')

  if (hasAssessmentContent(values.assessment)) {
    const assessment: JsonBody = { ...toAssessmentPayload(values.assessment) }
    delete assessment.context
    delete assessment.assessment_date
    delete assessment.assessed_by
    body.assessment = assessment
  }

  const symptoms = order.symptoms.flatMap((symptom) => (values.symptoms[symptom] ? [{ symptom, score: Number(values.symptoms[symptom]) }] : []))
  if (symptoms.length) body.symptoms = symptoms
  put('most_bothersome_symptom')

  put('disease_status')
  put('treatment_decision')
  if (values.treatment_decision === 'other') put('treatment_decision_other')

  const orders = order.orders.filter((code) => values.orders.includes(code)).map((code) => {
    const details = clean(values.order_details[code] ?? '')
    const item: JsonBody = { order_type: code }
    if (details) item.details = details
    return item
  })
  if (orders.length) body.orders = orders
  const referrals = order.referrals.filter((code) => values.referrals.includes(code)).map((code) => {
    const details = clean(values.referral_details[code] ?? '')
    const item: JsonBody = { specialty: code }
    if (details) item.details = details
    return item
  })
  if (referrals.length) body.referrals = referrals

  // الأسطر كما كتبها الطبيب، دون مسافات زائدة في الطرفين
  const notes = values.clinical_notes.trim()
  if (notes) body.clinical_notes = notes

  const next = clean(values.next_date)
  if (next) {
    const time = clean(values.next_time)
    body.next_appointment = time ? { appointment_date: next, appointment_time: time } : { appointment_date: next }
  }
  return body
}

const SCALAR: Record<string, string> = {
  hospital_id: 'hospital_id',
  visit_date: 'visit_date',
  visit_type: 'visit_type',
  doctor_id: 'doctor_id',
  appointment_id: 'appointment',
  appointment_revision: 'appointment',
  treatment_id: 'treatment_id',
  adherence: 'adherence',
  weight_kg: 'weight_kg',
  employment_status: 'employment_status',
  smoking_status: 'smoking_status',
  most_bothersome_symptom: 'most_bothersome_symptom',
  disease_status: 'disease_status',
  treatment_decision: 'treatment_decision',
  treatment_decision_other: 'treatment_decision_other',
  clinical_notes: 'clinical_notes',
  answers: 'answers',
  symptoms: 'symptoms',
  orders: 'orders',
  referrals: 'referrals',
  next_appointment: 'next_date',
  'next_appointment.appointment_date': 'next_date',
  'next_appointment.appointment_time': 'next_time',
}

/**
 * مفتاح خطأ الخادم (answers.2.answer، symptoms.3.score، orders.0.details، assessment.edss…) إلى حقل النموذج،
 * بترتيب العناصر كما أُرسلت. null: لا حقل له في النموذج، فيظهر في ملخص الأخطاء.
 */
export function formPathForServerKey(key: string, body: Readonly<Record<string, unknown>>): string | null {
  if (key in SCALAR) return SCALAR[key]
  const [list, index, field] = key.split('.')
  if (list === 'assessment' && index && index in ASSESSMENT_LABELS && !['context', 'assessment_date', 'assessed_by'].includes(index)) return `assessment.${index}`
  const items: unknown = body[list]
  const found: unknown = Array.isArray(items) && index !== undefined ? (items as unknown[])[Number(index)] : undefined
  if (!found || typeof found !== 'object' || Array.isArray(found)) return list in SCALAR ? SCALAR[list] : null
  const item = found as Record<string, unknown>
  const code = (name: string) => (typeof item[name] === 'string' ? (item[name] as string) : null)
  if (list === 'answers' && code('question')) return field === 'notes' ? `answers.${code('question')}.notes` : `answers.${code('question')}.answer`
  if (list === 'symptoms' && code('symptom')) return `symptoms.${code('symptom')}`
  if (list === 'orders' && code('order_type')) return field === 'details' ? `order_details.${code('order_type')}` : 'orders'
  if (list === 'referrals' && code('specialty')) return field === 'details' ? `referral_details.${code('specialty')}` : 'referrals'
  return null
}

export function sectionOf(path: string): SectionId {
  const head = path.split('.')[0]
  if (['appointment', 'hospital_id', 'visit_date', 'visit_type', 'doctor_id'].includes(head)) return 'visit'
  if (head === 'answers') return 'since'
  if (['treatment_id', 'adherence', 'weight_kg', 'employment_status', 'smoking_status'].includes(head)) return 'treatment'
  if (head === 'assessment') return 'neuro'
  if (head === 'symptoms' || head === 'most_bothersome_symptom') return 'symptoms'
  if (head.startsWith('treatment_decision') || head === 'disease_status') return 'decision'
  if (['orders', 'order_details', 'referrals', 'referral_details'].includes(head)) return 'orders'
  return 'notes'
}

const LABELS: Record<string, string> = {
  appointment: 'الموعد المرتبط',
  hospital_id: 'المستشفى',
  visit_date: 'تاريخ الزيارة',
  visit_type: 'نوع الزيارة',
  doctor_id: 'الطبيب',
  treatment_id: 'العلاج وقت الزيارة',
  adherence: 'الالتزام بالعلاج',
  weight_kg: 'الوزن',
  employment_status: 'العمل',
  smoking_status: 'التدخين',
  most_bothersome_symptom: 'العرض الأكثر إزعاجاً',
  disease_status: 'حالة المرض',
  treatment_decision: 'القرار العلاجي',
  treatment_decision_other: 'توضيح القرار العلاجي',
  orders: 'الفحوص المطلوبة',
  referrals: 'الإحالات',
  clinical_notes: 'الملاحظات السريرية',
  next_date: 'تاريخ الموعد القادم',
  next_time: 'وقت الموعد القادم',
}

/** تسمية الحقل في ملخص الأخطاء ورسائل الخادم. label يحوّل رمز القائمة إلى اسمه العربي */
export function labelForPath(path: string, label: (category: string, code: string) => string | null): string {
  if (path in LABELS) return LABELS[path]
  const [head, code, field] = path.split('.')
  const name = (category: string) => label(category, code) ?? code
  if (head === 'assessment') return `التقييم العصبي: ${ASSESSMENT_LABELS[code] ?? code}`
  if (head === 'answers') return field === 'notes' ? `ملاحظة: ${name('visit_question')}` : name('visit_question')
  if (head === 'symptoms') return `العرض: ${name('symptom')}`
  if (head === 'order_details') return `تفاصيل: ${name('order_type')}`
  if (head === 'referral_details') return `تفاصيل: ${name('referral_specialty')}`
  return 'حقل في النموذج'
}

/* ───────────── تعديل زيارة محفوظة (PUT) ───────────── */

/**
 * الموعد القادم الذي حددته الزيارة، كما يعامله التعديل:
 * - editable: لا موعد قادم، أو موعد «مجدول» لم يحن: يُحدَّد أو يُنقل أو يُلغى (بتأكيد).
 * - attending: المريض حاضر له الآن (في الانتظار أو عند الطبيب): يُعرض ويُرسل كما هو، فلا يُنقل ولا يُلغى.
 * - historical: تم أو فات: سجل تاريخي يُعرض للقراءة، ولا يُرسل طلباً (null لا يغيّر موعداً غير نشط).
 */
export type NextMode = 'editable' | 'attending' | 'historical'

export function nextModeOf(next: Visit['next_appointment']): NextMode {
  if (!next || next.status === 'scheduled') return 'editable'
  return next.status === 'waiting' || next.status === 'with_doctor' ? 'attending' : 'historical'
}

const hhmm = (time: string | null | undefined) => (time ? time.slice(0, 5) : '')

/** الرموز المحفوظة أولاً بترتيب القوائم الحالية، ثم أي رمز محفوظ لم يعد في القوائم: لا يضيع عند التعديل */
const withSaved = (codes: string[], saved: string[]) => [...codes, ...saved.filter((code) => !codes.includes(code))]

/** الزيارة كما أعادها الخادم إلى قيم النموذج: كل قيمة كما حُفظت، والصفر «0»، والغائب فارغ */
export function visitToForm(visit: Visit, codes: Codes): VisitFormValues {
  const text = (value: string | number | null | undefined) => (value === null || value === undefined ? '' : String(value))
  const all = {
    questions: withSaved(codes.questions, visit.answers.map((row) => row.question)),
    symptoms: withSaved(codes.symptoms, visit.symptoms.map((row) => row.symptom)),
    orders: withSaved(codes.orders, visit.orders.map((row) => row.order_type)),
    referrals: withSaved(codes.referrals, visit.referrals.map((row) => row.specialty)),
  }
  const values = emptyVisitForm(all, { today: visit.visit_date, hospitalId: visit.hospital_id })
  values.appointment = INDEPENDENT
  values.visit_type = visit.visit_type
  values.doctor_id = text(visit.doctor_id)
  values.treatment_id = text(visit.treatment_id)
  values.adherence = text(visit.adherence)
  values.weight_kg = text(visit.weight_kg)
  values.employment_status = text(visit.employment_status)
  values.smoking_status = text(visit.smoking_status)
  values.most_bothersome_symptom = text(visit.most_bothersome_symptom)
  values.disease_status = text(visit.disease_status)
  values.treatment_decision = text(visit.treatment_decision)
  values.treatment_decision_other = text(visit.treatment_decision_other)
  values.clinical_notes = text(visit.clinical_notes)
  for (const row of visit.answers) values.answers[row.question] = { answer: row.answer, notes: text(row.notes) }
  for (const row of visit.symptoms) values.symptoms[row.symptom] = String(row.score)
  values.orders = visit.orders.map((row) => row.order_type)
  for (const row of visit.orders) values.order_details[row.order_type] = text(row.details)
  values.referrals = visit.referrals.map((row) => row.specialty)
  for (const row of visit.referrals) values.referral_details[row.specialty] = text(row.details)
  if (visit.assessment) values.assessment = { ...valuesFromAssessment({ ...visit.assessment, context: 'visit' }), context: 'visit', assessment_date: '', assessed_by: '' }
  if (visit.next_appointment) {
    values.next_date = visit.next_appointment.appointment_date
    values.next_time = hhmm(visit.next_appointment.appointment_time)
  }
  return values
}

/**
 * التعديل الكامل كما يطلبه VisitRequest عند PUT: كل حقل حاضر، وnull للفارغ، والقوائم كاملة ([] للفارغة)،
 * والتقييم بكل حقوله أو null. بلا appointment_id ولا appointment_revision، وبلا حقول العرض.
 * الموعد القادم حسب حاله: التاريخي لا يُرسل، والذي يحضره المريض يُرسل كما هو (next).
 */
export function toVisitUpdatePayload(
  values: VisitFormValues,
  order: Codes,
  revision: string,
  next: { mode: NextMode; current: Visit['next_appointment'] },
): UpdateBody {
  const value = (text: string) => (clean(text) === '' ? null : clean(text))
  const id = (text: string) => (text === '' ? null : Number(text))
  const keys = (codes: string[], saved: string[]) => withSaved(codes, saved)

  const answers = keys(order.questions, Object.keys(values.answers)).flatMap((question) => {
    const entry = values.answers[question]
    if (!entry || entry.answer === '') return []
    return [{ question, answer: entry.answer, notes: value(entry.notes) }]
  })
  const symptoms = keys(order.symptoms, Object.keys(values.symptoms)).flatMap((symptom) =>
    values.symptoms[symptom] ? [{ symptom, score: Number(values.symptoms[symptom]) }] : [],
  )
  const orders = keys(order.orders, values.orders)
    .filter((code) => values.orders.includes(code))
    .map((code) => ({ order_type: code, details: value(values.order_details[code] ?? '') }))
  const referrals = keys(order.referrals, values.referrals)
    .filter((code) => values.referrals.includes(code))
    .map((code) => ({ specialty: code, details: value(values.referral_details[code] ?? '') }))

  let assessment: UpdateBody | null = null
  if (hasAssessmentContent(values.assessment)) {
    // المصدر والتاريخ والفاحص يأخذها الخادم من الزيارة
    const fields: UpdateBody = { ...toAssessmentUpdate(values.assessment) }
    delete fields.context
    delete fields.assessment_date
    delete fields.assessed_by
    assessment = fields
  }

  let nextAppointment: UpdateBody | null = null
  if (next.mode === 'attending' && next.current) {
    nextAppointment = { appointment_date: next.current.appointment_date, appointment_time: hhmm(next.current.appointment_time) || null }
  } else if (next.mode === 'editable' && clean(values.next_date) !== '') {
    nextAppointment = { appointment_date: clean(values.next_date), appointment_time: value(values.next_time) }
  }

  const notes = values.clinical_notes.trim()
  return {
    hospital_id: Number(values.hospital_id),
    visit_date: clean(values.visit_date),
    visit_type: values.visit_type,
    doctor_id: id(values.doctor_id),
    treatment_id: id(values.treatment_id),
    adherence: value(values.adherence),
    weight_kg: clean(values.weight_kg) === '' ? null : Number(clean(values.weight_kg)),
    employment_status: value(values.employment_status),
    smoking_status: value(values.smoking_status),
    most_bothersome_symptom: value(values.most_bothersome_symptom),
    disease_status: value(values.disease_status),
    treatment_decision: value(values.treatment_decision),
    treatment_decision_other: values.treatment_decision === 'other' ? value(values.treatment_decision_other) : null,
    clinical_notes: notes === '' ? null : notes,
    answers,
    symptoms,
    orders,
    referrals,
    assessment,
    next_appointment: nextAppointment,
    revision,
  }
}

/* ───────────── وحدات الدمج عند التعارض (visitMerge.ts) ───────────── */

const SCALAR_UNITS = [
  'hospital_id',
  'visit_date',
  'visit_type',
  'doctor_id',
  'treatment_id',
  'adherence',
  'weight_kg',
  'employment_status',
  'smoking_status',
  'most_bothersome_symptom',
  'disease_status',
  'clinical_notes',
] as const

/**
 * النموذج وحدات بمفاتيح منطقية: الحقل المفرد وحده، والمترابط معاً (القرار وتوضيحه، الإجابة وملاحظتها،
 * الطلب وتفاصيله، الموعد القادم بتاريخه ووقته)، والتقييم العصبي كله وحدة واحدة (لا يُدمج حقلاً حقلاً).
 */
export function visitUnits(values: VisitFormValues): Record<string, unknown> {
  const units: Record<string, unknown> = {}
  for (const field of SCALAR_UNITS) units[field] = clean(String(values[field]))
  units.treatment_decision = { decision: values.treatment_decision, other: values.treatment_decision === 'other' ? clean(values.treatment_decision_other) : '' }
  for (const [question, entry] of Object.entries(values.answers)) units[`answers.${question}`] = entry.answer === '' ? null : { answer: entry.answer, notes: clean(entry.notes) }
  for (const [symptom, score] of Object.entries(values.symptoms)) units[`symptoms.${symptom}`] = score === '' ? null : score
  for (const code of new Set([...values.orders, ...Object.keys(values.order_details)]))
    units[`orders.${code}`] = values.orders.includes(code) ? { details: clean(values.order_details[code] ?? '') } : null
  for (const code of new Set([...values.referrals, ...Object.keys(values.referral_details)]))
    units[`referrals.${code}`] = values.referrals.includes(code) ? { details: clean(values.referral_details[code] ?? '') } : null
  units.assessment = hasAssessmentContent(values.assessment) ? toAssessmentUpdate(values.assessment) : null
  units.next = clean(values.next_date) === '' ? null : { date: clean(values.next_date), time: clean(values.next_time) }
  return units
}

/** قيم النموذج من وحدات مدمجة: كل وحدة من مصدرها (mine أو theirs) كما هي */
export function formFromUnits(units: Record<string, unknown>, sources: { mine: VisitFormValues; theirs: VisitFormValues }, pick: (key: string) => 'mine' | 'theirs'): VisitFormValues {
  const out: VisitFormValues = structuredClone(sources.theirs)
  const from = (key: string) => (pick(key) === 'mine' ? sources.mine : sources.theirs)
  for (const field of SCALAR_UNITS) out[field] = from(field)[field]
  out.treatment_decision = from('treatment_decision').treatment_decision
  out.treatment_decision_other = from('treatment_decision').treatment_decision_other
  const codes = (prefix: string) => Object.keys(units).filter((key) => key.startsWith(`${prefix}.`)).map((key) => key.slice(prefix.length + 1))
  for (const question of codes('answers')) out.answers[question] = { ...(from(`answers.${question}`).answers[question] ?? { answer: '', notes: '' }) }
  for (const symptom of codes('symptoms')) out.symptoms[symptom] = from(`symptoms.${symptom}`).symptoms[symptom] ?? ''
  out.orders = codes('orders').filter((code) => from(`orders.${code}`).orders.includes(code))
  for (const code of codes('orders')) out.order_details[code] = from(`orders.${code}`).order_details[code] ?? ''
  out.referrals = codes('referrals').filter((code) => from(`referrals.${code}`).referrals.includes(code))
  for (const code of codes('referrals')) out.referral_details[code] = from(`referrals.${code}`).referral_details[code] ?? ''
  out.assessment = structuredClone(from('assessment').assessment)
  out.next_date = from('next').next_date
  out.next_time = from('next').next_time
  return out
}

/** اسم الوحدة في مراجعة التعارض */
export function labelForUnit(key: string, label: (category: string, code: string) => string | null): string {
  if (key === 'treatment_decision') return 'القرار العلاجي وتوضيحه'
  if (key === 'assessment') return 'التقييم العصبي وEDSS (كاملاً)'
  if (key === 'next') return 'موعد المتابعة القادم'
  const [head, code] = key.split('.')
  if (head === 'answers') return `${label('visit_question', code) ?? code} (مع الملاحظة)`
  if (head === 'symptoms') return `العرض: ${label('symptom', code) ?? code}`
  if (head === 'orders') return `الفحص المطلوب: ${label('order_type', code) ?? code}`
  if (head === 'referrals') return `الإحالة: ${label('referral_specialty', code) ?? code}`
  return labelForPath(key, label)
}
