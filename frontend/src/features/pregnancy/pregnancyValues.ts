import type { SavedPregnancy } from './api'

/*
 * منطق الحمل (2.3) بلا واجهة ولا استيراد (tests/pregnancy-logic.test.mjs): قيم النموذج وجسم الطلب،
 * والتعرض للدواء بالأثلاث، وقواعد الإدخال كما يطبقها الخادم (PregnancyRequest)، ووحدات الدمج بعد 409.
 * لا توصية علاجية ولا استنتاج: ما لم يُسجَّل يبقى «غير مسجّل»، ولا يُعدّ «لا».
 */

export const ONGOING = 'ongoing'
export const PREGNANT = 'pregnant'

/** التعرض في الأثلاث الثلاثة: true = تعرض، false = لا تعرض، null = غير مسجّل */
export type Exposure = readonly [boolean | null, boolean | null, boolean | null]
export const UNRECORDED: Exposure = [null, null, null]
export const NO_EXPOSURE: Exposure = [false, false, false]
export const TRIMESTERS = ['الثلث الأول', 'الثلث الثاني', 'الثلث الثالث'] as const

export type PregnancyForm = {
  pregnancy_start_date: string
  treatment_id: string
  treatment_stop_date: string
  exposure: Exposure
  outcome: string
  relapse_12m_postpartum: string
  treatment_resume_date: string
  notes: string
}

export type PregnancyBody = {
  pregnancy_start_date: string | null
  treatment_id: number | null
  treatment_stop_date: string | null
  exposure_trimester_1: boolean | null
  exposure_trimester_2: boolean | null
  exposure_trimester_3: boolean | null
  outcome: string | null
  relapse_12m_postpartum: string | null
  treatment_resume_date: string | null
  notes: string | null
}

export const DATE_FIELDS = ['pregnancy_start_date', 'treatment_stop_date', 'treatment_resume_date'] as const
export type FieldKey = Exclude<keyof PregnancyForm, 'exposure'> | 'exposure'
export type FormErrors = Partial<Record<FieldKey | 'form', string>>

export function emptyForm(): PregnancyForm {
  return {
    pregnancy_start_date: '',
    treatment_id: '',
    treatment_stop_date: '',
    exposure: UNRECORDED,
    outcome: '',
    relapse_12m_postpartum: '',
    treatment_resume_date: '',
    notes: '',
  }
}

const text = (value: string | null | undefined) => value ?? ''

export function formFromRecord(record: SavedPregnancy): PregnancyForm {
  return {
    pregnancy_start_date: text(record.pregnancy_start_date),
    treatment_id: record.treatment_id === null ? '' : String(record.treatment_id),
    treatment_stop_date: text(record.treatment_stop_date),
    exposure: [record.exposure_trimester_1, record.exposure_trimester_2, record.exposure_trimester_3],
    outcome: text(record.outcome),
    relapse_12m_postpartum: text(record.relapse_12m_postpartum),
    treatment_resume_date: text(record.treatment_resume_date),
    notes: text(record.notes),
  }
}

const orNull = (value: string) => (value.trim() === '' ? null : value.trim())

/** جسم الطلب كاملاً: الفارغ null (غير مسجّل)، ولا يُرسل false إلا لما اختير صراحة */
export function toBody(form: PregnancyForm): PregnancyBody {
  return {
    pregnancy_start_date: orNull(form.pregnancy_start_date),
    treatment_id: form.treatment_id === '' ? null : Number(form.treatment_id),
    treatment_stop_date: orNull(form.treatment_stop_date),
    exposure_trimester_1: form.exposure[0],
    exposure_trimester_2: form.exposure[1],
    exposure_trimester_3: form.exposure[2],
    outcome: orNull(form.outcome),
    relapse_12m_postpartum: orNull(form.relapse_12m_postpartum),
    treatment_resume_date: orNull(form.treatment_resume_date),
    notes: orNull(form.notes),
  }
}

/* ───────────── التعرض للدواء ───────────── */

export const isNoExposure = (exposure: Exposure) => exposure.every((value) => value === false)

/**
 * اختيار ثلث أو إلغاؤه. الاختيار يلغي «لا يوجد تعرض» (فتصبح بقية الأثلاث غير مسجّلة، لا «لا»)،
 * وإلغاء الثلث يعيده غير مسجّل. «لا» محفوظة لثلث آخر تبقى كما هي.
 */
export function toggleTrimester(exposure: Exposure, index: 0 | 1 | 2): Exposure {
  const from = exposure[index] !== true && isNoExposure(exposure) ? UNRECORDED : exposure
  const next = [...from] as [boolean | null, boolean | null, boolean | null]
  next[index] = exposure[index] === true ? null : true
  return next
}

/** «لا يوجد تعرض» = الأثلاث الثلاثة لا. إلغاؤه يعيدها غير مسجّلة */
export function toggleNoExposure(exposure: Exposure): Exposure {
  return isNoExposure(exposure) ? UNRECORDED : NO_EXPOSURE
}

/** وصف التعرض للعرض: «غير مسجّل» يختلف عن «لا يوجد تعرض» */
export function exposureText(exposure: Exposure): string {
  if (isNoExposure(exposure)) return 'لا يوجد تعرض'
  if (exposure.every((value) => value === null)) return 'غير مسجّل'
  const exposed = TRIMESTERS.filter((_, index) => exposure[index] === true)
  const notExposed = TRIMESTERS.filter((_, index) => exposure[index] === false)
  return [exposed.length > 0 && `تعرض في ${exposed.join(' و')}`, notExposed.length > 0 && `لا تعرض في ${notExposed.join(' و')}`].filter(Boolean).join('، ')
}

/* ───────────── قواعد الإدخال ───────────── */

export function isEmptyForm(form: PregnancyForm): boolean {
  return Object.values(toBody(form)).every((value) => value === null)
}

/** انتكاسة ما بعد الولادة وتاريخ استئناف العلاج لا يُقبلان مع الحمل المستمر. لا تُمسح بصمت: يُطلب مسحها */
export function postpartumWhileOngoing(form: PregnancyForm): boolean {
  return form.outcome === ONGOING && (form.relapse_12m_postpartum !== '' || form.treatment_resume_date !== '')
}

export function clearPostpartum(form: PregnancyForm): PregnancyForm {
  return { ...form, relapse_12m_postpartum: '', treatment_resume_date: '' }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * القواعد الموجودة في الخادم فقط، ولا علاقة زمنية جديدة: التاريخ ماضٍ، والاستئناف لا يسبق بدء الحمل ولا الإيقاف،
 * وسجل غير فارغ، وحمل مستمر واحد. لا حقل إلزامي.
 */
export function validateForm(form: PregnancyForm, today: string, otherOngoing: boolean): FormErrors {
  const errors: FormErrors = {}
  for (const field of DATE_FIELDS) {
    const value = form[field]
    if (value === '') continue
    if (!DATE.test(value) || value <= '1950-01-01') errors[field] = 'تاريخ غير صالح.'
    else if (value > today) errors[field] = 'التاريخ في المستقبل.'
  }
  const resume = form.treatment_resume_date
  if (resume && !errors.treatment_resume_date) {
    if (form.pregnancy_start_date && !errors.pregnancy_start_date && resume < form.pregnancy_start_date) errors.treatment_resume_date = 'تاريخ استئناف العلاج يسبق بدء الحمل.'
    else if (form.treatment_stop_date && !errors.treatment_stop_date && resume < form.treatment_stop_date) errors.treatment_resume_date = 'تاريخ استئناف العلاج يسبق تاريخ إيقافه.'
  }
  if (form.outcome === ONGOING) {
    if (form.relapse_12m_postpartum) errors.relapse_12m_postpartum = 'لا تُسجَّل انتكاسة ما بعد الولادة مع حمل مستمر.'
    if (form.treatment_resume_date) errors.treatment_resume_date = 'لا يُسجَّل استئناف العلاج بعد الولادة مع حمل مستمر.'
    if (otherOngoing) errors.outcome = 'للمريضة حمل مستمر مسجّل. حدّد نتيجته أولاً.'
  }
  if (isEmptyForm(form)) errors.form = 'سجل الحمل فارغ. أدخل معلومة واحدة على الأقل.'
  return errors
}

/** حمل مستمر آخر للمريضة غير السجل الذي يُعدَّل */
export function otherOngoing(list: readonly SavedPregnancy[], editingId: number | null): SavedPregnancy | null {
  return list.find((row) => row.outcome === ONGOING && row.id !== editingId) ?? null
}

/**
 * بعد الحفظ: سُجّل انتهاء حمل (من مستمر أو غير محدد، أو سجل جديد منتهٍ) والحالة الإنجابية ما زالت «حمل حالي»،
 * ولا حمل مستمر آخر. تُطلب مراجعة الحالة، ولا تُغيَّر تلقائياً.
 */
export function needsStatusReview({ before, after, status, ongoingLeft }: { before: string | null; after: string | null; status: string | null; ongoingLeft: boolean }): boolean {
  const ended = after !== null && after !== ONGOING
  return ended && (before === null || before === ONGOING) && status === PREGNANT && !ongoingLeft
}

/* ───────────── العلاج وقت الحمل ───────────── */

export type TreatmentOption = { id: number; name: string; note: string | null }

/**
 * علاجات المريضة للاختيار، والعلاج المرتبط بالسجل دائماً حتى لو حُذف أو تعذّر تحميل القائمة:
 * الارتباط التاريخي لا يضيع بصمت.
 */
export function treatmentOptions(
  treatments: readonly { id: number; medication_name: string; start_date?: string | null }[] | undefined,
  linked: { id: number | null; name: string | null; deleted: boolean } | null,
): TreatmentOption[] {
  const options: TreatmentOption[] = (treatments ?? []).map((row) => ({ id: row.id, name: row.medication_name, note: row.start_date ? `بدأ ${row.start_date}` : null }))
  if (linked?.id != null && !options.some((option) => option.id === linked.id)) {
    options.unshift({ id: linked.id, name: linked.name ?? 'علاج سابق', note: linked.deleted ? 'محذوف من سجل العلاجات، والارتباط محفوظ' : 'المرتبط بهذا السجل' })
  }
  return options
}

/* ───────────── الدمج بعد 409 ───────────── */

/** كل حقل وحدة، والأثلاث الثلاثة وحدة واحدة (اختيار مترابط). للدمج الثلاثي في visitMerge */
export function pregnancyUnits(form: PregnancyForm): Record<string, unknown> {
  return { ...form, exposure: [...form.exposure] }
}

export function formFromUnits(units: Record<string, unknown>): PregnancyForm {
  const exposure = units.exposure as Exposure
  return { ...(units as PregnancyForm), exposure: [exposure[0], exposure[1], exposure[2]] }
}

export function sameForm(a: PregnancyForm, b: PregnancyForm): boolean {
  return JSON.stringify(toBody(a)) === JSON.stringify(toBody(b))
}

/* ───────────── الحالة الإنجابية ───────────── */

/**
 * بعد 409 على الحالة: إن كانت آخر نسخة هي اختيار المستخدم نفسه فلا شيء يُحفظ، وإلا يُعرض ما حفظه غيره ويختار المستخدم من جديد.
 * لا يُكتب فوقها تلقائياً.
 */
export function statusAfterConflict(mine: string | null, latest: string | null): 'already-saved' | 'choose' {
  return mine === latest ? 'already-saved' : 'choose'
}
