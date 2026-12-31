import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, GitMerge, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { inputClass } from '../../components/form/formUtils'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { toApiError, type ApiError } from '../../lib/apiError'
import { clinicToday, formatPartialDate } from '../../lib/format'
import type { Work } from '../../lib/useWorkGuard'
import { lookupOptions, useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import { refreshPatient } from '../patients/workspace/api'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { fetchTreatments, treatmentKeys } from '../treatments/api'
import { applyMerge, planMerge, type Choice, type MergePlan } from '../visits/visitMerge'
import { createRelapse, fetchRelapse, isRelapseChanged, relapseKeys, updateRelapse, type RelapseAttempt, type SavedRelapse } from './api'
import {
  ASSESSMENT_UNIT,
  doseApplies,
  doseText,
  EDSS_VALUES,
  emptyForm,
  exclusiveClashes,
  formFromRecord,
  formFromUnits,
  hasCode,
  NONE,
  relapseUnits,
  removedWithDetails,
  sameForm,
  savedAsSent,
  showDetails,
  toBody,
  toggleChoice,
  treatmentOptions,
  unitParts,
  updateRow,
  validateForm,
  type ChoiceRow,
  type FieldKey,
  type Flag,
  type FormErrors,
  type ListName,
  type RelapseBody,
  type RelapseForm as FormValues,
} from './relapseValues'

type Banner =
  | { kind: 'error'; message: string; final?: boolean }
  | { kind: 'uncertain'; checking: boolean }
  | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: SavedRelapse; latestForm: FormValues; plan: MergePlan; grouped: ListName[]; mine: Record<string, unknown>; theirs: Record<string, unknown> }
type UpdateBody = Readonly<RelapseBody & { revision: string }>

const FIELD_NAMES: Record<string, string> = {
  onset_date: 'تاريخ بدء الانتكاسة',
  assessment_date: 'تاريخ التقييم',
  new_symptoms: 'الأعراض الجديدة',
  objective_signs: 'العلامات الموضوعية',
  lasted_24h: 'استمرت الأعراض 24 ساعة أو أكثر',
  pseudo_relapse: 'انتكاسة كاذبة (Pseudo-relapse)',
  severity: 'شدة الانتكاسة',
  affected_daily_activities: 'أثّرت في الأنشطة اليومية',
  hospitalized: 'استدعت دخول المستشفى',
  treatment_id: 'العلاج المعدّل للمرض وقت الانتكاسة',
  treatment_response: 'الاستجابة للعلاج',
  sequelae_3m: 'عقابيل بعد 3 أشهر',
  improvement_date: 'تاريخ بدء التحسن',
  recovery_date: 'تاريخ التعافي',
  edss_before: 'EDSS قبل الانتكاسة',
  edss_during: 'EDSS أثناء الانتكاسة',
  mri_done: 'أُجري رنين مغناطيسي',
  notes: 'ملاحظات',
  systems: 'الأجهزة العصبية المصابة',
  triggers: 'العوامل المحرّضة',
  therapies: 'علاج الانتكاسة',
  [ASSESSMENT_UNIT]: 'تقييم EDSS أثناء الانتكاسة (التاريخ والقيمة)',
}

const CATEGORY: Record<ListName, string> = { systems: 'neuro_system', triggers: 'relapse_trigger', therapies: 'relapse_therapy' }
const LIST_KEY: Record<ListName, string> = { systems: 'neuro_system', triggers: 'trigger_factor', therapies: 'therapy' }
const SCALAR_FIELDS = new Set(Object.keys(FIELD_NAMES))

const YES_NO: { code: Flag; text: string }[] = [
  { code: 'yes', text: 'نعم' },
  { code: 'no', text: 'لا' },
  { code: '', text: 'غير مسجّل' },
]

/**
 * تسجيل انتكاسة أو تعديلها أو استكمال تقييمها. الإضافة محاولة مجمّدة بـ Idempotency-Key: إعادتها بعد انقطاع لا تكرر السجل.
 * التعديل كامل ببصمة النسخة التي فُتح عليها (بقوائمها وتقييمها): 409 يجلب آخر نسخة ويُدمج دمجاً ثلاثياً.
 * لا جرعة افتراضية ولا توصية علاجية ولا استنتاج: ما لم يُسجَّل يبقى «غير مسجّل».
 */
export function RelapseForm({
  patientId,
  record,
  focusAssessment = false,
  onSaved,
  onCancel,
  onWorkChange,
  onReadDenied,
  gone = false,
}: {
  patientId: number
  record: SavedRelapse | null
  focusAssessment?: boolean
  /** السجل لم يعد في آخر قائمة مقروءة (حُذف مؤرشفاً من مكان آخر): لا يُعرض نشطاً قابلاً للحفظ */
  gone?: boolean
  onSaved: (saved: SavedRelapse) => void
  onCancel: () => void
  onWorkChange: (work: Work) => void
  onReadDenied: () => void
}) {
  const queryClient = useQueryClient()
  const lookups = useLookups()
  const label = useLookupLabel()
  const titleId = useId()
  const today = clinicToday()
  const [base, setBase] = useState(() => ({ record, form: record ? formFromRecord(record) : emptyForm() }))
  const [form, setForm] = useState<FormValues>(base.form)
  const [errors, setErrors] = useState<FormErrors>({})
  const [banner, setBanner] = useState<Banner | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [removals, setRemovals] = useState<{ items: { list: ListName; code: string }[]; dateMove: boolean } | null>(null)
  const sending = useRef(false)
  const attempt = useRef<RelapseAttempt | null>(null)
  const sent = useRef<UpdateBody | null>(null)
  // كل قراءة غير متزامنة تحمل رقم جولتها: رد متأخر من جولة سابقة (بعد إلغاء أو اعتماد نسخة) لا يغيّر شيئاً
  const round = useRef(0)
  const formRef = useRef<HTMLFormElement>(null)
  // قائمة العلاجات رُفضت قراءتها (403): لا يُعرض منها شيء مخزَّن، وتُمسح من الكاش، ولا تُطلب ثانية في هذا النموذج
  const [treatmentsDenied, setTreatmentsDenied] = useState(false)
  const treatments = useQuery({ queryKey: treatmentKeys.list(patientId), queryFn: () => fetchTreatments(patientId), retry: false, enabled: !treatmentsDenied })
  if (!treatmentsDenied && treatments.error !== null && toApiError(treatments.error).status === 403) setTreatmentsDenied(true)
  useEffect(() => {
    if (treatmentsDenied) queryClient.removeQueries({ queryKey: treatmentKeys.list(patientId) })
  }, [treatmentsDenied, queryClient, patientId])

  useEffect(() => {
    if (focusAssessment) formRef.current?.querySelector<HTMLElement>('#relapse_assessment_date')?.focus()
  }, [focusAssessment])
  useEffect(() => () => void (round.current += 1), [])

  const createMutation = useMutation({ retry: false, mutationFn: createRelapse })
  const updateMutation = useMutation({ retry: false, mutationFn: (body: UpdateBody) => updateRelapse(patientId, record?.id ?? 0, body) })
  const pending = createMutation.isPending || updateMutation.isPending
  const uncertain = banner?.kind === 'uncertain'
  const mismatch = base.record?.assessment_mismatch ?? false
  const finalError = (banner?.kind === 'error' && banner.final === true) || gone || mismatch
  const fetchingLatest = banner?.kind === 'fetching-latest'
  const busy = pending || (uncertain && banner.checking) || (fetchingLatest && !banner.failed)
  const dirty = !sameForm(form, base.form) || conflict !== null
  const work: Work = busy ? 'pending' : uncertain ? 'uncertain' : dirty ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  // الارتباط التاريخي من النسخة المعتمدة (base.record)، وحالة حذفه من الخادم وحده (treatment_deleted)
  const linked = base.record
    ? {
        id: base.record.treatment_id,
        name: base.record.treatment_name,
        deleted: base.record.treatment_deleted,
        start: base.record.treatment_start_date,
        stop: base.record.treatment_stop_date,
      }
    : null
  const listed = treatmentsDenied ? undefined : treatments.data
  const options = treatmentOptions(listed, linked)
  // ارتباط يُرسل: فارغ، أو المحفوظ في النسخة المعتمدة، أو علاج من قائمة مقروءة الآن
  const linkable = (id: string) => id === '' || id === String(linked?.id ?? '') || (listed ?? []).some((row) => String(row.id) === id)
  /** يُفحص عند كل إرسال فعلي، لا عند الضغط على «حفظ» وحده: قد تصل 403 للعلاجات أو يتغير ما في القائمة أثناء نافذة التأكيد */
  const treatmentProblem = (id: string) =>
    linkable(id)
      ? null
      : treatmentsDenied
        ? 'لا تملك صلاحية الاطلاع على علاجات المريض، فلا يمكن ربط علاج جديد. أبقِ العلاج المحفوظ أو أفرغ الحقل.'
        : 'هذا العلاج غير متاح للربط. اختر من القائمة أو أفرغ الحقل.'
  const locked = busy || uncertain || conflict !== null || finalError || fetchingLatest
  const savedFacts = { therapies: base.form.therapies, triggers: base.form.triggers, otherFindings: base.record?.assessment_has_other_findings ?? false }
  // تغيير تاريخ التقييم ينقل التقييم العصبي المرتبط كله (بنتائجه الأخرى) إلى التاريخ الجديد: تأكيد صريح، لا تغيير صامت
  const movesAssessmentDate =
    (base.record?.assessment_has_other_findings ?? false) && base.form.assessment_date !== '' && form.assessment_date !== '' && form.assessment_date !== base.form.assessment_date

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setForm((current) => ({ ...current, [key]: value }))
  const setList = (list: ListName, rows: ChoiceRow[]) => setForm((current) => ({ ...current, [list]: rows }))

  function succeed(saved: SavedRelapse, replayed = false) {
    attempt.current = null
    sent.current = null
    void refreshPatient(queryClient, patientId)
    setBanner(null)
    toast.success(record ? 'حُفظت تعديلات سجل الانتكاسة.' : replayed ? 'سجل الانتكاسة كان قد حُفظ، ولم يتكرر.' : 'سُجّلت الانتكاسة.')
    onSaved(saved)
  }

  /**
   * رفض الكتابة 403: قد تكون القراءة رُفضت أيضاً، فلا يبقى معروضاً ما لا يحق له. القراءة عبر استعلام القائمة نفسه
   * (لا كتابة مباشرة في الكاش): رفضها يمر بمسار الرفض في التبويب، ورد متأخر بعد رفض القراءة يصل إلى استعلام أُزيل
   * فلا يعيد البيانات المرفوضة إلى الذاكرة.
   */
  function recheckRead() {
    void queryClient.refetchQueries({ queryKey: relapseKeys.list(patientId), exact: true, type: 'active' })
  }

  /** مفتاح خطأ الخادم إلى حقل النموذج: «therapies.0.dose_mg_per_day» إلى سطر العلاج نفسه بالجسم المرسل */
  function fieldOf(key: string, body: RelapseBody): FieldKey | null {
    const [head, index] = key.split('.')
    if (head === 'systems' || head === 'triggers' || head === 'therapies') {
      if (index === undefined) return head
      const sentRow = body[head][Number(index)] as Record<string, unknown> | undefined
      const code = sentRow?.[LIST_KEY[head]]
      return typeof code === 'string' ? `${head}.${code}` : head
    }
    return SCALAR_FIELDS.has(head) && head !== ASSESSMENT_UNIT ? (head as FieldKey) : null
  }

  function failed(error: ApiError, mine: FormValues, body: RelapseBody) {
    if (isUncertain(error)) {
      setBanner({ kind: 'uncertain', checking: false })
      return
    }
    attempt.current = null
    sent.current = null
    if (isRelapseChanged(error)) {
      void loadLatest(mine)
      return
    }
    if (error.status === 404) {
      setBanner({ kind: 'error', final: true, message: 'حُذف سجل الانتكاسة هذا من مكان آخر، فلم تُحفظ تعديلاتك. ما أدخلته ظاهر للمراجعة فقط.' })
      return
    }
    if (error.status === 403) {
      setBanner({ kind: 'error', message: 'لا تملك صلاحية تسجيل الانتكاسات أو تعديلها، فلم يُحفظ شيء.' })
      recheckRead()
      return
    }
    if (error.kind === 'conflict' && error.reason === 'relapse_assessment_mismatch') {
      setBanner({ kind: 'error', final: true, message: 'التقييم العصبي المرتبط بهذا السجل غير متسق (أكثر من تقييم أو تقييم يخص مصدراً آخر)، فلم يُحفظ شيء. راجع مسؤول النظام.' })
      return
    }
    if (error.kind === 'validation') {
      const next: FormErrors = {}
      const general: string[] = []
      for (const [key, messages] of Object.entries(error.fieldErrors)) {
        const field = fieldOf(key, body)
        if (field) next[field] ??= messages[0]
        else general.push(messages[0] ?? '')
      }
      setErrors(next)
      setBanner({ kind: 'error', message: ['لم يُحفظ سجل الانتكاسة. راجع الحقول المعلّمة.', ...general].join(' ') })
      return
    }
    if (error.kind === 'unauthenticated') {
      setBanner({ kind: 'error', message: 'انتهت الجلسة، فلم يُحفظ سجل الانتكاسة. سجّل الدخول ثم أعد المحاولة.' })
      return
    }
    setBanner({ kind: 'error', message: `لم يُحفظ سجل الانتكاسة. ${error.message}` })
  }

  function create(current: RelapseAttempt) {
    if (sending.current) return
    sending.current = true
    createMutation.mutate(current, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: ({ record: saved, replayed }) => succeed(saved, replayed),
      onError: (error) => failed(toApiError(error), form, current.body),
    })
  }

  function update(body: UpdateBody, mine: FormValues) {
    if (sending.current) return
    sending.current = true
    sent.current = body
    updateMutation.mutate(body, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: (saved) => succeed(saved),
      onError: (error) => failed(toApiError(error), mine, body),
    })
  }

  function send() {
    setRemovals(null)
    if (sending.current || locked) return
    const problem = treatmentProblem(form.treatment_id)
    if (problem) {
      setErrors({ treatment_id: problem })
      setBanner({ kind: 'error', message: 'راجع الحقول المعلّمة. لم يُرسل شيء.' })
      return
    }
    setBanner(null)
    if (!base.record) {
      attempt.current = Object.freeze({ key: newAttemptKey(), patientId, body: Object.freeze(toBody(form)) })
      create(attempt.current)
      return
    }
    update(Object.freeze({ ...toBody(form), revision: base.record.revision }), form)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || locked) return
    const found = validateForm(form, today, savedFacts)
    const problem = treatmentProblem(form.treatment_id)
    if (problem) found.treatment_id = problem
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setBanner({ kind: 'error', message: found.form ?? 'راجع الحقول المعلّمة.' })
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    // إزالة خيار محفوظ بتفاصيله أو جرعته أو مدته، أو نقل تاريخ تقييم له نتائج أخرى: تأكيد صريح قبل الحفظ
    const removed = removedWithDetails(base.form, form)
    if (removed.length > 0 || movesAssessmentDate) {
      setRemovals({ items: removed, dateMove: movesAssessmentDate })
      return
    }
    send()
  }

  /** الإضافة: المحاولة نفسها (المفتاح والجسم). التعديل: قراءة فقط ومقارنة المحفوظ بما أُرسل */
  async function verify() {
    if (attempt.current) {
      setBanner({ kind: 'uncertain', checking: true })
      create(attempt.current)
      return
    }
    const body = sent.current
    if (!body || !base.record) return
    const mine = round.current
    setBanner({ kind: 'uncertain', checking: true })
    try {
      const fresh = await fetchRelapse(patientId, base.record.id)
      if (mine !== round.current) return
      if (fresh.revision === base.record.revision) {
        sent.current = null
        setBanner({ kind: 'error', message: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      if (savedAsSent(fresh, body)) {
        succeed(fresh)
        return
      }
      sent.current = null
      review(fresh, form)
    } catch (error) {
      if (mine !== round.current) return
      const apiError = toApiError(error)
      if (apiError.status === 404) failed(apiError, form, body)
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'uncertain', checking: false })
    }
  }

  function review(latest: SavedRelapse, mine: FormValues) {
    const latestForm = formFromRecord(latest)
    // «لا يوجد» مقابل خيار أضافه الطرف الآخر: القائمة كلها وحدة واحدة، فلا تُدمج قائمة متناقضة
    const grouped = exclusiveClashes(base.form, mine, latestForm)
    const units = { mine: relapseUnits(mine, grouped), theirs: relapseUnits(latestForm, grouped) }
    setConflict({ latest, latestForm, grouped, plan: planMerge(relapseUnits(base.form, grouped), units.mine, units.theirs), ...units })
    setChoices({})
    setBanner(null)
  }

  async function loadLatest(mine: FormValues) {
    if (!base.record) return
    const current = (round.current += 1)
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      const latest = await fetchRelapse(patientId, base.record.id)
      if (current === round.current) review(latest, mine)
    } catch (error) {
      if (current !== round.current) return
      const apiError = toApiError(error)
      if (apiError.status === 404) failed(apiError, mine, toBody(mine))
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  /** آخر نسخة أساساً، وتعديلاتي المستقلة عليها، والمتعارض كما اخترت. لا حفظ تلقائي: المراجعة ثم الحفظ */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.mine, conflict.theirs, conflict.plan, choices)
    if (!merged) return
    round.current += 1
    setBase({ record: conflict.latest, form: conflict.latestForm })
    setForm(formFromUnits(merged))
    setConflict(null)
    setErrors({})
    toast.info('دُمجت تعديلاتك مع آخر نسخة. راجعها ثم احفظ.')
  }

  function takeLatest() {
    if (!conflict) return
    round.current += 1
    setBase({ record: conflict.latest, form: conflict.latestForm })
    setForm(conflict.latestForm)
    setConflict(null)
    setErrors({})
    toast.info('عُرضت آخر نسخة محفوظة. لم يُحفظ شيء.')
  }

  function cancel() {
    round.current += 1
    onCancel()
  }

  const yesNo = (value: string) => (value === 'yes' ? 'نعم' : value === 'no' ? 'لا' : 'غير مسجّل')
  const rowText = (list: ListName, item: Partial<ChoiceRow> & { code: string }) => {
    const parts = [label(CATEGORY[list], item.code) ?? item.code]
    if (item.dose) parts.push(doseText(item.code, item.dose))
    if (item.duration) parts.push(`${item.duration} يوم`)
    if (item.details) parts.push(item.details)
    return parts.join(' · ')
  }
  const unitName = (key: string) => {
    const { list, code } = unitParts(key)
    if (list && code) return `${FIELD_NAMES[list]}: ${label(CATEGORY[list], code) ?? code}`
    return FIELD_NAMES[list ?? key] ?? key
  }
  const describe = (key: string, units: Record<string, unknown>): string => {
    const value = units[key]
    const { list, code } = unitParts(key)
    if (list) {
      if (code) {
        if (value === undefined || value === null) return 'غير مختار'
        const item = value as Partial<ChoiceRow>
        return ['مختار', doseText(code, item.dose), item.duration ? `${item.duration} يوم` : '', item.details ?? ''].filter(Boolean).join(' · ')
      }
      const rows = (value as ChoiceRow[] | undefined) ?? []
      return rows.length === 0 ? 'غير مسجّل' : rows.map((item) => rowText(list, item)).join('، ')
    }
    if (key === ASSESSMENT_UNIT) {
      const item = value as { assessment_date: string; edss_during: string }
      return `${item.assessment_date ? (formatPartialDate(item.assessment_date) ?? item.assessment_date) : 'بلا تاريخ تقييم'} · EDSS ${item.edss_during || 'غير مسجّل'}`
    }
    const text = typeof value === 'string' ? value : ''
    switch (key) {
      case 'treatment_id':
        if (text === '') return 'غير مسجّل'
        if (conflict && String(conflict.latest.treatment_id) === text && conflict.latest.treatment_name) return conflict.latest.treatment_name
        return options.find((option) => String(option.id) === text)?.name ?? 'علاج غير متاح للربط'
      case 'affected_daily_activities':
      case 'hospitalized':
      case 'mri_done':
        return yesNo(text)
      case 'lasted_24h':
      case 'sequelae_3m':
        return text ? (label('yes_no_unknown', text) ?? text) : 'غير مسجّل'
      case 'pseudo_relapse':
        return text ? (label('yes_no_unclear', text) ?? text) : 'غير مسجّل'
      case 'severity':
        return text ? (label('severity', text) ?? text) : 'غير مسجّلة'
      case 'treatment_response':
        return text ? (label('relapse_response', text) ?? text) : 'غير مسجّلة'
      case 'onset_date':
      case 'improvement_date':
      case 'recovery_date':
        return text ? (formatPartialDate(text) ?? text) : 'غير مسجّل'
      default:
        return text || 'فارغ'
    }
  }
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choices[key] === undefined).length : 0
  const fieldError = (key: FieldKey) => errors[key]

  const radios = (key: keyof FormValues, category: string, empty = 'غير مسجّل') => (
    <RadioChips
      name={key}
      label={FIELD_NAMES[key]}
      error={fieldError(key as FieldKey)}
      value={form[key] as string}
      options={[...lookupOptions(lookups.data, category).map((option) => ({ code: option.code, text: option.label_ar })), { code: '', text: empty }]}
      onChange={(code) => set(key, code as never)}
    />
  )
  const flags = (key: 'affected_daily_activities' | 'hospitalized' | 'mri_done') => (
    <RadioChips name={key} label={FIELD_NAMES[key]} error={fieldError(key)} value={form[key]} options={YES_NO} onChange={(code) => set(key, code as Flag)} />
  )

  return (
    <form ref={formRef} noValidate aria-labelledby={titleId} onSubmit={submit} className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-myelin-500/30 sm:p-6">
      <div>
        <h3 id={titleId} className="font-display text-lg font-semibold">
          {record ? (focusAssessment ? 'استكمال تقييم الانتكاسة' : 'تعديل سجل الانتكاسة') : 'تسجيل انتكاسة جديدة'}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-navy-800/65">تاريخ البدء وحده مطلوب. الحقل الفارغ «غير مسجّل»، لا «لا»، ويمكن استكمال الباقي لاحقاً.</p>
      </div>

      {mismatch && !gone && !(banner?.kind === 'error' && banner.final) && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          التقييم العصبي المرتبط بهذا السجل غير متسق (أكثر من تقييم أو تقييم يخص مصدراً آخر)، فلا يُعرض ولا يُحفظ على السجل شيء. راجع مسؤول النظام.
        </p>
      )}
      {gone && !(banner?.kind === 'error' && banner.final) && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          حُذف سجل الانتكاسة هذا (مؤرشفاً) من مكان آخر، فلا يُحفظ عليه شيء. ما أدخلته ظاهر للمراجعة فقط.
        </p>
      )}
      {banner?.kind === 'error' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {banner.message}
        </p>
      )}
      {uncertain && (
        <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <p className="font-semibold">{record ? 'لم يتأكد حفظ التعديلات.' : 'لم يتأكد حفظ سجل الانتكاسة.'}</p>
          <p>
            {record
              ? 'انقطع الاتصال أو تعذّرت قراءة رد الخادم. «التحقق من النتيجة» يقرأ السجل المحفوظ دون إعادة إرسال.'
              : 'انقطع الاتصال أو تعذّرت قراءة رد الخادم، وقد يكون السجل حُفظ. «التحقق وإكمال الحفظ» يرسل المحاولة نفسها: إن كانت حُفظت يعيدها الخادم ولا يكررها.'}
          </p>
          <button type="button" className={smallAction} disabled={banner.checking} onClick={() => void verify()}>
            {banner.checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
            {record ? 'التحقق من النتيجة' : 'التحقق وإكمال الحفظ'}
          </button>
        </div>
      )}
      {banner?.kind === 'fetching-latest' && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          {banner.failed ? (
            <>
              <span>عُدّل السجل من مكان آخر، وتعذّر جلب آخر نسخة. تعديلاتك باقية في النموذج، ولا تُحفظ على النسخة القديمة. أعد المحاولة، أو ألغِ.</span>
              <button type="button" className={smallAction} onClick={() => void loadLatest(form)}>
                <RotateCcw className="size-4" aria-hidden="true" />
                إعادة المحاولة
              </button>
            </>
          ) : (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              جارٍ جلب آخر نسخة محفوظة…
            </>
          )}
        </div>
      )}

      {conflict && (
        <section role="alert" aria-label="تعارض مع تعديل آخر" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <p className="flex items-start gap-2 font-semibold">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            عدّل مستخدم آخر هذا السجل بعد أن فتحته، فلم يُحفظ شيء فوق ما حفظه.
          </p>
          {conflict.plan.fromTheirs.length > 0 && (
            <div>
              <p className="font-medium">من تعديله (يبقى):</p>
              <ul className="list-inside list-disc">
                {conflict.plan.fromTheirs.map((key) => (
                  <li key={key}>
                    {unitName(key)}: {describe(key, conflict.theirs)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.fromMine.length > 0 && (
            <div>
              <p className="font-medium">من تعديلك (يبقى):</p>
              <ul className="list-inside list-disc">
                {conflict.plan.fromMine.map((key) => (
                  <li key={key}>
                    {unitName(key)}: {describe(key, conflict.mine)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.conflicts.map((key) => (
            <fieldset key={key} className="rounded-xl bg-white p-3 text-navy-800 ring-1 ring-navy-800/10">
              <legend className="px-1 font-semibold">
                {unitName(key)}: {unitParts(key).list && !unitParts(key).code ? 'قائمتان لا تُجمعان («لا يوجد» مقابل خيار آخر)' : 'عدّلتماه بقيمتين مختلفتين'}
              </legend>
              {(['mine', 'theirs'] as const).map((side) => (
                <label key={side} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name={`conflict-${key}`}
                    className="size-4 accent-myelin-600"
                    checked={choices[key] === side}
                    onChange={() => setChoices((current) => ({ ...current, [key]: side }))}
                  />
                  {side === 'mine' ? 'قيمتي' : 'قيمة المستخدم الآخر'}: {describe(key, side === 'mine' ? conflict.mine : conflict.theirs)}
                </label>
              ))}
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={smallAction} disabled={unresolved > 0} onClick={keepMine}>
              <GitMerge className="size-4" aria-hidden="true" />
              دمج تعديلاتي مع آخر نسخة
            </button>
            <button type="button" className={smallAction} onClick={takeLatest}>
              اعتماد آخر نسخة وترك تعديلاتي
            </button>
          </div>
        </section>
      )}

      <fieldset disabled={locked} className="space-y-6">
        <Section title="معلومات الانتكاسة">
          <Field id="relapse_onset_date" label={`${FIELD_NAMES.onset_date} (مطلوب)`} error={fieldError('onset_date')}>
            <input
              id="relapse_onset_date"
              type="date"
              required
              max={today}
              className={`${inputClass} tabular-nums`}
              value={form.onset_date}
              aria-invalid={Boolean(fieldError('onset_date'))}
              onChange={(event) => set('onset_date', event.target.value)}
            />
          </Field>
          <Field id="relapse_assessment_date" label={FIELD_NAMES.assessment_date} error={fieldError('assessment_date')} hint="لا يُملأ تلقائياً. يبقى فارغاً حتى يُقيَّم المريض.">
            <input
              id="relapse_assessment_date"
              type="date"
              max={today}
              className={`${inputClass} tabular-nums`}
              value={form.assessment_date}
              aria-invalid={Boolean(fieldError('assessment_date'))}
              onChange={(event) => set('assessment_date', event.target.value)}
            />
          </Field>
        </Section>

        <Section title="الأعراض والعلامات">
          <Field id="relapse_new_symptoms" label={FIELD_NAMES.new_symptoms} error={fieldError('new_symptoms')} wide>
            <textarea
              id="relapse_new_symptoms"
              rows={2}
              maxLength={5000}
              className={`${inputClass} min-h-20 py-2.5 leading-relaxed`}
              value={form.new_symptoms}
              onChange={(event) => set('new_symptoms', event.target.value)}
            />
          </Field>
          <Field id="relapse_objective_signs" label={FIELD_NAMES.objective_signs} error={fieldError('objective_signs')} wide>
            <textarea
              id="relapse_objective_signs"
              rows={2}
              maxLength={5000}
              className={`${inputClass} min-h-20 py-2.5 leading-relaxed`}
              value={form.objective_signs}
              onChange={(event) => set('objective_signs', event.target.value)}
            />
          </Field>
          <ChoiceList list="systems" rows={form.systems} options={lookupOptions(lookups.data, 'neuro_system')} errors={errors} hint="يمكن اختيار أكثر من جهاز. بلا اختيار = غير مسجّل." onChange={(rows) => setList('systems', rows)} />
          {radios('lasted_24h', 'yes_no_unknown')}
        </Section>

        <Section title="توصيف الانتكاسة">
          {radios('pseudo_relapse', 'yes_no_unclear')}
          {radios('severity', 'severity', 'غير مسجّلة')}
          {flags('affected_daily_activities')}
          {flags('hospitalized')}
        </Section>

        <Section title="العوامل المحرّضة">
          <ChoiceList
            list="triggers"
            rows={form.triggers}
            options={lookupOptions(lookups.data, 'relapse_trigger')}
            errors={errors}
            hint="يمكن اختيار أكثر من عامل. «لا يوجد» لا يُجمع مع غيره. بلا اختيار = غير مسجّل."
            onChange={(rows) => setList('triggers', rows)}
          />
        </Section>

        <Section title="العلاج المعدّل للمرض (DMT)">
          <Field id="relapse_treatment_id" label={FIELD_NAMES.treatment_id} error={fieldError('treatment_id')} wide>
            <select
              id="relapse_treatment_id"
              className={inputClass}
              value={form.treatment_id}
              aria-invalid={Boolean(fieldError('treatment_id'))}
              onChange={(event) => set('treatment_id', event.target.value)}
            >
              <option value="">غير مسجّل</option>
              {form.treatment_id !== '' && !options.some((option) => String(option.id) === form.treatment_id) && <option value={form.treatment_id}>علاج غير متاح للربط</option>}
              {options.map((option) => (
                <option key={option.id} value={String(option.id)}>
                  {option.note ? `${option.name} (${option.note})` : option.name}
                </option>
              ))}
            </select>
            {treatmentsDenied ? (
              <span className="mt-1 block text-xs text-navy-800/65">لا تملك صلاحية الاطلاع على علاجات المريض. الارتباط المحفوظ باقٍ، ولا يمكن ربط علاج جديد.</span>
            ) : treatments.isError ? (
              <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-navy-800/65">
                تعذّر تحميل علاجات المريض. الارتباط المحفوظ باقٍ.
                <button type="button" className="font-medium text-myelin-700 underline" onClick={() => void treatments.refetch()}>
                  إعادة المحاولة
                </button>
              </span>
            ) : (
              <span className="mt-1 block text-xs text-navy-800/60">يمكن اختيار علاج سابق. لا يُفترض أن العلاج الحالي هو علاج وقت الانتكاسة.</span>
            )}
          </Field>
        </Section>

        <Section title="علاج الانتكاسة">
          <ChoiceList
            list="therapies"
            rows={form.therapies}
            options={lookupOptions(lookups.data, 'relapse_therapy')}
            errors={errors}
            hint="يمكن اختيار أكثر من علاج. الجرعة والمدة اختياريتان لكل علاج على حدة، ولا قيمة افتراضية. بلا اختيار = غير مسجّل."
            onChange={(rows) => setList('therapies', rows)}
          />
        </Section>

        <Section title="الاستجابة والمتابعة">
          {radios('treatment_response', 'relapse_response', 'غير مسجّلة')}
          {radios('sequelae_3m', 'yes_no_unknown')}
          <Field id="relapse_improvement_date" label={FIELD_NAMES.improvement_date} error={fieldError('improvement_date')}>
            <input
              id="relapse_improvement_date"
              type="date"
              max={today}
              className={`${inputClass} tabular-nums`}
              value={form.improvement_date}
              aria-invalid={Boolean(fieldError('improvement_date'))}
              onChange={(event) => set('improvement_date', event.target.value)}
            />
          </Field>
          <Field id="relapse_recovery_date" label={FIELD_NAMES.recovery_date} error={fieldError('recovery_date')}>
            <input
              id="relapse_recovery_date"
              type="date"
              max={today}
              className={`${inputClass} tabular-nums`}
              value={form.recovery_date}
              aria-invalid={Boolean(fieldError('recovery_date'))}
              onChange={(event) => set('recovery_date', event.target.value)}
            />
          </Field>
        </Section>

        <Section title="EDSS">
          <Field id="relapse_edss_before" label={FIELD_NAMES.edss_before} error={fieldError('edss_before')} hint="قيمة مسجّلة مع الانتكاسة، لا تقييم مستقل.">
            <EdssSelect id="relapse_edss_before" value={form.edss_before} invalid={Boolean(fieldError('edss_before'))} onChange={(value) => set('edss_before', value)} />
          </Field>
          <Field
            id="relapse_edss_during"
            label={FIELD_NAMES.edss_during}
            error={fieldError('edss_during')}
            hint="يُحفظ تقييماً عصبياً مرتبطاً بهذه الانتكاسة بتاريخ التقييم أعلاه، ويظهر في التقييمات ومنحنى EDSS."
          >
            <EdssSelect id="relapse_edss_during" value={form.edss_during} invalid={Boolean(fieldError('edss_during'))} onChange={(value) => set('edss_during', value)} />
          </Field>
          {base.record?.assessment_has_other_findings && (
            <p role="note" className="text-xs text-navy-800/65 sm:col-span-2">
              للتقييم العصبي المرتبط نتائج أخرى غير EDSS، تبقى كما هي. مسح EDSS لا يحذفها، وتغيير تاريخ التقييم ينقلها معه بعد تأكيد.
            </p>
          )}
          {base.record?.assessment_record_date && base.record.assessment_record_date !== base.record.assessment_date && (
            <p role="note" className="text-xs text-navy-800/65 sm:col-span-2">
              تاريخ التقييم العصبي المرتبط المحفوظ {formatPartialDate(base.record.assessment_record_date) ?? base.record.assessment_record_date}، ويبقى كما هو ما لم
              يُغيَّر تاريخ التقييم أعلاه.
            </p>
          )}
        </Section>

        <Section title="الرنين المغناطيسي والملاحظات">
          {flags('mri_done')}
          <Field id="relapse_notes" label={FIELD_NAMES.notes} error={fieldError('notes')} wide>
            <textarea
              id="relapse_notes"
              rows={3}
              maxLength={5000}
              className={`${inputClass} min-h-24 py-2.5 leading-relaxed`}
              value={form.notes}
              onChange={(event) => set('notes', event.target.value)}
            />
          </Field>
        </Section>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryAction} disabled={locked || (record !== null && !dirty)}>
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
          {record ? 'حفظ التعديلات' : 'حفظ الانتكاسة'}
        </button>
        <button type="button" className={quietAction} disabled={busy} onClick={cancel}>
          {finalError ? 'إغلاق' : 'إلغاء'}
        </button>
      </div>

      <ConfirmDialog
        open={removals !== null}
        // النافذة تبقى في الصفحة مغلقة: عنوانها حينها عنوان الإزالة، و«نقل التاريخ» حين تُفتح لنقل التاريخ وحده
        title={removals && removals.items.length === 0 ? 'نقل تاريخ التقييم العصبي المرتبط' : 'إزالة خيارات محفوظة بتفاصيلها'}
        confirmLabel={removals && removals.items.length === 0 ? 'حفظ مع نقل التاريخ' : 'حفظ مع الإزالة'}
        onConfirm={send}
        onCancel={() => setRemovals(null)}
      >
        {removals && removals.items.length > 0 && (
          <>
            <p>ستُزال هذه الخيارات أو تفاصيلها المحفوظة من السجل (تبقى القيم القديمة في سجل التدقيق):</p>
            <ul className="mt-2 list-inside list-disc">
              {removals.items.map(({ list, code }) => {
                const item = base.form[list].find((row) => row.code === code)
                return <li key={`${list}:${code}`}>{FIELD_NAMES[list]}: {item ? rowText(list, item) : code}</li>
              })}
            </ul>
          </>
        )}
        {removals?.dateMove && (
          <p className={removals.items.length > 0 ? 'mt-3' : ''}>
            للتقييم العصبي المرتبط نتائج أخرى غير EDSS. سيُنقل تاريخه كله من {formatPartialDate(base.form.assessment_date) ?? base.form.assessment_date} إلى{' '}
            {formatPartialDate(form.assessment_date) ?? form.assessment_date}.
          </p>
        )}
      </ConfirmDialog>
    </form>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-navy-800/[0.08] pt-4 first:border-t-0 first:pt-0">
      <h4 id={id} className="text-sm font-semibold text-navy-800">
        {title}
      </h4>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  )
}

function ChoiceList({
  list,
  rows,
  options,
  errors,
  hint,
  onChange,
}: {
  list: ListName
  rows: ChoiceRow[]
  options: { code: string; label_ar: string }[]
  errors: FormErrors
  hint: string
  onChange: (rows: ChoiceRow[]) => void
}) {
  const legend = FIELD_NAMES[list]
  // خيار محفوظ لم يعد في القائمة يبقى ظاهراً ومختاراً
  const known = [...options, ...rows.filter((item) => !options.some((option) => option.code === item.code)).map((item) => ({ code: item.code, label_ar: item.code }))]
  const nameOf = (code: string) => known.find((option) => option.code === code)?.label_ar ?? code
  return (
    <fieldset className="sm:col-span-2" aria-invalid={Boolean(errors[list])}>
      <legend className="mb-1.5 text-sm font-medium text-navy-800">{legend}</legend>
      <p className="mb-2 text-xs text-navy-800/60">{hint}</p>
      <div className="flex flex-wrap gap-2">
        {known.map((option) => (
          <Chip key={option.code} checked={hasCode(rows, option.code)} onChange={() => onChange(toggleChoice(list, rows, option.code))}>
            {option.label_ar}
          </Chip>
        ))}
      </div>
      {errors[list] && <FieldMessage>{errors[list]}</FieldMessage>}
      {rows.some((item) => showDetails(list, item)) && (
        <div className="mt-3 space-y-3">
          {rows
            .filter((item) => showDetails(list, item))
            .map((item) => {
              const key = `${list}.${item.code}` as const
              const name = nameOf(item.code)
              const doseShown = list === 'therapies' && doseApplies(item.code)
              // PLEX وIVIG: الجرعة التاريخية للقراءة فقط (لا حقل جرعة)، ومسحها صراحة يمر بتأكيد الإزالة عند الحفظ
              const historicalDose = list === 'therapies' && item.code !== NONE && !doseApplies(item.code) && item.dose !== ''
              return (
                <div key={item.code} role="group" aria-label={`تفاصيل ${name}`} className="grid gap-3 rounded-xl bg-navy-800/[0.03] p-3 sm:grid-cols-3">
                  <p className="text-sm font-medium text-navy-800 sm:col-span-3">{name}</p>
                  {doseShown && (
                    <label className="block text-xs text-navy-800/75">
                      الجرعة (ملغ/يوم)
                      <input
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        className={`${inputClass} mt-1 tabular-nums`}
                        value={item.dose}
                        aria-invalid={Boolean(errors[key])}
                        onChange={(event) => onChange(updateRow(rows, item.code, { dose: event.target.value }))}
                      />
                    </label>
                  )}
                  {historicalDose && (
                    <div className="text-xs text-navy-800/75 sm:col-span-3">
                      <p>
                        الجرعة: {doseText(item.code, item.dose)}. قيمة سابقة محفوظة كما هي. للقراءة فقط: وحدة ملغ/يوم لا تنطبق على هذه الوسيلة.
                      </p>
                      <button type="button" className="mt-1 font-medium text-myelin-700 underline" onClick={() => onChange(updateRow(rows, item.code, { dose: '' }))}>
                        مسح الجرعة التاريخية
                      </button>
                    </div>
                  )}
                  {item.code === NONE && (item.dose !== '' || item.duration !== '') && (
                    <p className="text-xs text-navy-800/75 sm:col-span-3">
                      قيمة سابقة محفوظة كما هي: {[item.dose ? `${item.dose} ملغ/يوم` : '', item.duration ? `${item.duration} يوم` : ''].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  {list === 'therapies' && item.code !== NONE && (
                    <label className="block text-xs text-navy-800/75">
                      المدة (أيام)
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        className={`${inputClass} mt-1 tabular-nums`}
                        value={item.duration}
                        aria-invalid={Boolean(errors[key])}
                        onChange={(event) => onChange(updateRow(rows, item.code, { duration: event.target.value }))}
                      />
                    </label>
                  )}
                  <label className={`block text-xs text-navy-800/75 ${list === 'therapies' ? '' : 'sm:col-span-3'}`}>
                    التفاصيل
                    <input
                      type="text"
                      maxLength={255}
                      className={`${inputClass} mt-1`}
                      value={item.details}
                      aria-invalid={Boolean(errors[key])}
                      onChange={(event) => onChange(updateRow(rows, item.code, { details: event.target.value }))}
                    />
                  </label>
                  {errors[key] && (
                    <p className="text-xs font-medium text-crimson-600 sm:col-span-3" role="alert">
                      {errors[key]}
                    </p>
                  )}
                </div>
              )
            })}
        </div>
      )}
    </fieldset>
  )
}

function EdssSelect({ id, value, invalid, onChange }: { id: string; value: string; invalid: boolean; onChange: (value: string) => void }) {
  return (
    <select id={id} dir="ltr" className={`${inputClass} tabular-nums`} value={value} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)}>
      <option value="">غير مسجّل</option>
      {value !== '' && !EDSS_VALUES.includes(value) && <option value={value}>{value}</option>}
      {EDSS_VALUES.map((step) => (
        <option key={step} value={step}>
          {step}
        </option>
      ))}
    </select>
  )
}

function RadioChips({
  name,
  label,
  value,
  options,
  error,
  onChange,
}: {
  name: string
  label: string
  value: string
  options: { code: string; text: string }[]
  error?: string
  onChange: (code: string) => void
}) {
  const id = useId()
  return (
    <div className="sm:col-span-2">
      <p id={id} className="mb-1.5 text-sm font-medium text-navy-800">
        {label}
      </p>
      <div role="radiogroup" aria-labelledby={id} aria-invalid={Boolean(error)} className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Chip key={option.code || 'unset'} type="radio" name={`relapse_${name}`} checked={value === option.code} onChange={() => onChange(option.code)}>
            {option.text}
          </Chip>
        ))}
      </div>
      {error && <FieldMessage>{error}</FieldMessage>}
    </div>
  )
}

function Field({ id, label, error, hint, wide = false, children }: { id: string; label: string; error?: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-navy-800/60">{hint}</span>}
      {error && <FieldMessage>{error}</FieldMessage>}
    </div>
  )
}

function FieldMessage({ children }: { children: ReactNode }) {
  return <p className="mt-1 text-xs font-medium text-crimson-600">{children}</p>
}

function Chip({ checked, onChange, children, type = 'checkbox', name }: { checked: boolean; onChange: () => void; children: ReactNode; type?: 'checkbox' | 'radio'; name?: string }) {
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 text-sm has-[:checked]:border-myelin-500 has-[:checked]:bg-myelin-500/[0.07] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-myelin-500">
      <input type={type} name={name} className="size-4 accent-myelin-600" checked={checked} onChange={onChange} />
      {children}
    </label>
  )
}
