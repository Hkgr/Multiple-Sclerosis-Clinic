import { z } from 'zod'
import { toAsciiDigits } from '../../lib/digits'
import type { JsonBody, JsonRequest } from '../patients/api'
import {
  ASSESSMENT_LABELS,
  checkAssessmentValues,
  emptyAssessmentForm,
  hasAssessmentContent,
  toAssessmentPayload,
  type AssessmentFormValues,
} from '../patients/registration/assessmentValues'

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

    if (values.appointment !== INDEPENDENT) {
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
export function formPathForServerKey(key: string, body: JsonRequest): string | null {
  if (key in SCALAR) return SCALAR[key]
  const [list, index, field] = key.split('.')
  if (list === 'assessment' && index && index in ASSESSMENT_LABELS && !['context', 'assessment_date', 'assessed_by'].includes(index)) return `assessment.${index}`
  const items = body[list]
  const item = Array.isArray(items) && index !== undefined ? items[Number(index)] : undefined
  if (!item || typeof item !== 'object' || Array.isArray(item)) return list in SCALAR ? SCALAR[list] : null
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
