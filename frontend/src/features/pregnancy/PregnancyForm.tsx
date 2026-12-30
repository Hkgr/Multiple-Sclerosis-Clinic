import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, GitMerge, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { inputClass } from '../../components/form/formUtils'
import { toApiError, type ApiError } from '../../lib/apiError'
import { clinicToday, formatPartialDate } from '../../lib/format'
import type { Work } from '../../lib/useWorkGuard'
import { lookupOptions, useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import { refreshPatient } from '../patients/workspace/api'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { fetchTreatments, treatmentKeys } from '../treatments/api'
import { applyMerge, planMerge, type Choice, type MergePlan } from '../visits/visitMerge'
import {
  createPregnancy,
  fetchPregnancies,
  fetchPregnancy,
  isPregnancyChanged,
  pregnancyKeys,
  updatePregnancy,
  type PregnancyAttempt,
  type SavedPregnancy,
} from './api'
import {
  clearPostpartum,
  emptyForm,
  exposureText,
  formFromRecord,
  formFromUnits,
  isNoExposure,
  ONGOING,
  otherOngoing,
  postpartumWhileOngoing,
  pregnancyUnits,
  sameForm,
  toBody,
  toggleNoExposure,
  toggleTrimester,
  treatmentOptions,
  TRIMESTERS,
  validateForm,
  type FieldKey,
  type FormErrors,
  type PregnancyBody,
  type PregnancyForm as FormValues,
} from './pregnancyValues'

type Banner =
  | { kind: 'error'; message: string; final?: boolean }
  | { kind: 'uncertain'; checking: boolean }
  | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: SavedPregnancy; latestForm: FormValues; plan: MergePlan; mine: Record<string, unknown>; theirs: Record<string, unknown> }

const FIELD_NAMES: Record<FieldKey, string> = {
  pregnancy_start_date: 'تاريخ بدء الحمل',
  treatment_id: 'العلاج وقت الحمل',
  treatment_stop_date: 'تاريخ إيقاف العلاج',
  exposure: 'التعرض للدواء',
  outcome: 'نتيجة الحمل',
  relapse_12m_postpartum: 'انتكاسة خلال 12 شهراً بعد الولادة',
  treatment_resume_date: 'تاريخ استئناف العلاج',
  notes: 'ملاحظات',
}

/** مفتاح الخادم إلى حقل النموذج */
const fieldOf = (key: string): FieldKey | null => {
  if (key.startsWith('exposure_trimester_')) return 'exposure'
  return key in FIELD_NAMES ? (key as FieldKey) : null
}

/**
 * إضافة حمل أو تعديله. الإضافة محاولة مجمّدة بـ Idempotency-Key: إعادتها بعد انقطاع لا تكرر السجل.
 * التعديل كامل ببصمة النسخة التي فُتح عليها: 409 يجلب آخر نسخة ويُدمج دمجاً ثلاثياً، فما غيّره غيرك ولم تلمسه يبقى،
 * وتختار أنت حيث تعارضتما. لا يُمسح شيء محفوظ بصمت.
 */
export function PregnancyForm({
  patientId,
  record,
  list,
  onSaved,
  onCancel,
  onWorkChange,
  onReadDenied,
}: {
  patientId: number
  record: SavedPregnancy | null
  list: readonly SavedPregnancy[]
  onSaved: (saved: SavedPregnancy, before: string | null) => void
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
  const sending = useRef(false)
  const attempt = useRef<PregnancyAttempt | null>(null)
  const sent = useRef<Readonly<PregnancyBody & { revision: string }> | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  // قائمة العلاجات رُفضت قراءتها (403): لا يُعرض منها شيء مخزَّن، وتُمسح من الكاش، ولا تُطلب ثانية في هذا النموذج
  const [treatmentsDenied, setTreatmentsDenied] = useState(false)
  const treatments = useQuery({ queryKey: treatmentKeys.list(patientId), queryFn: () => fetchTreatments(patientId), retry: false, enabled: !treatmentsDenied })
  if (!treatmentsDenied && treatments.error !== null && toApiError(treatments.error).status === 403) setTreatmentsDenied(true)
  useEffect(() => {
    if (treatmentsDenied) queryClient.removeQueries({ queryKey: treatmentKeys.list(patientId) })
  }, [treatmentsDenied, queryClient, patientId])

  const createMutation = useMutation({ retry: false, mutationFn: createPregnancy })
  const updateMutation = useMutation({
    retry: false,
    mutationFn: (body: Readonly<PregnancyBody & { revision: string }>) => updatePregnancy(patientId, record?.id ?? 0, body),
  })
  const pending = createMutation.isPending || updateMutation.isPending
  const uncertain = banner?.kind === 'uncertain'
  const finalError = banner?.kind === 'error' && banner.final === true
  // جلب آخر نسخة بعد 409: جارٍ = طلب قائم. فشل = لا طلب قائم، فالإعادة والإلغاء متاحان، والحفظ ممنوع حتى تُحسم
  const fetchingLatest = banner?.kind === 'fetching-latest'
  const busy = pending || (uncertain && banner.checking) || (fetchingLatest && !banner.failed)
  const dirty = !sameForm(form, base.form) || conflict !== null
  const work: Work = busy ? 'pending' : uncertain ? 'uncertain' : dirty ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  const outcomes = lookupOptions(lookups.data, 'pregnancy_outcome')
  const answers = lookupOptions(lookups.data, 'yes_no_unknown')
  // الارتباط التاريخي من النسخة المعتمدة (base.record)، وحالة حذفه من الخادم وحده (treatment_deleted)
  const linked = base.record ? { id: base.record.treatment_id, name: base.record.treatment_name, deleted: base.record.treatment_deleted } : null
  const listed = treatmentsDenied ? undefined : treatments.data
  const options = treatmentOptions(listed, linked)
  // ارتباط يُرسل: فارغ، أو المحفوظ في النسخة المعتمدة، أو علاج من قائمة مقروءة الآن
  const linkable = (id: string) => id === '' || id === String(linked?.id ?? '') || (listed ?? []).some((row) => String(row.id) === id)
  const locked = busy || uncertain || conflict !== null || finalError || fetchingLatest
  const blocked = postpartumWhileOngoing(form)

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setForm((current) => ({ ...current, [key]: value }))

  function succeed(saved: SavedPregnancy, replayed = false) {
    attempt.current = null
    sent.current = null
    void refreshPatient(queryClient, patientId)
    setBanner(null)
    toast.success(record ? 'حُفظت تعديلات سجل الحمل.' : replayed ? 'سجل الحمل كان قد حُفظ، ولم يتكرر.' : 'سُجّل الحمل.')
    onSaved(saved, base.record ? base.record.outcome : null)
  }

  /** رفض الكتابة 403: قد تكون القراءة رُفضت أيضاً، فلا يبقى معروضاً ما لا يحق له */
  async function recheckRead() {
    try {
      queryClient.setQueryData(pregnancyKeys.list(patientId), await fetchPregnancies(patientId))
    } catch (error) {
      if (toApiError(error).status === 403) onReadDenied()
    }
  }

  function failed(error: ApiError, mine: FormValues) {
    if (isUncertain(error)) {
      setBanner({ kind: 'uncertain', checking: false })
      return
    }
    attempt.current = null
    sent.current = null
    if (isPregnancyChanged(error)) {
      void loadLatest(mine)
      return
    }
    if (error.status === 404) {
      setBanner({ kind: 'error', final: true, message: 'حُذف سجل الحمل هذا من مكان آخر، فلم تُحفظ تعديلاتك. ما أدخلته ظاهر للمراجعة فقط.' })
      return
    }
    if (error.status === 403) {
      setBanner({ kind: 'error', message: 'لا تملك صلاحية تسجيل الحمل أو تعديله، فلم يُحفظ شيء.' })
      void recheckRead()
      return
    }
    if (error.kind === 'validation') {
      const next: FormErrors = {}
      const general: string[] = []
      for (const [key, messages] of Object.entries(error.fieldErrors)) {
        const field = fieldOf(key)
        if (field) next[field] = messages[0]
        else general.push(messages[0] ?? '')
      }
      setErrors(next)
      setBanner({ kind: 'error', message: ['لم يُحفظ سجل الحمل. راجع الحقول المعلّمة.', ...general].join(' ') })
      return
    }
    if (error.kind === 'unauthenticated') {
      setBanner({ kind: 'error', message: 'انتهت الجلسة، فلم يُحفظ سجل الحمل. سجّل الدخول ثم أعد المحاولة.' })
      return
    }
    setBanner({ kind: 'error', message: `لم يُحفظ سجل الحمل. ${error.message}` })
  }

  function create(current: PregnancyAttempt) {
    if (sending.current) return
    sending.current = true
    createMutation.mutate(current, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: ({ record: saved, replayed }) => succeed(saved, replayed),
      onError: (error) => failed(toApiError(error), form),
    })
  }

  function update(body: Readonly<PregnancyBody & { revision: string }>, mine: FormValues) {
    if (sending.current) return
    sending.current = true
    sent.current = body
    updateMutation.mutate(body, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: (saved) => succeed(saved),
      onError: (error) => failed(toApiError(error), mine),
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || locked) return
    const found = validateForm(form, today, otherOngoing(list, base.record?.id ?? null) !== null)
    if (!linkable(form.treatment_id)) {
      found.treatment_id = treatmentsDenied
        ? 'لا تملك صلاحية الاطلاع على علاجات المريضة، فلا يمكن ربط علاج جديد. أبقِ العلاج المحفوظ أو أفرغ الحقل.'
        : 'هذا العلاج غير متاح للربط. اختر من القائمة أو أفرغ الحقل.'
    }
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setBanner({ kind: 'error', message: found.form ?? 'راجع الحقول المعلّمة.' })
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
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

  /** الإضافة: المحاولة نفسها (المفتاح والجسم). التعديل: قراءة فقط ومقارنة المحفوظ بما أُرسل */
  async function verify() {
    if (attempt.current) {
      setBanner({ kind: 'uncertain', checking: true })
      create(attempt.current)
      return
    }
    const body = sent.current
    if (!body || !base.record) return
    setBanner({ kind: 'uncertain', checking: true })
    try {
      const fresh = await fetchPregnancy(patientId, base.record.id)
      if (fresh.revision === base.record.revision) {
        sent.current = null
        setBanner({ kind: 'error', message: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      if (JSON.stringify(toBody(formFromRecord(fresh))) === JSON.stringify(toBody(form))) {
        succeed(fresh)
        return
      }
      sent.current = null
      review(fresh, form)
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError.status === 404) failed(apiError, form)
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'uncertain', checking: false })
    }
  }

  function review(latest: SavedPregnancy, mine: FormValues) {
    const latestForm = formFromRecord(latest)
    const units = { mine: pregnancyUnits(mine), theirs: pregnancyUnits(latestForm) }
    setConflict({ latest, latestForm, plan: planMerge(pregnancyUnits(base.form), units.mine, units.theirs), ...units })
    setChoices({})
    setBanner(null)
  }

  async function loadLatest(mine: FormValues) {
    if (!base.record) return
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      review(await fetchPregnancy(patientId, base.record.id), mine)
    } catch (error) {
      const apiError = toApiError(error)
      if (apiError.status === 404) failed(apiError, mine)
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  /** آخر نسخة أساساً، وتعديلاتي المستقلة عليها، والمتعارض كما اخترت. لا حفظ تلقائي */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.mine, conflict.theirs, conflict.plan, choices)
    if (!merged) return
    setBase({ record: conflict.latest, form: conflict.latestForm })
    setForm(formFromUnits(merged))
    setConflict(null)
    toast.info('دُمجت تعديلاتك مع آخر نسخة. راجعها ثم احفظ.')
  }

  function takeLatest() {
    if (!conflict) return
    setBase({ record: conflict.latest, form: conflict.latestForm })
    setForm(conflict.latestForm)
    setConflict(null)
    setErrors({})
    toast.info('عُرضت آخر نسخة محفوظة. لم يُحفظ شيء.')
  }

  const describe = (key: string, units: Record<string, unknown>): string => {
    const value = formFromUnits({ ...emptyForm(), ...units })
    switch (key) {
      case 'exposure':
        return exposureText(value.exposure)
      case 'treatment_id':
        if (value.treatment_id === '') return 'غير مسجّل'
        // اسم آخر نسخة من الخادم نفسه، ثم القائمة المقروءة
        if (conflict && String(conflict.latest.treatment_id) === value.treatment_id && conflict.latest.treatment_name) return conflict.latest.treatment_name
        return options.find((option) => String(option.id) === value.treatment_id)?.name ?? 'علاج غير متاح للربط'
      case 'outcome':
        return value.outcome ? (label('pregnancy_outcome', value.outcome) ?? value.outcome) : 'غير محددة'
      case 'relapse_12m_postpartum':
        return value.relapse_12m_postpartum ? (label('yes_no_unknown', value.relapse_12m_postpartum) ?? value.relapse_12m_postpartum) : 'غير مسجّل'
      case 'pregnancy_start_date':
      case 'treatment_stop_date':
      case 'treatment_resume_date':
        return value[key] ? (formatPartialDate(value[key]) ?? value[key]) : 'غير مسجّل'
      default:
        return String(units[key] ?? '') || 'فارغ'
    }
  }
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choices[key] === undefined).length : 0
  const fieldError = (key: FieldKey) => errors[key]

  return (
    <form
      ref={formRef}
      noValidate
      aria-labelledby={titleId}
      onSubmit={submit}
      className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-myelin-500/30 sm:p-6"
    >
      <div>
        <h3 id={titleId} className="font-display text-lg font-semibold">
          {record ? 'تعديل سجل الحمل' : 'إضافة حمل'}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-navy-800/65">لا حقل إلزامي، لكن السجل لا يكون فارغاً. الحقل الفارغ «غير مسجّل»، لا «لا».</p>
      </div>

      {banner?.kind === 'error' && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {banner.message}
        </p>
      )}
      {uncertain && (
        <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <p className="font-semibold">{record ? 'لم يتأكد حفظ التعديلات.' : 'لم يتأكد حفظ سجل الحمل.'}</p>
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
                    {FIELD_NAMES[key as FieldKey]}: {describe(key, conflict.theirs)}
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
                    {FIELD_NAMES[key as FieldKey]}: {describe(key, conflict.mine)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.conflicts.map((key) => (
            <fieldset key={key} className="rounded-xl bg-white p-3 text-navy-800 ring-1 ring-navy-800/10">
              <legend className="px-1 font-semibold">{FIELD_NAMES[key as FieldKey]}: عدّلتماه بقيمتين مختلفتين</legend>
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

      <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
        <Field id="pregnancy_start_date" label={FIELD_NAMES.pregnancy_start_date} error={fieldError('pregnancy_start_date')}>
          <input
            id="pregnancy_start_date"
            type="date"
            max={today}
            className={`${inputClass} tabular-nums`}
            value={form.pregnancy_start_date}
            aria-invalid={Boolean(fieldError('pregnancy_start_date'))}
            onChange={(event) => set('pregnancy_start_date', event.target.value)}
          />
        </Field>

        <Field id="treatment_id" label={FIELD_NAMES.treatment_id} error={fieldError('treatment_id')}>
          <select
            id="treatment_id"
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
            <span className="mt-1 block text-xs text-navy-800/65">لا تملك صلاحية الاطلاع على علاجات المريضة. الارتباط المحفوظ باقٍ، ولا يمكن ربط علاج جديد.</span>
          ) : treatments.isError && (
            <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-navy-800/65">
              تعذّر تحميل علاجات المريضة. الارتباط المحفوظ باقٍ.
              <button type="button" className="font-medium text-myelin-700 underline" onClick={() => void treatments.refetch()}>
                إعادة المحاولة
              </button>
            </span>
          )}
        </Field>

        <Field id="treatment_stop_date" label={FIELD_NAMES.treatment_stop_date} error={fieldError('treatment_stop_date')}>
          <input
            id="treatment_stop_date"
            type="date"
            max={today}
            className={`${inputClass} tabular-nums`}
            value={form.treatment_stop_date}
            aria-invalid={Boolean(fieldError('treatment_stop_date'))}
            onChange={(event) => set('treatment_stop_date', event.target.value)}
          />
        </Field>

        <fieldset className="sm:col-span-2" aria-invalid={Boolean(fieldError('exposure'))}>
          <legend className="mb-1.5 text-sm font-medium text-navy-800">{FIELD_NAMES.exposure}</legend>
          <p className="mb-2 text-xs text-navy-800/60">يمكن اختيار أكثر من ثلث. بلا اختيار = غير مسجّل.</p>
          <div className="flex flex-wrap gap-2">
            {TRIMESTERS.map((name, index) => (
              <Chip key={name} checked={form.exposure[index] === true} onChange={() => set('exposure', toggleTrimester(form.exposure, index as 0 | 1 | 2))}>
                {name}
                {form.exposure[index] === false && !isNoExposure(form.exposure) && <span className="text-xs text-navy-800/55">(مسجّل: لا تعرض)</span>}
              </Chip>
            ))}
            <Chip checked={isNoExposure(form.exposure)} onChange={() => set('exposure', toggleNoExposure(form.exposure))}>
              لا يوجد تعرض
            </Chip>
          </div>
          {fieldError('exposure') && <FieldMessage>{fieldError('exposure')}</FieldMessage>}
        </fieldset>

        <fieldset className="sm:col-span-2" aria-invalid={Boolean(fieldError('outcome'))}>
          <legend className="mb-1.5 text-sm font-medium text-navy-800">{FIELD_NAMES.outcome}</legend>
          <div className="flex flex-wrap gap-2">
            {[...outcomes.map((option) => ({ code: option.code, text: option.label_ar })), { code: '', text: 'غير محددة' }].map((option) => (
              <Chip key={option.code || 'none'} type="radio" name="outcome" checked={form.outcome === option.code} onChange={() => set('outcome', option.code)}>
                {option.text}
              </Chip>
            ))}
          </div>
          {fieldError('outcome') && <FieldMessage>{fieldError('outcome')}</FieldMessage>}
        </fieldset>

        {blocked && (
          <div role="alert" className="flex flex-wrap items-start gap-3 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40 sm:col-span-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">الحمل المستمر لا يقبل انتكاسة ما بعد الولادة ولا تاريخ استئناف العلاج. لن يُمسحا تلقائياً: امسحهما صراحة، أو اختر نتيجة أخرى.</span>
            <button type="button" className={smallAction} onClick={() => setForm(clearPostpartum)}>
              مسح الحقلين
            </button>
          </div>
        )}

        <fieldset className="sm:col-span-2" disabled={form.outcome === ONGOING && form.relapse_12m_postpartum === ''} aria-invalid={Boolean(fieldError('relapse_12m_postpartum'))}>
          <legend className="mb-1.5 text-sm font-medium text-navy-800">{FIELD_NAMES.relapse_12m_postpartum}</legend>
          <div className="flex flex-wrap gap-2">
            {[...answers.map((option) => ({ code: option.code, text: option.label_ar })), { code: '', text: 'غير مسجّلة' }].map((option) => (
              <Chip
                key={option.code || 'none'}
                type="radio"
                name="relapse_12m_postpartum"
                checked={form.relapse_12m_postpartum === option.code}
                onChange={() => set('relapse_12m_postpartum', option.code)}
              >
                {option.text}
              </Chip>
            ))}
          </div>
          {fieldError('relapse_12m_postpartum') && <FieldMessage>{fieldError('relapse_12m_postpartum')}</FieldMessage>}
        </fieldset>

        <Field id="treatment_resume_date" label={FIELD_NAMES.treatment_resume_date} error={fieldError('treatment_resume_date')}>
          <input
            id="treatment_resume_date"
            type="date"
            max={today}
            disabled={form.outcome === ONGOING && form.treatment_resume_date === ''}
            className={`${inputClass} tabular-nums`}
            value={form.treatment_resume_date}
            aria-invalid={Boolean(fieldError('treatment_resume_date'))}
            onChange={(event) => set('treatment_resume_date', event.target.value)}
          />
        </Field>

        <Field id="pregnancy_notes" label={FIELD_NAMES.notes} error={fieldError('notes')} wide>
          <textarea
            id="pregnancy_notes"
            rows={3}
            maxLength={5000}
            className={`${inputClass} min-h-24 py-2.5 leading-relaxed`}
            value={form.notes}
            aria-invalid={Boolean(fieldError('notes'))}
            onChange={(event) => set('notes', event.target.value)}
          />
        </Field>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryAction} disabled={locked || (record !== null && !dirty)}>
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
          {record ? 'حفظ التعديلات' : 'حفظ الحمل'}
        </button>
        <button type="button" className={quietAction} disabled={busy} onClick={onCancel}>
          {finalError ? 'إغلاق' : 'إلغاء'}
        </button>
      </div>
    </form>
  )
}

function Field({ id, label, error, wide = false, children }: { id: string; label: string; error?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800">
        {label}
      </label>
      {children}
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
