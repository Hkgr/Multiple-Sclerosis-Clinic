/*
 * منطق جلسات تسريب Rituximab (3.3) دون واجهة ولا استيراد (tests/infusion-logic.test.mjs):
 * التحويل بين ردّ الخادم وقيم النموذج وجسم POST/PUT، والتحقق كما في InfusionRequest، والقيم التابعة المخفية،
 * ووحدات الدمج عند التعارض، وتصفية السجل وملخصه.
 * لا قاعدة طبية: لا جرعة مقترحة، ولا موعد محسوب، ولا جاهزية مستنتجة، ولا تفسير لتحليل أو لـ EDSS.
 * القيم في النموذج نصوص: '' = لم يُسجّل (null عند الإرسال)، و'0' صفر مسجّل. نعم/لا: 'true' | 'false' | ''.
 */

export type Tri = '' | 'true' | 'false'

/** تحاليل يوم التسريب التي يديرها نموذج الجلسة، كما في Infusion::LAB_CODES */
export const LAB_CODES = ['WBC', 'ALC', 'ANC'] as const
export type LabCode = (typeof LAB_CODES)[number]

export const DOSES = ['500', '1000'] as const
export const NOTES_MAX = 5000
export const DETAILS_MAX = 255
export const EFFECTS_MAX = 500
export const EDSS_VALUES = ['0', ...Array.from({ length: 19 }, (_, index) => String(1 + index * 0.5))]

/** حقول التقييم العصبي كما في FormRules::assessment: التعديل الكامل يرسلها كلها، فتبقى قيم التقييم التي لا يعرضها النموذج */
export const ASSESSMENT_KEYS = [
  'fs_pyramidal', 'fs_cerebellar', 'fs_brainstem', 'fs_sensory', 'fs_bowel_bladder', 'fs_visual', 'fs_cerebral',
  'power_upper_right', 'power_upper_left', 'power_lower_right', 'power_lower_left', 'sdmt_correct',
  'edss', 'walking_distance_m', 'walking_aid', 'visual_acuity_right', 'visual_acuity_left', 'rapd',
  'color_vision_right', 'color_vision_left', 't25fw_unable', 't25fw_steps', 't25fw_trial1_sec', 't25fw_trial2_sec',
  'phq9_severity', 'notes',
] as const

type Scalar = string | number | boolean | null
/** سطر في قائمة أو كائن مسطّح (التقييم، الموعد القادم، نتيجة تحليل) */
export type JsonRow = { [key: string]: Scalar }
export type InfusionBody = { [key: string]: Scalar | JsonRow | JsonRow[] }

export type InfusionFormValues = {
  treatment_id: string
  infusion_date: string
  cycle_number: string
  dose_mg: string
  timing: string
  delay_days: string
  clinical_response: string
  disease_activity_since_last: Tri
  relapse_since_last: Tri
  new_mri_activity: string
  infection_screen: string
  recent_infection: Tri
  edss: string
  labs: Record<LabCode, string>
  premedications: string[]
  premedication_details: Record<string, string>
  dose_completed: Tri
  incomplete_reason: string
  had_reaction: Tri
  reaction_severity: string
  was_stopped: Tri
  was_resumed: Tri
  reactions: string[]
  reaction_details: Record<string, string>
  actions: string[]
  post_infusion_effects: Tri
  post_infusion_effects_details: string
  next_dose_decision: string
  postpone_stop_reason: string
  next_date: string
  next_time: string
  notes: string
}

type Maybe<T> = T | null | undefined

/** الجلسة كما يعيدها InfusionResource (الحقول التي يحتاجها هذا الملف) */
export type InfusionRecord = {
  id: number
  treatment_id: number
  infusion_date: string
  cycle_number?: Maybe<number>
  dose_mg?: Maybe<number>
  timing?: Maybe<string>
  delay_days?: Maybe<number>
  clinical_response?: Maybe<string>
  disease_activity_since_last?: Maybe<boolean>
  relapse_since_last?: Maybe<boolean>
  new_mri_activity?: Maybe<string>
  infection_screen?: Maybe<string>
  recent_infection?: Maybe<boolean>
  dose_completed?: Maybe<boolean>
  incomplete_reason?: Maybe<string>
  had_reaction?: Maybe<boolean>
  reaction_severity?: Maybe<string>
  was_stopped?: Maybe<boolean>
  was_resumed?: Maybe<boolean>
  post_infusion_effects?: Maybe<boolean>
  post_infusion_effects_details?: Maybe<string>
  next_dose_decision?: Maybe<string>
  postpone_stop_reason?: Maybe<string>
  notes?: Maybe<string>
  premedications?: readonly { premedication: string; details?: Maybe<string> }[]
  reactions?: readonly { reaction: string; details?: Maybe<string> }[]
  actions?: readonly { action: string }[]
  assessment?: Maybe<Readonly<Record<string, unknown>>>
  next_appointment?: Maybe<{ appointment_date: string; appointment_time?: Maybe<string> }>
  lab_results?: readonly { code: string; value: Maybe<number> }[]
  revision?: string
}

/** الموعد الذي تكمله الجلسة الجديدة كما رآه المستخدم، أو null لجلسة مستقلة */
export type AppointmentLink = { id: number; revision: string } | null

const tri = (value: Maybe<boolean>): Tri => (value === true ? 'true' : value === false ? 'false' : '')
const str = (value: Maybe<string | number>) => (value === null || value === undefined ? '' : String(value))
const emptyLabs = (): Record<LabCode, string> => ({ WBC: '', ALC: '', ANC: '' })

export function emptyInfusionForm(overrides: Partial<InfusionFormValues> = {}): InfusionFormValues {
  return {
    treatment_id: '',
    infusion_date: '',
    cycle_number: '',
    dose_mg: '',
    timing: '',
    delay_days: '',
    clinical_response: '',
    disease_activity_since_last: '',
    relapse_since_last: '',
    new_mri_activity: '',
    infection_screen: '',
    recent_infection: '',
    edss: '',
    labs: emptyLabs(),
    premedications: [],
    premedication_details: {},
    dose_completed: '',
    incomplete_reason: '',
    had_reaction: '',
    reaction_severity: '',
    was_stopped: '',
    was_resumed: '',
    reactions: [],
    reaction_details: {},
    actions: [],
    post_infusion_effects: '',
    post_infusion_effects_details: '',
    next_dose_decision: '',
    postpone_stop_reason: '',
    next_date: '',
    next_time: '',
    notes: '',
    ...overrides,
  }
}

/** قيمة EDSS كما تظهر في الخيارات ('0' و'1' و'1.5'…)، لا 1.0 */
export const edssText = (value: Maybe<number | string>) => (value === null || value === undefined || value === '' ? '' : String(Number(value)))

/** قيمة تحليل كما سُجّلت، دون أصفار زائدة (0.800 → 0.8، و0 تبقى 0) */
export const labText = (value: Maybe<number | string>) => (value === null || value === undefined || value === '' ? '' : String(Number(value)))

export function infusionToForm(record: InfusionRecord): InfusionFormValues {
  const labs = emptyLabs()
  for (const row of record.lab_results ?? []) if ((LAB_CODES as readonly string[]).includes(row.code)) labs[row.code as LabCode] = labText(row.value)
  const premedications = [...(record.premedications ?? [])].map((row) => row.premedication).sort()
  const reactions = [...(record.reactions ?? [])].map((row) => row.reaction).sort()
  return {
    treatment_id: String(record.treatment_id),
    infusion_date: record.infusion_date,
    cycle_number: str(record.cycle_number),
    dose_mg: str(record.dose_mg),
    timing: str(record.timing),
    delay_days: str(record.delay_days),
    clinical_response: str(record.clinical_response),
    disease_activity_since_last: tri(record.disease_activity_since_last),
    relapse_since_last: tri(record.relapse_since_last),
    new_mri_activity: str(record.new_mri_activity),
    infection_screen: str(record.infection_screen),
    recent_infection: tri(record.recent_infection),
    edss: edssText(record.assessment?.edss as Maybe<number>),
    labs,
    premedications,
    premedication_details: Object.fromEntries((record.premedications ?? []).map((row) => [row.premedication, row.details ?? ''])),
    dose_completed: tri(record.dose_completed),
    incomplete_reason: str(record.incomplete_reason),
    had_reaction: tri(record.had_reaction),
    reaction_severity: str(record.reaction_severity),
    was_stopped: tri(record.was_stopped),
    was_resumed: tri(record.was_resumed),
    reactions,
    reaction_details: Object.fromEntries((record.reactions ?? []).map((row) => [row.reaction, row.details ?? ''])),
    actions: [...(record.actions ?? [])].map((row) => row.action).sort(),
    post_infusion_effects: tri(record.post_infusion_effects),
    post_infusion_effects_details: str(record.post_infusion_effects_details),
    next_dose_decision: str(record.next_dose_decision),
    postpone_stop_reason: str(record.postpone_stop_reason),
    next_date: record.next_appointment?.appointment_date ?? '',
    next_time: record.next_appointment?.appointment_time ? record.next_appointment.appointment_time.slice(0, 5) : '',
    notes: str(record.notes),
  }
}

/** الأرقام العربية والفارسية إلى لاتينية، والفاصلة العشرية العربية إلى نقطة */
export function asciiDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.')
    .trim()
}

const integer = (value: string) => (value.trim() === '' ? null : Number(asciiDigits(value)))
const decimal = (value: string) => (value.trim() === '' ? null : Number(asciiDigits(value)))
const text = (value: string) => (value.trim() === '' ? null : value.trim())
const bool = (value: Tri) => (value === 'true' ? true : value === 'false' ? false : null)
/** القائمة متعددة الاختيار دون تكرار وبترتيب ثابت (الترتيب لا يغيّر المعنى) */
const codes = (list: readonly string[] | undefined) => [...new Set(list ?? [])].sort()

/** ما يظهر من الحقول التابعة حسب الإجابات التي تسبقها: الإخفاء والإرسال من القاعدة نفسها */
export function visibility(values: Pick<InfusionFormValues, 'timing' | 'dose_completed' | 'had_reaction' | 'was_stopped' | 'post_infusion_effects' | 'next_dose_decision'>) {
  const reaction = values.had_reaction === 'true'
  return {
    delay: values.timing === 'late',
    incomplete: values.dose_completed === 'false',
    reaction,
    resumed: reaction && values.was_stopped === 'true',
    effects: values.post_infusion_effects === 'true',
    reason: values.next_dose_decision === 'postpone' || values.next_dose_decision === 'stop',
    next: values.next_dose_decision !== 'stop',
  }
}

/**
 * جسم الطلب كما يقبله InfusionRequest: كل الحقول حاضرة دائماً (التعديل كامل)، والفارغ null، والتابع المخفي null أو [].
 * الإنشاء يذكر موعده صراحة (appointment_id أو null)، والتعديل يرسل بصمة الجلسة ولا يذكر موعداً.
 * assessmentBase: التقييم المحفوظ للجلسة (عند التعديل)، فتبقى حقوله التي لا يعرضها النموذج كما هي.
 */
export function toInfusionPayload(
  values: InfusionFormValues,
  options: { revision?: string; appointment?: AppointmentLink; assessmentBase?: Maybe<Readonly<Record<string, unknown>>> } = {},
): InfusionBody {
  const shown = visibility(values)
  const premedications = codes(values.premedications)
  const reactions = shown.reaction ? codes(values.reactions) : []
  const nextDate = shown.next ? values.next_date.trim() : ''
  const body: InfusionBody = {
    treatment_id: values.treatment_id === '' ? null : Number(values.treatment_id),
    infusion_date: values.infusion_date,
    cycle_number: integer(values.cycle_number),
    dose_mg: integer(values.dose_mg),
    timing: text(values.timing),
    delay_days: shown.delay ? integer(values.delay_days) : null,
    clinical_response: text(values.clinical_response),
    disease_activity_since_last: bool(values.disease_activity_since_last),
    relapse_since_last: bool(values.relapse_since_last),
    new_mri_activity: text(values.new_mri_activity),
    infection_screen: text(values.infection_screen),
    recent_infection: bool(values.recent_infection),
    dose_completed: bool(values.dose_completed),
    incomplete_reason: shown.incomplete ? text(values.incomplete_reason) : null,
    had_reaction: bool(values.had_reaction),
    reaction_severity: shown.reaction ? text(values.reaction_severity) : null,
    was_stopped: shown.reaction ? bool(values.was_stopped) : null,
    was_resumed: shown.resumed ? bool(values.was_resumed) : null,
    post_infusion_effects: bool(values.post_infusion_effects),
    post_infusion_effects_details: shown.effects ? text(values.post_infusion_effects_details) : null,
    next_dose_decision: text(values.next_dose_decision),
    postpone_stop_reason: shown.reason ? text(values.postpone_stop_reason) : null,
    notes: text(values.notes),
    premedications: premedications.map((code) => ({ premedication: code, details: text(values.premedication_details[code] ?? '') })),
    reactions: reactions.map((code) => ({ reaction: code, details: text(values.reaction_details[code] ?? '') })),
    actions: shown.reaction ? codes(values.actions).map((code) => ({ action: code })) : [],
    assessment: assessmentPayload(values.edss, options.assessmentBase),
    next_appointment: nextDate ? { appointment_date: nextDate, appointment_time: values.next_time.trim() || null } : null,
    lab_results: LAB_CODES.filter((code) => values.labs[code].trim() !== '').map((code) => ({ code, value: decimal(values.labs[code]) })),
  }
  if (options.revision !== undefined) body.revision = options.revision
  else if (options.appointment !== undefined) {
    body.appointment_id = options.appointment?.id ?? null
    body.appointment_revision = options.appointment?.revision ?? null
  }
  return body
}

/** التقييم: EDSS من النموذج وبقية الحقول كما حُفظت. لا تقييم فارغ: بلا أي قيمة = null (ويُحذف المحفوظ الفارغ) */
function assessmentPayload(edss: string, saved: Maybe<Readonly<Record<string, unknown>>>): JsonRow | null {
  const assessment: JsonRow = {}
  for (const key of ASSESSMENT_KEYS) {
    const value = saved?.[key]
    assessment[key] = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null
  }
  assessment.edss = edss === '' ? null : Number(edss)
  // الخادم يخزّن t25fw_unable دون NULL (الافتراضي false)، فيُرسل كما يُحفظ ليطابق الجسمُ المحفوظَ عند التحقق
  assessment.t25fw_unable = assessment.t25fw_unable === true
  // t25fw_unable = false هو «غير مسجّل» في المحفوظ، فلا يجعل التقييم غير فارغ
  const filled = ASSESSMENT_KEYS.some((key) => assessment[key] !== null && !(key === 't25fw_unable' && assessment[key] === false))
  return filled ? assessment : null
}

/** قيم مدخلة في حقول تابعة صارت مخفية: تُحذف عند الحفظ، فتُعرض قبلها للتأكيد */
export function hiddenLosses(values: InfusionFormValues): string[] {
  const shown = visibility(values)
  const lost: string[] = []
  if (!shown.delay && values.delay_days.trim()) lost.push('delay_days')
  if (!shown.incomplete && values.incomplete_reason) lost.push('incomplete_reason')
  if (!shown.reaction) {
    if (values.reaction_severity) lost.push('reaction_severity')
    if (values.was_stopped) lost.push('was_stopped')
    if (codes(values.reactions).length) lost.push('reactions')
    if (codes(values.actions).length) lost.push('actions')
  }
  if (!shown.resumed && values.was_resumed) lost.push('was_resumed')
  if (!shown.effects && values.post_infusion_effects_details.trim()) lost.push('post_infusion_effects_details')
  if (!shown.reason && values.postpone_stop_reason.trim()) lost.push('postpone_stop_reason')
  if (!shown.next && values.next_date.trim()) lost.push('next_date')
  return lost
}

export type LabLimit = { code: string; unit: string; max: number | null; name_en?: string }

export type ValidationContext = {
  today: string
  /** تاريخ بدء العلاج المختار، إن سُجّل */
  treatmentStart: string | null
  labs: readonly LabLimit[]
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** قواعد InfusionRequest نفسها (ما يُعرف قبل الإرسال). الخادم يعيد التحقق دائماً */
export function validateInfusion(values: InfusionFormValues, context: ValidationContext): Record<string, string> {
  const errors: Record<string, string> = {}
  const shown = visibility(values)
  const between = (key: keyof InfusionFormValues, raw: string, min: number, max: number, message: string) => {
    if (raw.trim() === '') return
    const value = Number(asciiDigits(raw))
    if (!Number.isInteger(value) || value < min || value > max) errors[key] = message
  }

  if (values.treatment_id === '') errors.treatment_id = 'اختر علاج Rituximab الذي تتبعه الجلسة.'
  if (values.infusion_date === '') errors.infusion_date = 'أدخل تاريخ التسريب.'
  else if (!DATE.test(values.infusion_date) || values.infusion_date <= '1950-01-01') errors.infusion_date = 'تاريخ غير صالح.'
  else if (values.infusion_date > context.today) errors.infusion_date = 'تاريخ التسريب لا يكون في المستقبل.'
  else if (context.treatmentStart && values.infusion_date < context.treatmentStart) errors.infusion_date = 'تاريخ التسريب يسبق بدء العلاج.'

  between('cycle_number', values.cycle_number, 1, 200, 'رقم الدورة عدد صحيح من 1 إلى 200.')
  if (values.dose_mg !== '' && !(DOSES as readonly string[]).includes(values.dose_mg)) errors.dose_mg = 'الجرعة 500 أو 1000 ملغ فقط.'
  if (shown.delay) between('delay_days', values.delay_days, 1, 3650, 'أيام التأخير عدد صحيح من 1 إلى 3650.')
  if (values.edss !== '' && !EDSS_VALUES.includes(values.edss)) errors.edss = 'EDSS: 0 أو من 1 إلى 10 بخطوة 0.5.'

  const labValues: Partial<Record<LabCode, number>> = {}
  for (const code of LAB_CODES) {
    const raw = values.labs[code].trim()
    if (raw === '') continue
    const value = Number(asciiDigits(raw))
    const limit = context.labs.find((item) => item.code === code)
    if (!Number.isFinite(value) || value < 0) errors[`labs.${code}`] = `قيمة ${code} رقم لا يقل عن صفر.`
    else if (limit?.max != null && value > limit.max) errors[`labs.${code}`] = `قيمة ${code} كبيرة جداً. تأكد أنها بوحدة ${limit.unit}.`
    else labValues[code] = value
  }
  const wbc = labValues.WBC
  if (wbc !== undefined && !LAB_CODES.some((code) => errors[`labs.${code}`])) {
    for (const code of ['ANC', 'ALC'] as const) {
      const value = labValues[code]
      if (value !== undefined && value > wbc) errors[`labs.${code}`] = `${code} لا يمكن أن يتجاوز الكريات البيض (WBC). تأكد من الوحدة: ×10³/µL.`
    }
  }

  for (const code of codes(values.premedications)) {
    if ((values.premedication_details[code] ?? '').trim().length > DETAILS_MAX) errors[`premedication_details.${code}`] = `التفاصيل حتى ${DETAILS_MAX} حرف.`
  }
  if (shown.reaction) {
    for (const code of codes(values.reactions)) {
      if ((values.reaction_details[code] ?? '').trim().length > DETAILS_MAX) errors[`reaction_details.${code}`] = `التفاصيل حتى ${DETAILS_MAX} حرف.`
    }
  }
  if (shown.effects && values.post_infusion_effects_details.trim().length > EFFECTS_MAX) errors.post_infusion_effects_details = `التفاصيل حتى ${EFFECTS_MAX} حرف.`
  if (shown.reason && values.postpone_stop_reason.trim().length > DETAILS_MAX) errors.postpone_stop_reason = `السبب حتى ${DETAILS_MAX} حرف.`
  if (values.notes.trim().length > NOTES_MAX) errors.notes = `الملاحظات حتى ${NOTES_MAX} حرف.`

  if (shown.next) {
    const next = values.next_date.trim()
    if (next !== '' && !DATE.test(next)) errors.next_date = 'تاريخ غير صالح.'
    else if (next !== '' && values.infusion_date && next <= values.infusion_date) errors.next_date = 'الموعد القادم يجب أن يكون بعد تاريخ الجلسة.'
    if (values.next_time.trim() !== '' && next === '') errors.next_date = 'أدخل تاريخ الموعد القادم مع وقته.'
    if (values.next_time.trim() !== '' && !TIME.test(values.next_time.trim())) errors.next_time = 'وقت غير صالح.'
  }
  return errors
}

/** أخطاء مسطّحة (labs.WBC) إلى بنية react-hook-form */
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

export const FIELD_LABELS: Record<string, string> = {
  treatment_id: 'علاج Rituximab',
  infusion_date: 'تاريخ التسريب',
  cycle_number: 'رقم الدورة',
  dose_mg: 'الجرعة',
  timing: 'توقيت الجلسة',
  delay_days: 'أيام التأخير',
  clinical_response: 'الاستجابة السريرية',
  disease_activity_since_last: 'نشاط المرض منذ آخر جرعة',
  relapse_since_last: 'انتكاسة منذ آخر جرعة',
  new_mri_activity: 'نشاط جديد في MRI',
  infection_screen: 'فحص العدوى',
  recent_infection: 'عدوى حديثة',
  edss: 'EDSS',
  'labs.WBC': 'WBC',
  'labs.ALC': 'ALC',
  'labs.ANC': 'ANC',
  premedications: 'الأدوية المسبقة',
  dose_completed: 'اكتمال الجرعة',
  incomplete_reason: 'سبب عدم الاكتمال',
  had_reaction: 'تفاعل أثناء التسريب',
  reaction_severity: 'شدة التفاعل',
  was_stopped: 'إيقاف التسريب',
  was_resumed: 'استئناف التسريب',
  reactions: 'نوع التفاعل',
  actions: 'الإجراءات المتخذة',
  post_infusion_effects: 'آثار بعد التسريب',
  post_infusion_effects_details: 'تفاصيل الآثار بعد التسريب',
  next_dose_decision: 'قرار الجرعة القادمة',
  postpone_stop_reason: 'سبب التأجيل أو الإيقاف',
  next_date: 'تاريخ الموعد القادم',
  next_time: 'وقت الموعد القادم',
  notes: 'الملاحظات',
}

export const fieldLabel = (path: string) =>
  FIELD_LABELS[path] ?? (path.startsWith('premedication_details.') ? 'تفاصيل الدواء المسبق' : path.startsWith('reaction_details.') ? 'تفاصيل التفاعل' : path)

export const SECTION_IDS = ['session', 'before', 'assessment', 'labs', 'premeds', 'during', 'after', 'decision', 'notes'] as const
export type SectionId = (typeof SECTION_IDS)[number]

export function sectionOf(path: string): SectionId {
  const head = path.split('.')[0]
  if (['treatment_id', 'infusion_date', 'cycle_number', 'dose_mg', 'timing', 'delay_days', 'appointment'].includes(head)) return 'session'
  if (['clinical_response', 'disease_activity_since_last', 'relapse_since_last', 'new_mri_activity', 'infection_screen', 'recent_infection'].includes(head)) return 'before'
  if (head === 'edss' || head === 'assessment') return 'assessment'
  if (head === 'labs') return 'labs'
  if (head === 'premedications' || head === 'premedication_details') return 'premeds'
  if (['post_infusion_effects', 'post_infusion_effects_details'].includes(head)) return 'after'
  if (['next_dose_decision', 'postpone_stop_reason', 'next_date', 'next_time'].includes(head)) return 'decision'
  if (head === 'notes') return 'notes'
  return 'during'
}

/**
 * مفتاح خطأ الخادم إلى حقل النموذج: lab_results.0.value → labs.<رمز السطر المرسل>، وpremedications.1.details → تفاصيل الدواء نفسه،
 * وnext_appointment.appointment_date → next_date. ما لا يقابله حقل يُعرض رسالة عامة (null).
 */
export function formPathForServerKey(key: string, body: Readonly<InfusionBody> | null): string | null {
  const parts = key.split('.')
  const row = (list: string, field: string) => {
    const rows = body?.[list]
    const item = Array.isArray(rows) ? rows[Number(parts[1])] : undefined
    return item && typeof item === 'object' && !Array.isArray(item) ? String(item[field] ?? '') : ''
  }
  if (parts[0] === 'lab_results') {
    const code = row('lab_results', 'code')
    return code ? `labs.${code}` : null
  }
  if (parts[0] === 'premedications') return parts[2] === 'details' && row('premedications', 'premedication') ? `premedication_details.${row('premedications', 'premedication')}` : 'premedications'
  if (parts[0] === 'reactions') return parts[2] === 'details' && row('reactions', 'reaction') ? `reaction_details.${row('reactions', 'reaction')}` : 'reactions'
  if (parts[0] === 'actions') return 'actions'
  if (key === 'next_appointment.appointment_date' || key === 'next_appointment') return 'next_date'
  if (key === 'next_appointment.appointment_time') return 'next_time'
  if (parts[0] === 'assessment') return 'edss'
  return key in FIELD_LABELS ? key : null
}

/* ───────────── وحدات الدمج عند التعارض (409 infusion_changed) ───────────── */

/**
 * كل وحدة قيمة أو مجموعة مترابطة تُحسم معاً: الجرعة وتوقيتها، والتفاعل بنوعه وتفاصيله وإجراءاته، والإيقاف والاستئناف،
 * والآثار بتفاصيلها، والقرار بسببه وموعده، والتقييم. القوائم بمفتاح منطقي (رمز الدواء أو التفاعل) لا بترتيب.
 */
export function infusionUnits(values: InfusionFormValues): Record<string, unknown> {
  const keyed = (list: string[], details: Record<string, string>) => codes(list).map((code) => ({ code, details: (details[code] ?? '').trim() }))
  return {
    session: { treatment_id: values.treatment_id, infusion_date: values.infusion_date },
    dose: { cycle_number: values.cycle_number.trim(), dose_mg: values.dose_mg, timing: values.timing, delay_days: values.timing === 'late' ? values.delay_days.trim() : '' },
    clinical_response: values.clinical_response,
    disease_activity_since_last: values.disease_activity_since_last,
    relapse_since_last: values.relapse_since_last,
    new_mri_activity: values.new_mri_activity,
    infection_screen: values.infection_screen,
    recent_infection: values.recent_infection,
    assessment: values.edss,
    ...Object.fromEntries(LAB_CODES.map((code) => [`lab.${code}`, values.labs[code].trim()])),
    premedications: keyed(values.premedications, values.premedication_details),
    completion: { dose_completed: values.dose_completed, incomplete_reason: values.dose_completed === 'false' ? values.incomplete_reason : '' },
    reaction:
      values.had_reaction === 'true'
        ? { had_reaction: 'true', reaction_severity: values.reaction_severity, reactions: keyed(values.reactions, values.reaction_details), actions: codes(values.actions) }
        : { had_reaction: values.had_reaction, reaction_severity: '', reactions: [], actions: [] },
    stop: values.had_reaction === 'true' ? { was_stopped: values.was_stopped, was_resumed: values.was_stopped === 'true' ? values.was_resumed : '' } : { was_stopped: '', was_resumed: '' },
    effects: { post_infusion_effects: values.post_infusion_effects, details: values.post_infusion_effects === 'true' ? values.post_infusion_effects_details.trim() : '' },
    decision: {
      next_dose_decision: values.next_dose_decision,
      postpone_stop_reason: visibility(values).reason ? values.postpone_stop_reason.trim() : '',
      next_date: values.next_dose_decision === 'stop' ? '' : values.next_date.trim(),
      next_time: values.next_dose_decision === 'stop' ? '' : values.next_time.trim(),
    },
    notes: values.notes.trim(),
  }
}

type KeyedUnit = { code: string; details: string }[]

export function formFromUnits(units: Record<string, unknown>): InfusionFormValues {
  const unit = <T>(key: string) => units[key] as T
  const session = unit<{ treatment_id: string; infusion_date: string }>('session')
  const dose = unit<{ cycle_number: string; dose_mg: string; timing: string; delay_days: string }>('dose')
  const premeds = unit<KeyedUnit>('premedications')
  const completion = unit<{ dose_completed: Tri; incomplete_reason: string }>('completion')
  const reaction = unit<{ had_reaction: Tri; reaction_severity: string; reactions: KeyedUnit; actions: string[] }>('reaction')
  const stop = unit<{ was_stopped: Tri; was_resumed: Tri }>('stop')
  const effects = unit<{ post_infusion_effects: Tri; details: string }>('effects')
  const decision = unit<{ next_dose_decision: string; postpone_stop_reason: string; next_date: string; next_time: string }>('decision')
  return emptyInfusionForm({
    ...session,
    ...dose,
    clinical_response: unit<string>('clinical_response'),
    disease_activity_since_last: unit<Tri>('disease_activity_since_last'),
    relapse_since_last: unit<Tri>('relapse_since_last'),
    new_mri_activity: unit<string>('new_mri_activity'),
    infection_screen: unit<string>('infection_screen'),
    recent_infection: unit<Tri>('recent_infection'),
    edss: unit<string>('assessment'),
    labs: { WBC: unit<string>('lab.WBC'), ALC: unit<string>('lab.ALC'), ANC: unit<string>('lab.ANC') },
    premedications: premeds.map((row) => row.code),
    premedication_details: Object.fromEntries(premeds.map((row) => [row.code, row.details])),
    ...completion,
    had_reaction: reaction.had_reaction,
    reaction_severity: reaction.reaction_severity,
    reactions: reaction.reactions.map((row) => row.code),
    reaction_details: Object.fromEntries(reaction.reactions.map((row) => [row.code, row.details])),
    actions: reaction.actions,
    ...stop,
    post_infusion_effects: effects.post_infusion_effects,
    post_infusion_effects_details: effects.details,
    ...decision,
    notes: unit<string>('notes'),
  })
}

export const UNIT_LABELS: Record<string, string> = {
  session: 'العلاج وتاريخ الجلسة',
  dose: 'الدورة والجرعة والتوقيت',
  assessment: 'EDSS',
  'lab.WBC': 'WBC',
  'lab.ALC': 'ALC',
  'lab.ANC': 'ANC',
  premedications: 'الأدوية المسبقة',
  completion: 'اكتمال الجرعة',
  reaction: 'التفاعل ونوعه وإجراءاته',
  stop: 'الإيقاف والاستئناف',
  effects: 'الآثار بعد التسريب',
  decision: 'قرار الجرعة القادمة وسببه وموعده',
}

export const labelForUnit = (key: string) => UNIT_LABELS[key] ?? FIELD_LABELS[key] ?? key

/* ───────────── السجل: التصفية والملخص ───────────── */

export type ListRow = {
  id: number
  treatment_id: number
  infusion_date: string
  cycle_number?: Maybe<number>
  dose_mg?: Maybe<number>
  dose_completed?: Maybe<boolean>
  had_reaction?: Maybe<boolean>
  next_dose_decision?: Maybe<string>
}

export type ListFilters = { from: string; to: string; treatment: string; dose: string; completed: Tri | 'none'; reaction: Tri | 'none'; decision: string }
export const NO_LIST_FILTERS: ListFilters = { from: '', to: '', treatment: '', dose: '', completed: '', reaction: '', decision: '' }
export const hasListFilters = (filters: ListFilters) => Object.values(filters).some((value) => value !== '')

const matchesTri = (value: Maybe<boolean>, wanted: Tri | 'none') => wanted === '' || (wanted === 'none' ? value == null : value === (wanted === 'true'))

/** تصفية محلية على قائمة الخادم كما هي (الأحدث أولاً). 'none' = غير مسجّل */
export function filterInfusions<T extends ListRow>(rows: readonly T[], filters: ListFilters): T[] {
  return rows.filter(
    (row) =>
      (!filters.from || row.infusion_date >= filters.from) &&
      (!filters.to || row.infusion_date <= filters.to) &&
      (!filters.treatment || String(row.treatment_id) === filters.treatment) &&
      (!filters.dose || (filters.dose === 'none' ? row.dose_mg == null : String(row.dose_mg) === filters.dose)) &&
      matchesTri(row.dose_completed, filters.completed) &&
      matchesTri(row.had_reaction, filters.reaction) &&
      (!filters.decision || (filters.decision === 'none' ? !row.next_dose_decision : row.next_dose_decision === filters.decision)),
  )
}

/** الملخص من القائمة نفسها: العدد وآخر جلسة كما سُجّلت (دورتها وجرعتها). لا شيء محسوب للمستقبل */
export function infusionSummary<T extends ListRow>(rows: readonly T[]) {
  const last = [...rows].sort((a, b) => b.infusion_date.localeCompare(a.infusion_date) || b.id - a.id)[0] ?? null
  return { count: rows.length, last }
}

/** موعد التسريب القادم المحجوز فعلاً (لا محسوب): أقرب موعد تسريب نشط من اليوم فصاعداً */
export function nextInfusionAppointment<T extends { appointment_type: string; status: string; appointment_date: string; appointment_time?: Maybe<string> }>(rows: readonly T[], today: string): T | null {
  return (
    [...rows]
      .filter((row) => row.appointment_type === 'infusion' && ['scheduled', 'waiting', 'with_doctor'].includes(row.status) && row.appointment_date >= today)
      .sort((a, b) => a.appointment_date.localeCompare(b.appointment_date) || (a.appointment_time ?? '99').localeCompare(b.appointment_time ?? '99'))[0] ?? null
  )
}
