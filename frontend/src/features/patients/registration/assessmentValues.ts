import { z } from 'zod'
import { toAsciiDigits } from '../../../lib/digits'
import { clinicToday } from '../../../lib/format'
import type { JsonBody } from '../api'
import type { UpdateBody } from './patientValues'

/*
 * 1.5 التقييم العصبي المستقل: POST /patients/{id}/assessments (أساسي عند التسجيل، أو أساسي/آخر من ملف المريض)،
 * وPUT بكل الحقول لتعديل تقييم مستقل محفوظ. تقييمات الزيارات والتسريبات والانتكاسات تُعدَّل من مصدرها.
 */

/** مصادر التقييم المستقل المقبولة في AssessmentRequest */
export const STANDALONE_CONTEXTS: readonly string[] = ['baseline', 'other']

export const FS_SCORES = [
  { name: 'fs_pyramidal', label: 'الهرمي', max: 6 },
  { name: 'fs_cerebellar', label: 'المخيخي', max: 5 },
  { name: 'fs_brainstem', label: 'جذع الدماغ', max: 5 },
  { name: 'fs_sensory', label: 'الحسي', max: 6 },
  { name: 'fs_bowel_bladder', label: 'المثانة والأمعاء', max: 6 },
  { name: 'fs_visual', label: 'البصري', max: 6 },
  { name: 'fs_cerebral', label: 'الدماغي', max: 5 },
] as const

export const POWER_SCORES = [
  { name: 'power_upper_right', label: 'علوي أيمن' },
  { name: 'power_upper_left', label: 'علوي أيسر' },
  { name: 'power_lower_right', label: 'سفلي أيمن' },
  { name: 'power_lower_left', label: 'سفلي أيسر' },
] as const

/** 0 ثم من 1 إلى 10 بخطوة 0.5 (لا توجد 0.5) */
export const EDSS_VALUES = ['0', ...Array.from({ length: 19 }, (_, index) => String(1 + index * 0.5))]

type ScoreName = (typeof FS_SCORES)[number]['name'] | (typeof POWER_SCORES)[number]['name']

export type AssessmentFormValues = Record<ScoreName, string> & {
  context: string
  assessment_date: string
  assessed_by: string
  edss: string
  walking_distance_m: string
  walking_aid: string
  visual_acuity_right: string
  visual_acuity_left: string
  rapd: '' | 'yes' | 'no'
  color_vision_right: string
  color_vision_left: string
  t25fw_unable: boolean
  t25fw_steps: string
  t25fw_trial1_sec: string
  t25fw_trial2_sec: string
  sdmt_correct: string
  phq9_severity: string
  notes: string
}

export function emptyAssessmentForm(): AssessmentFormValues {
  return {
    context: 'baseline',
    assessment_date: clinicToday(),
    assessed_by: '',
    fs_pyramidal: '',
    fs_cerebellar: '',
    fs_brainstem: '',
    fs_sensory: '',
    fs_bowel_bladder: '',
    fs_visual: '',
    fs_cerebral: '',
    edss: '',
    walking_distance_m: '',
    walking_aid: '',
    power_upper_right: '',
    power_upper_left: '',
    power_lower_right: '',
    power_lower_left: '',
    visual_acuity_right: '',
    visual_acuity_left: '',
    rapd: '',
    color_vision_right: '',
    color_vision_left: '',
    t25fw_unable: false,
    t25fw_steps: '',
    t25fw_trial1_sec: '',
    t25fw_trial2_sec: '',
    sdmt_correct: '',
    phq9_severity: '',
    notes: '',
  }
}

const clean = (value: string) => toAsciiDigits(value).trim()
const INTEGER = /^\d+$/
const DECIMAL = /^\d+(\.\d+)?$/

/** الحقول التي تُعدّ نتيجة، كما في AssessmentRequest: التاريخ والفاحص والملاحظات وحدها لا تكفي */
const RESULT_FIELDS = [
  ...FS_SCORES.map((score) => score.name),
  ...POWER_SCORES.map((score) => score.name),
  'edss', 'walking_distance_m', 'walking_aid', 'visual_acuity_right', 'visual_acuity_left', 'rapd',
  'color_vision_right', 'color_vision_left', 't25fw_steps', 't25fw_trial1_sec', 't25fw_trial2_sec',
  'sdmt_correct', 'phq9_severity',
] as const

export function hasResult(values: AssessmentFormValues) {
  if (values.t25fw_unable) return true
  return RESULT_FIELDS.some((field) => {
    if (values.t25fw_unable && field.startsWith('t25fw_')) return false
    return clean(String(values[field])) !== ''
  })
}

/** حدود القيم كما في FormRules::assessment، للتقييم المستقل وللتقييم داخل الزيارة */
export function checkAssessmentValues(values: AssessmentFormValues, add: (field: keyof AssessmentFormValues, message: string) => void) {
  const number = (field: keyof AssessmentFormValues, min: number, max: number, integer: boolean) => {
    const text = clean(String(values[field]))
    if (text === '') return
    if (!(integer ? INTEGER : DECIMAL).test(text)) add(field, integer ? 'أدخل رقماً صحيحاً.' : 'أدخل رقماً.')
    else if (Number(text) < min || Number(text) > max) add(field, `القيمة بين ${min} و${max}.`)
  }
  number('walking_distance_m', 0, 60000, true)
  number('visual_acuity_right', 0, 2, false)
  number('visual_acuity_left', 0, 2, false)
  number('sdmt_correct', 0, 110, true)
  if (!values.t25fw_unable) {
    number('t25fw_steps', 1, 1000, true)
    number('t25fw_trial1_sec', 0.1, 999, false)
    number('t25fw_trial2_sec', 0.1, 999, false)
  }
  if (clean(values.notes).length > 5000) add('notes', 'الحد الأقصى 5000 محرف.')
}

/** في التقييم داخل الزيارة: هل فيه ما يُرسل (نتيجة، أو ملاحظة)؟ كما في Assessments::isEmpty */
export const hasAssessmentContent = (values: AssessmentFormValues) => hasResult(values) || clean(values.notes) !== ''

export const assessmentFormSchema = z.custom<AssessmentFormValues>().superRefine((values, context) => {
  const add = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message })

  const date = clean(values.assessment_date)
  if (date === '') add('assessment_date', 'أدخل تاريخ التقييم.')
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) add('assessment_date', 'أدخل تاريخاً صحيحاً.')
  else if (date <= '1950-01-01') add('assessment_date', 'التاريخ قديم جداً.')
  else if (date > clinicToday()) add('assessment_date', 'التاريخ لا يمكن أن يكون في المستقبل.')

  checkAssessmentValues(values, add)
  if (!hasResult(values)) add('edss', 'أدخل نتيجة واحدة على الأقل: التاريخ والفاحص والملاحظات وحدها لا تكفي.')
})

export function toAssessmentPayload(values: AssessmentFormValues): JsonBody {
  const body: JsonBody = { context: values.context || 'baseline', assessment_date: clean(values.assessment_date) }
  const putNumber = (field: keyof AssessmentFormValues) => {
    const text = clean(String(values[field]))
    if (text !== '') body[field] = Number(text)
  }
  const put = (field: keyof AssessmentFormValues) => {
    const text = clean(String(values[field]))
    if (text !== '') body[field] = text
  }

  if (values.assessed_by) body.assessed_by = Number(values.assessed_by)
  for (const score of [...FS_SCORES, ...POWER_SCORES]) putNumber(score.name)
  putNumber('edss')
  putNumber('walking_distance_m')
  put('walking_aid')
  putNumber('visual_acuity_right')
  putNumber('visual_acuity_left')
  if (values.rapd) body.rapd = values.rapd === 'yes'
  put('color_vision_right')
  put('color_vision_left')
  if (values.t25fw_unable) {
    // «غير قادر على الإجراء» نتيجة بحد ذاتها، والخطوات والأزمنة لا تُرسل معها
    body.t25fw_unable = true
  } else {
    putNumber('t25fw_steps')
    putNumber('t25fw_trial1_sec')
    putNumber('t25fw_trial2_sec')
  }
  putNumber('sdmt_correct')
  put('phq9_severity')
  put('notes')
  return body
}

/** القيم المحفوظة في النموذج كما هي. null يبقى فارغاً، والصفر يبقى «0» */
export function valuesFromAssessment(record: AssessmentSource): AssessmentFormValues {
  const text = (value: string | number | boolean | null | undefined) => (value === null || value === undefined || typeof value === 'boolean' ? '' : String(value))
  const values = emptyAssessmentForm()
  for (const field of Object.keys(values) as (keyof AssessmentFormValues)[]) {
    if (field === 't25fw_unable' || field === 'rapd' || field === 'context') continue
    values[field] = text(record[field])
  }
  values.context = record.context
  values.rapd = record.rapd === true ? 'yes' : record.rapd === false ? 'no' : ''
  values.t25fw_unable = record.t25fw_unable === true
  return values
}

/** ما يحتاجه valuesFromAssessment من التقييم المحفوظ */
export type AssessmentSource = { context: string; rapd?: boolean | null; t25fw_unable?: boolean | null } & {
  [field in Exclude<keyof AssessmentFormValues, 'rapd' | 't25fw_unable' | 'context'>]?: string | number | null
}

/**
 * تعديل تقييم مستقل (PUT): كل الحقول، وnull للفارغ فيُمسح المحفوظ. «غير قادر على T25FW» يمسح الخطوات والأزمنة.
 * إعادة الطلب نفسه لا تغيّر شيئاً.
 */
export function toAssessmentUpdate(values: AssessmentFormValues): UpdateBody {
  const number = (field: keyof AssessmentFormValues) => {
    const text = clean(String(values[field]))
    return text === '' ? null : Number(text)
  }
  const string = (field: keyof AssessmentFormValues) => {
    const text = clean(String(values[field]))
    return text === '' ? null : text
  }
  const unable = values.t25fw_unable
  return {
    context: values.context || 'baseline',
    assessment_date: clean(values.assessment_date),
    assessed_by: values.assessed_by ? Number(values.assessed_by) : null,
    ...Object.fromEntries([...FS_SCORES, ...POWER_SCORES].map((score) => [score.name, number(score.name)])),
    edss: number('edss'),
    walking_distance_m: number('walking_distance_m'),
    walking_aid: string('walking_aid'),
    visual_acuity_right: number('visual_acuity_right'),
    visual_acuity_left: number('visual_acuity_left'),
    rapd: values.rapd === '' ? null : values.rapd === 'yes',
    color_vision_right: string('color_vision_right'),
    color_vision_left: string('color_vision_left'),
    t25fw_unable: unable,
    t25fw_steps: unable ? null : number('t25fw_steps'),
    t25fw_trial1_sec: unable ? null : number('t25fw_trial1_sec'),
    t25fw_trial2_sec: unable ? null : number('t25fw_trial2_sec'),
    sdmt_correct: number('sdmt_correct'),
    phq9_severity: string('phq9_severity'),
    notes: string('notes'),
  }
}

export const ASSESSMENT_LABELS: Record<string, string> = {
  context: 'مصدر التقييم',
  assessment_date: 'تاريخ التقييم',
  assessed_by: 'الفاحص',
  edss: 'EDSS',
  walking_distance_m: 'مسافة المشي',
  walking_aid: 'وسيلة المساعدة',
  visual_acuity_right: 'حدة البصر يمين',
  visual_acuity_left: 'حدة البصر يسار',
  rapd: 'RAPD',
  color_vision_right: 'رؤية الألوان يمين',
  color_vision_left: 'رؤية الألوان يسار',
  t25fw_unable: 'غير قادر على الإجراء',
  t25fw_steps: 'عدد الخطوات',
  t25fw_trial1_sec: 'المحاولة 1',
  t25fw_trial2_sec: 'المحاولة 2',
  sdmt_correct: 'SDMT',
  phq9_severity: 'PHQ-9',
  notes: 'الملاحظات',
  ...Object.fromEntries([...FS_SCORES, ...POWER_SCORES].map((score) => [score.name, score.label])),
}
