import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, GitMerge, History, Info, LoaderCircle, Pencil, RotateCcw, ShieldAlert, TriangleAlert, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError, type ApiError } from '../../lib/apiError'
import { formatPartialDate } from '../../lib/format'
import { useWorkGuard, type Work } from '../../lib/useWorkGuard'
import { usePermissions } from '../auth/hooks'
import type { LookupOption } from '../lookups/api'
import { lookupOptions, useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import { Panel } from '../patients/records/PatientSheet'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { fetchVaccines, isVaccinesChanged, saveVaccines, vaccineKeys, type SavedVaccine, type VaccineList } from './api'
import {
  choicesFrom,
  decideOther,
  decisionPending,
  hasDetails,
  mergeChoices,
  outcome,
  OTHER,
  OTHER_MAX,
  otherNameError,
  removedWithDetails,
  renameOther,
  renamedOther,
  resolveMerge,
  sameChoices,
  toBody,
  toggle,
  undoRename,
  type Details,
  type Merge,
  type OtherChange,
  type VaccineChoices,
  type VaccinesBody,
  type VaccineState,
} from './vaccineValues'

const GUARD_MESSAGES = {
  dirty: 'في اختيار اللقاحات تعديلات لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد حفظ اللقاحات. إن غادرت لن تعرف إن كان الحفظ قد تم.',
  pending: 'تُحفظ اللقاحات الآن. انتظر حتى ينتهي.',
}

const NOT_EVIDENCE = 'تظهر هنا اللقاحات المسجّلة فقط. اللقاح غير المسجّل لا يعني أن المريض لم يتلقَّه.'

/**
 * 2.2 اللقاحات: ما أخذه المريض، اختيار متعدد من قائمة المشفى، و«أخرى» باسمها.
 * القراءة لمن يملك patients.view، والتعديل لمن يملك care.manage (صلاحيات الخادم).
 * رفض القراءة (403) يخفي كل ما حُمّل، ولا يُعرض من الذاكرة شيء.
 */
export default function VaccinationsTab() {
  const patient = useWorkspacePatient()
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('care.manage')
  const [readDenied, setReadDenied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [formWork, setFormWork] = useState<Work>('clean')
  const onWorkChange = useCallback((work: Work) => setFormWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: formWork, form: formWork })
  const query = useQuery({ queryKey: vaccineKeys.list(patient.id), queryFn: () => fetchVaccines(patient.id), enabled: !readDenied })
  const listDenied = query.error !== null && toApiError(query.error).status === 403

  const denyRead = useCallback(() => {
    setReadDenied(true)
    setEditing(false)
  }, [])

  // رفض القراءة من الاستعلام نفسه (أول تحميل أو تحديث في الخلفية): أثناء العرض، لا في effect
  if (listDenied && !readDenied) denyRead()

  // ولا يبقى في الذاكرة ما رُفضت قراءته
  useEffect(() => {
    if (readDenied) queryClient.removeQueries({ queryKey: vaccineKeys.list(patient.id) })
  }, [readDenied, queryClient, patient.id])

  if (readDenied || listDenied) {
    return (
      <Panel title="اللقاحات">
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-navy-800/75">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          لا تملك صلاحية الاطلاع على لقاحات هذا المريض.
        </p>
      </Panel>
    )
  }

  const list = query.data

  return (
    <div className="space-y-4">
      {editing && list ? (
        <VaccinesForm
          patientId={patient.id}
          saved={list}
          onDone={() => setEditing(false)}
          onCancel={() => guard('form', () => setEditing(false))}
          onWorkChange={onWorkChange}
          onReadDenied={denyRead}
        />
      ) : (
        <Panel
          title="اللقاحات"
          actions={
            canEdit &&
            list && (
              <button type="button" className={smallAction} onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل اللقاحات
              </button>
            )
          }
        >
          {query.isPending ? (
            <div role="status" aria-label="جارٍ تحميل اللقاحات" className="space-y-2.5">
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-2/3" />
            </div>
          ) : query.isError ? (
            <InlineError message={`تعذّر تحميل اللقاحات. ${toApiError(query.error).message}`} onRetry={() => void query.refetch()} />
          ) : (
            <VaccineSummary rows={list?.data ?? []} />
          )}
        </Panel>
      )}
      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}

/** اسم اللقاح للعرض: «أخرى» تُعرض باسمها المسجّل */
function useVaccineName() {
  const label = useLookupLabel()
  return (row: Pick<SavedVaccine, 'vaccine' | 'vaccine_other'>) =>
    row.vaccine === OTHER ? `${label('vaccine', OTHER) ?? 'أخرى'}: ${row.vaccine_other ?? ''}` : (label('vaccine', row.vaccine) ?? row.vaccine)
}

/** التفاصيل التاريخية كما حُفظت، للقراءة فقط */
function detailsText(row: Details): string {
  return [
    row.last_dose_date && `آخر جرعة: ${formatPartialDate(row.last_dose_date)}`,
    row.dose_number !== null && `رقم الجرعة: ${row.dose_number}`,
    row.reaction_notes && `ملاحظات: ${row.reaction_notes}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function VaccineSummary({ rows }: { rows: SavedVaccine[] }) {
  const name = useVaccineName()
  return (
    <div className="space-y-3">
      {rows.length === 0 ? (
        <p className="text-sm text-navy-800/65">لم يُسجَّل أي لقاح لهذا المريض.</p>
      ) : (
        <ul aria-label="اللقاحات المسجّلة" className="divide-y divide-navy-800/[0.06]">
          {rows.map((row) => (
            <li key={row.vaccine} className="py-2.5 first:pt-0">
              <p className="text-sm font-semibold text-navy-800">{name(row)}</p>
              {hasDetails(row) && <p className="mt-0.5 text-xs text-navy-800/65">{detailsText(row)}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-start gap-1.5 text-xs text-navy-800/55">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {NOT_EVIDENCE}
      </p>
    </div>
  )
}

type Status = { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'uncertain'; again: boolean } | { kind: 'changed' }
type Review = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; latest: VaccineList }
/** حفظ ينتظر تأكيد إزالة لقاحات لها تفاصيل: الاختيار والنسخة التي يُحفظ عليها، وما سيُزال */
type PendingRemoval = { choices: VaccineChoices; base: VaccineList; removed: SavedVaccine[] }

const RENAME_LABELS: Record<OtherChange, string> = {
  rename: 'تصحيح الاسم والاحتفاظ بالتفاصيل',
  replace: 'لقاح مختلف: تُزال التفاصيل القديمة',
}

/**
 * النموذج يبدأ من القائمة كما فُتحت (base) وبصمتها، ولا يتبع تحديثات الخلفية. الحفظ على نسخة تغيّرت يُرفض 409:
 * يُدمج اختيار المستخدم مع آخر نسخة دمجاً ثلاثياً (base، اختياره، آخر نسخة)، فتبقى تعديلات الطبيب الآخر المستقلة،
 * ويختار المستخدم في التعارضات الفعلية فقط. إزالة لقاح له تفاصيل، وتغيير اسم «أخرى» ذات التفاصيل، قراران صريحان
 * يتحقق منهما الخادم أيضاً. المحاولة (الجسم والبصمة) مجمّدة حتى يتأكد الحفظ، فإعادتها بعد انقطاع آمنة.
 */
function VaccinesForm({ patientId, saved, onDone, onCancel, onWorkChange, onReadDenied }: {
  patientId: number
  saved: VaccineList
  onDone: () => void
  onCancel: () => void
  onWorkChange: (work: Work) => void
  onReadDenied: () => void
}) {
  const queryClient = useQueryClient()
  const lookups = useLookups()
  const name = useVaccineName()
  const [base, setBase] = useState(saved)
  const [choices, setChoices] = useState<VaccineChoices>(() => choicesFrom(saved))
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [review, setReview] = useState<Review | null>(null)
  const [decisions, setDecisions] = useState<Record<string, 'mine' | 'theirs'>>({})
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const sending = useRef(false)
  // المحاولة مجمّدة بمفتاحها وجسمها حتى يتأكد الحفظ: إعادة الحفظ غير المؤكد ترسلهما كما هما
  const attempt = useRef<{ key: string; body: VaccinesBody } | null>(null)
  const reviewToken = useRef(0)
  const otherInput = useRef<HTMLInputElement>(null)
  const options = lookupOptions(lookups.data, 'vaccine')
  const order = useMemo(() => options.map((option) => option.code), [options])

  const mutation = useMutation({ retry: false, mutationFn: ({ key, body }: { key: string; body: VaccinesBody }) => saveVaccines(patientId, body, key) })

  const dirty = !sameChoices(choices, choicesFrom(base))
  const uncertain = status.kind === 'uncertain'
  const changed = status.kind === 'changed'
  const work: Work = mutation.isPending ? 'pending' : uncertain ? 'uncertain' : (dirty || changed) && !mutation.isSuccess ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  const nameError = otherNameError(choices)
  const renamed = renamedOther(base, choices)
  const decisionError = decisionPending(base, choices) ? 'اختر: تصحيح الاسم أو لقاح مختلف.' : null
  const removed = removedWithDetails(base, choices)
  const merge = review?.status === 'ready' ? mergeChoices(base, choices, review.latest, order) : null

  async function fetchLatest() {
    const token = ++reviewToken.current
    setReview({ status: 'loading' })
    setDecisions({})
    try {
      const latest = await fetchVaccines(patientId)
      if (token !== reviewToken.current) return
      queryClient.setQueryData(vaccineKeys.list(patientId), latest)
      setReview({ status: 'ready', latest })
    } catch (error) {
      if (token !== reviewToken.current) return
      if (toApiError(error).status === 403) onReadDenied()
      else setReview({ status: 'failed' })
    }
  }

  /** رفض الكتابة 403: قد تكون القراءة رُفضت أيضاً، فلا يبقى معروضاً ما لا يحق له */
  async function recheckRead() {
    try {
      queryClient.setQueryData(vaccineKeys.list(patientId), await fetchVaccines(patientId))
    } catch (error) {
      if (toApiError(error).status === 403) onReadDenied()
    }
  }

  function failed(error: ApiError) {
    if (isUncertain(error)) {
      setStatus((previous) => ({ kind: 'uncertain', again: previous.kind === 'uncertain' }))
      return
    }
    attempt.current = null
    if (isVaccinesChanged(error)) {
      setStatus({ kind: 'changed' })
      void fetchLatest()
      return
    }
    if (error.status === 403) {
      setStatus({ kind: 'error', message: 'لا تملك صلاحية تعديل لقاحات هذا المريض، فلم يُحفظ شيء.' })
      void recheckRead()
      return
    }
    if (error.kind === 'validation') {
      setShowErrors(true)
      setStatus({ kind: 'error', message: 'لم تُحفظ اللقاحات. راجع الاختيار: قيمة غير معتمدة، أو اسم «أخرى» أو قرار تغييره، أو إزالة لم تُؤكَّد.' })
      return
    }
    if (error.kind === 'unauthenticated') {
      setStatus({ kind: 'error', message: 'انتهت الجلسة، فلم تُحفظ اللقاحات. سجّل الدخول ثم أعد المحاولة.' })
      return
    }
    setStatus({ kind: 'error', message: `لم تُحفظ اللقاحات. ${error.message}` })
  }

  /** key: مفتاح المحاولة (Idempotency-Key). محاولة جديدة = مفتاح جديد، وإعادة الحفظ غير المؤكد بالمفتاح نفسه */
  function send(body: VaccinesBody, key: string = newAttemptKey()) {
    if (sending.current) return
    sending.current = true
    attempt.current = { key, body }
    mutation.mutate(attempt.current, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: (list) => {
        attempt.current = null
        queryClient.setQueryData(vaccineKeys.list(patientId), list)
        toast.success('حُفظت لقاحات المريض.')
        onDone()
      },
      onError: (error) => failed(toApiError(error)),
    })
  }

  /** التحقق، ثم تأكيد إزالة ما له تفاصيل إن وُجد، ثم الإرسال على النسخة المعطاة */
  function save(next: VaccineChoices, on: VaccineList) {
    // لا يُرسل شيء قبل القرار المطلوب على النسخة التي يُحفظ عليها
    if (otherNameError(next) || decisionPending(on, next)) {
      setShowErrors(true)
      otherInput.current?.focus()
      return
    }
    setStatus({ kind: 'idle' })
    const removing = removedWithDetails(on, next)
    if (removing.length > 0) {
      setPendingRemoval({ choices: next, base: on, removed: removing })
      return
    }
    send(toBody(next, on, order))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || uncertain || changed) return
    save(choices, base)
  }

  function confirmRemoval() {
    if (!pendingRemoval) return
    const { choices: next, base: on, removed: removing } = pendingRemoval
    setPendingRemoval(null)
    send(toBody(next, on, order, removing.map((row) => row.vaccine)))
  }

  /** بعد المراجعة: نتيجة الدمج تصبح الاختيار، وآخر نسخة تصبح الأساس، ثم الحفظ بالقواعد نفسها */
  function saveMerged(latest: VaccineList, result: Merge) {
    const next = resolveMerge(result, choices, decisions)
    setBase(latest)
    setChoices(next)
    setReview(null)
    setDecisions({})
    setStatus({ kind: 'idle' })
    save(next, latest)
  }

  function takeLatest(latest: VaccineList) {
    setBase(latest)
    setChoices(choicesFrom(latest))
    setReview(null)
    setDecisions({})
    setStatus({ kind: 'idle' })
    setShowErrors(false)
  }

  /** الحالة كما ستكون: «أخرى» بنتيجة تفاصيل محددة تذكرها صراحة، لأنها جزء مما يُختار */
  const describe = (code: string, state: VaccineState) => {
    const label = name({ vaccine: code, vaccine_other: state.selected ? state.name || null : null })
    if (!state.selected) return `${name({ vaccine: code, vaccine_other: null })}: غير مختار`
    if (state.details === 'any') return code === OTHER ? `${label} (تفاصيله تُقرَّر بعد الدمج)` : label
    if (hasDetails(state.details)) return `${label} (${detailsText(state.details)})`
    return code === OTHER ? `${label} (دون تفاصيل)` : label
  }

  return (
    <form
      noValidate
      aria-labelledby="vaccines-form-title"
      onSubmit={submit}
      className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-myelin-500/30 sm:p-6"
    >
      <div>
        <h2 id="vaccines-form-title" className="font-display text-lg font-semibold">
          تعديل اللقاحات
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-navy-800/65">اختر كل لقاح أخذه المريض. {NOT_EVIDENCE}</p>
      </div>

      {status.kind === 'error' && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          {status.message}
        </div>
      )}

      {changed && review && (
        <div role="alert" aria-labelledby="vaccines-conflict-title" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1 leading-relaxed">
              <p id="vaccines-conflict-title" className="font-semibold">
                عدّل مستخدم آخر لقاحات المريض بعد أن فتحت النموذج، فلم يُحفظ اختيارك.
              </p>
              <p>لم يُكتب شيء فوق ما حفظه. يُدمج اختيارك مع آخر نسخة: تبقى تعديلاته وتُضاف تعديلاتك، وتختار أنت حيث تعارضا.</p>
            </div>
          </div>
          {review.status === 'loading' && (
            <p className="flex items-center gap-2 text-navy-800/70" role="status">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              جارٍ جلب آخر نسخة محفوظة…
            </p>
          )}
          {review.status === 'failed' && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-medium">تعذّر جلب آخر نسخة محفوظة.</p>
              <button type="button" onClick={() => void fetchLatest()} className={quietAction}>
                <RotateCcw className="size-4" aria-hidden="true" />
                إعادة المحاولة
              </button>
            </div>
          )}
          {review.status === 'ready' && merge && (
            <>
              <section aria-labelledby="vaccines-conflict-latest" className="rounded-xl bg-white p-4 text-navy-800 ring-1 ring-navy-800/10">
                <h3 id="vaccines-conflict-latest" className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <History className="size-4 text-myelin-600" aria-hidden="true" />
                  آخر نسخة محفوظة
                </h3>
                <VaccineLines rows={review.latest.data} empty="لا لقاحات مسجّلة." />
              </section>

              {merge.conflicts.length > 0 && (
                <section aria-labelledby="vaccines-conflicts" className="space-y-3 rounded-xl bg-white p-4 text-navy-800 ring-1 ring-gold-500/40">
                  <h3 id="vaccines-conflicts" className="text-sm font-semibold">
                    تعارض: غيّرتما اللقاح نفسه بطريقتين. اختر لكل لقاح.
                  </h3>
                  {merge.conflicts.map((conflict) => (
                    <fieldset key={conflict.code} className="space-y-1.5">
                      <legend className="text-sm font-medium">{name({ vaccine: conflict.code, vaccine_other: null })}</legend>
                      {(['mine', 'theirs'] as const).map((side) => (
                        <label key={side} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                          <input
                            type="radio"
                            name={`conflict-${conflict.code}`}
                            checked={decisions[conflict.code] === side}
                            onChange={() => setDecisions((current) => ({ ...current, [conflict.code]: side }))}
                            className="size-4 accent-navy-800"
                          />
                          {side === 'mine' ? 'اختياري' : 'نسخة المستخدم الآخر'}: {describe(conflict.code, side === 'mine' ? conflict.mine : conflict.theirs)}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                </section>
              )}

              <section aria-labelledby="vaccines-merged" className="rounded-xl bg-white p-4 text-navy-800 ring-1 ring-navy-800/10">
                <h3 id="vaccines-merged" className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <GitMerge className="size-4 text-myelin-600" aria-hidden="true" />
                  ما سيُحفظ بعد الدمج
                </h3>
                <MergedLines merge={merge} local={choices} decisions={decisions} latest={review.latest} order={order} />
              </section>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={mutation.isPending || merge.conflicts.some((conflict) => !decisions[conflict.code])}
                  onClick={() => saveMerged(review.latest, merge)}
                  className={primaryAction}
                >
                  <GitMerge className="size-4" aria-hidden="true" />
                  حفظ بعد الدمج
                </button>
                <button type="button" disabled={mutation.isPending} onClick={() => takeLatest(review.latest)} className={quietAction}>
                  اعتماد آخر نسخة وترك اختياري
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {uncertain && (
        <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-semibold">لم يتأكد حفظ اللقاحات.</p>
              <p>«التحقق وإكمال الحفظ» يرسل الاختيار نفسه على النسخة نفسها: إن كان قد حُفظ يؤكده الخادم دون كتابة جديدة.</p>
              {status.again && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
            </div>
          </div>
          <button type="button" disabled={mutation.isPending} onClick={() => attempt.current && send(attempt.current.body, attempt.current.key)} className={primaryAction}>
            {mutation.isPending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
            {mutation.isPending ? 'جارٍ التحقق…' : 'التحقق وإكمال الحفظ'}
          </button>
        </div>
      )}

      {lookups.isPending ? (
        <div role="status" aria-label="جارٍ تحميل قائمة اللقاحات" className="space-y-2.5">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </div>
      ) : options.length === 0 ? (
        <InlineError message="تعذّر تحميل قائمة اللقاحات." onRetry={() => void lookups.refetch()} />
      ) : (
        <fieldset disabled={mutation.isPending || uncertain || changed} className="min-w-0 space-y-2">
          <legend className="mb-2 text-sm font-semibold text-navy-800/80">اللقاحات التي أخذها المريض</legend>
          {options.map((option) => (
            <VaccineChoice
              key={option.code}
              option={option}
              checked={choices.selected.includes(option.code)}
              stored={base.data.find((row) => row.vaccine === option.code) ?? null}
              removing={removed.some((row) => row.vaccine === option.code)}
              renamed={option.code === OTHER && (renamed !== null || choices.otherDetails !== null)}
              onToggle={(on) => setChoices((current) => toggle(current, option.code, on))}
            >
              {option.code === OTHER && choices.selected.includes(OTHER) && (
                <div className="mt-2 space-y-3 ps-7">
                  <div>
                    <label htmlFor="vaccine-other-name" className="block text-xs font-medium text-navy-800/75">
                      اسم اللقاح <span aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={otherInput}
                      id="vaccine-other-name"
                      type="text"
                      value={choices.otherName}
                      maxLength={OTHER_MAX + 20}
                      autoComplete="off"
                      aria-required="true"
                      aria-invalid={showErrors && nameError !== null}
                      aria-describedby={showErrors && nameError ? 'vaccine-other-error' : undefined}
                      onChange={(event) => setChoices((current) => renameOther(current, event.target.value))}
                      className="mt-1 block min-h-10 w-full max-w-sm rounded-lg border border-navy-800/20 bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-myelin-500 aria-[invalid=true]:border-crimson-500"
                    />
                    {showErrors && nameError && (
                      <p id="vaccine-other-error" className="mt-1 text-xs font-medium text-crimson-600">
                        {nameError}
                      </p>
                    )}
                  </div>
                  {choices.otherDetails && (
                    <p className="text-xs font-medium text-navy-800/75">
                      من قرارك في مراجعة التعارض:{' '}
                      {hasDetails(choices.otherDetails) ? `تُحفظ التفاصيل: ${detailsText(choices.otherDetails)}` : 'تُحفظ دون تفاصيل'}. تغيير الاسم يلغي هذا القرار.
                    </p>
                  )}
                  {renamed && (
                    <fieldset className="space-y-1.5 rounded-lg bg-gold-400/10 p-3 ring-1 ring-gold-500/30" aria-describedby={showErrors && decisionError ? 'vaccine-other-decision-error' : undefined}>
                      <legend className="text-xs font-semibold text-[#6b480c]">
                        تغيّر الاسم، ولـ«{renamed.vaccine_other}» تفاصيل مسجّلة ({detailsText(renamed)}). ما المقصود؟
                      </legend>
                      {(['rename', 'replace'] as const).map((change) => (
                        <label key={change} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm text-navy-800">
                          <input
                            type="radio"
                            name="vaccine-other-change"
                            checked={choices.otherChange === change}
                            onChange={() => setChoices((current) => decideOther(current, change))}
                            className="size-4 accent-navy-800"
                          />
                          {RENAME_LABELS[change]}
                        </label>
                      ))}
                      <button
                        type="button"
                        onClick={() => setChoices((current) => undoRename(current, base))}
                        className={`${smallAction} mt-1`}
                      >
                        <Undo2 className="size-4" aria-hidden="true" />
                        إلغاء تغيير الاسم
                      </button>
                      {showErrors && decisionError && (
                        <p id="vaccine-other-decision-error" className="text-xs font-medium text-crimson-600">
                          {decisionError}
                        </p>
                      )}
                    </fieldset>
                  )}
                </div>
              )}
            </VaccineChoice>
          ))}
        </fieldset>
      )}

      <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.06] pt-5">
        <button type="button" onClick={onCancel} disabled={mutation.isPending} className={quietAction}>
          إلغاء
        </button>
        <button type="submit" disabled={mutation.isPending || uncertain || changed || options.length === 0} className={`${primaryAction} min-w-40`}>
          {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
          {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ اللقاحات'}
        </button>
      </div>

      <ConfirmDialog
        open={pendingRemoval !== null}
        title="إزالة لقاحات لها تفاصيل مسجّلة"
        confirmLabel="إزالة وحفظ"
        onConfirm={confirmRemoval}
        onCancel={() => setPendingRemoval(null)}
      >
        <p>عند الحفظ تُزال هذه اللقاحات مع ما سُجّل لها، وتبقى القيم السابقة في سجل التدقيق:</p>
        <ul className="list-inside list-disc space-y-1">
          {pendingRemoval?.removed.map((row) => (
            <li key={row.vaccine}>
              {name(row)}: {detailsText(row)}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </form>
  )
}

function VaccineLines({ rows, empty }: { rows: SavedVaccine[]; empty: string }) {
  const name = useVaccineName()
  if (rows.length === 0) return <p className="text-sm text-navy-800/65">{empty}</p>
  return (
    <ul className="list-inside list-disc space-y-1 text-sm">
      {rows.map((row) => (
        <li key={row.vaccine}>
          {name(row)}
          {hasDetails(row) && <span className="text-navy-800/60"> ({detailsText(row)})</span>}
        </li>
      ))}
    </ul>
  )
}

/** نتيجة الدمج كما سيحفظها الخادم فوق آخر نسخة (outcome)، والتعارض غير المحسوم بانتظار القرار */
function MergedLines({ merge, local, decisions, latest, order }: {
  merge: Merge
  local: VaccineChoices
  decisions: Readonly<Record<string, 'mine' | 'theirs'>>
  latest: VaccineList
  order: readonly string[]
}) {
  const name = useVaccineName()
  const rows = outcome(resolveMerge(merge, local, decisions), latest, order)
  const open = merge.conflicts.filter((conflict) => !decisions[conflict.code]).map((conflict) => conflict.code)
  const codes = [...new Set([...rows.map((row) => row.code), ...open])].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  if (codes.length === 0) return <p className="text-sm text-navy-800/65">لا لقاحات.</p>
  return (
    <ul aria-label="نتيجة الدمج" className="list-inside list-disc space-y-1 text-sm">
      {codes.map((code) => {
        const row = rows.find((item) => item.code === code)
        return (
          <li key={code}>
            {open.includes(code) || !row ? (
              <span className="font-medium text-[#6b480c]">{name({ vaccine: code, vaccine_other: null })}: بانتظار قرارك</span>
            ) : (
              <>
                {name({ vaccine: code, vaccine_other: row.name })}
                {row.pending ? (
                  <span className="font-medium text-[#6b480c]"> (يُطلب قرار التفاصيل قبل الحفظ)</span>
                ) : (
                  hasDetails(row.details) && <span className="text-navy-800/60"> ({detailsText(row.details)})</span>
                )}
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function VaccineChoice({ option, checked, stored, removing, renamed, onToggle, children }: {
  option: LookupOption
  checked: boolean
  /** السطر المحفوظ لهذا اللقاح في النسخة المعتمدة، بتفاصيله التاريخية */
  stored: SavedVaccine | null
  removing: boolean
  /** «أخرى» باسم جديد: التفاصيل يُقررها المستخدم تحت حقل الاسم */
  renamed: boolean
  onToggle: (on: boolean) => void
  children?: ReactNode
}) {
  // معرّف خانة الاختيار؛ حقل اسم «أخرى» له معرّفه الخاص (vaccine-other-name)
  const id = `vaccine-${option.code}`
  return (
    <div className="rounded-xl px-3 py-2 ring-1 ring-navy-800/[0.08]">
      <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium text-navy-800">
        <input id={id} type="checkbox" checked={checked} onChange={(event) => onToggle(event.target.checked)} className="size-4 accent-navy-800" />
        {option.label_ar}
      </label>
      {stored && hasDetails(stored) && !renamed && (
        <p className={`ps-7 text-xs ${removing ? 'font-medium text-crimson-600' : 'text-navy-800/60'}`}>
          {removing
            ? `عند الحفظ يُزال هذا اللقاح مع ما سُجّل له: ${detailsText(stored)}. يُطلب تأكيدك قبل الحفظ.`
            : `مسجّل سابقاً: ${detailsText(stored)}. يبقى كما هو عند الحفظ.`}
        </p>
      )}
      {children}
    </div>
  )
}
