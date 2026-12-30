import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, History, Info, LoaderCircle, Pencil, RotateCcw, Save, ShieldAlert, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError, type ApiError } from '../../lib/apiError'
import { formatPartialDate } from '../../lib/format'
import { useWorkGuard, type Work } from '../../lib/useWorkGuard'
import { usePermissions } from '../auth/hooks'
import type { LookupOption } from '../lookups/api'
import { lookupOptions, useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain } from '../patients/api'
import { Panel } from '../patients/records/PatientSheet'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { fetchVaccines, isVaccinesChanged, saveVaccines, vaccineKeys, type SavedVaccine, type VaccineList } from './api'
import {
  choicesFrom,
  hasDetails,
  OTHER,
  OTHER_MAX,
  otherNameError,
  removedWithDetails,
  sameChoices,
  toBody,
  toggle,
  type VaccineChoices,
  type VaccinesBody,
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
function detailsText(row: SavedVaccine): string {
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

type Status =
  | { kind: 'idle' }
  | { kind: 'error'; message: string }
  | { kind: 'uncertain'; again: boolean }
  | { kind: 'changed' }
type Review = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; latest: VaccineList }

/**
 * النموذج يبدأ من القائمة كما فُتحت (base) وبصمتها، ولا يتبع تحديثات الخلفية: الحفظ على نسخة تغيّرت يُرفض 409،
 * فيراجع المستخدم آخر نسخة ثم يقرر صراحة. المحاولة (الجسم والبصمة) مجمّدة حتى يتأكد الحفظ، فإعادتها بعد انقطاع آمنة.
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
  const [showErrors, setShowErrors] = useState(false)
  const sending = useRef(false)
  const attempt = useRef<VaccinesBody | null>(null)
  const reviewToken = useRef(0)
  const otherInput = useRef<HTMLInputElement>(null)
  const options = lookupOptions(lookups.data, 'vaccine')

  const mutation = useMutation({ retry: false, mutationFn: (body: VaccinesBody) => saveVaccines(patientId, body) })

  const dirty = !sameChoices(choices, choicesFrom(base))
  const uncertain = status.kind === 'uncertain'
  const changed = status.kind === 'changed'
  const work: Work = mutation.isPending ? 'pending' : uncertain ? 'uncertain' : dirty && !mutation.isSuccess ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  const nameError = otherNameError(choices)
  const removed = removedWithDetails(base, choices)

  async function fetchLatest() {
    const token = ++reviewToken.current
    setReview({ status: 'loading' })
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
      setStatus({ kind: 'error', message: 'لم تُحفظ اللقاحات. راجع الاختيار: قيمة غير معتمدة أو اسم «أخرى» غير صالح.' })
      return
    }
    if (error.kind === 'unauthenticated') {
      setStatus({ kind: 'error', message: 'انتهت الجلسة، فلم تُحفظ اللقاحات. سجّل الدخول ثم أعد المحاولة.' })
      return
    }
    setStatus({ kind: 'error', message: `لم تُحفظ اللقاحات. ${error.message}` })
  }

  function send(body: VaccinesBody) {
    if (sending.current) return
    sending.current = true
    attempt.current = body
    mutation.mutate(body, {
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

  function submit(event: FormEvent) {
    event.preventDefault()
    if (sending.current || uncertain || changed) return
    if (nameError) {
      setShowErrors(true)
      otherInput.current?.focus()
      return
    }
    setStatus({ kind: 'idle' })
    send(toBody(choices, options.map((option) => option.code), base.revision))
  }

  /** بعد المراجعة: الاختيار كما هو، على آخر نسخة. التفاصيل المحفوظة في آخر نسخة تبقى لأنها لا تُرسل */
  function saveMine(latest: VaccineList) {
    setBase(latest)
    setReview(null)
    setStatus({ kind: 'idle' })
    if (otherNameError(choices)) {
      setShowErrors(true)
      return
    }
    send(toBody(choices, options.map((option) => option.code), latest.revision))
  }

  function takeLatest(latest: VaccineList) {
    setBase(latest)
    setChoices(choicesFrom(latest))
    setReview(null)
    setStatus({ kind: 'idle' })
    setShowErrors(false)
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
              <p>لم يُكتب شيء فوق ما حفظه. اختيارك باقٍ في النموذج: راجع آخر نسخة محفوظة، ثم اختر.</p>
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
          {review.status === 'ready' && (
            <>
              <section aria-labelledby="vaccines-conflict-latest" className="rounded-xl bg-white p-4 text-navy-800 ring-1 ring-navy-800/10">
                <h3 id="vaccines-conflict-latest" className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <History className="size-4 text-myelin-600" aria-hidden="true" />
                  آخر نسخة محفوظة
                </h3>
                {review.latest.data.length === 0 ? (
                  <p className="text-sm text-navy-800/65">لا لقاحات مسجّلة.</p>
                ) : (
                  <ul className="list-inside list-disc space-y-1 text-sm">
                    {review.latest.data.map((row) => (
                      <li key={row.vaccine}>
                        {name(row)}
                        {hasDetails(row) && <span className="text-navy-800/60"> ({detailsText(row)})</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={mutation.isPending} onClick={() => saveMine(review.latest)} className={primaryAction}>
                  <Save className="size-4" aria-hidden="true" />
                  حفظ اختياري فوق آخر نسخة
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
          <button type="button" disabled={mutation.isPending} onClick={() => attempt.current && send(attempt.current)} className={primaryAction}>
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
              onToggle={(on) => setChoices((current) => toggle(current, option.code, on))}
            >
              {option.code === OTHER && choices.selected.includes(OTHER) && (
                <div className="mt-2 ps-7">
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
                    onChange={(event) => setChoices((current) => ({ ...current, otherName: event.target.value }))}
                    className="mt-1 block min-h-10 w-full max-w-sm rounded-lg border border-navy-800/20 bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-myelin-500 aria-[invalid=true]:border-crimson-500"
                  />
                  {showErrors && nameError && (
                    <p id="vaccine-other-error" className="mt-1 text-xs font-medium text-crimson-600">
                      {nameError}
                    </p>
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
    </form>
  )
}

function VaccineChoice({ option, checked, stored, removing, onToggle, children }: {
  option: LookupOption
  checked: boolean
  /** السطر المحفوظ لهذا اللقاح في النسخة المعتمدة، بتفاصيله التاريخية */
  stored: SavedVaccine | null
  removing: boolean
  onToggle: (on: boolean) => void
  children?: ReactNode
}) {
  // معرّف خانة الاختيار؛ حقل اسم «أخرى» له معرّفه الخاص (vaccine-other-name)
  const id = `vaccine-${option.code}`
  return (
    <div className="rounded-xl px-3 py-2 ring-1 ring-navy-800/[0.08]">
      <label htmlFor={id} className="flex min-h-9 cursor-pointer items-center gap-3 text-sm font-medium text-navy-800">
        <input id={id} type="checkbox" checked={checked} onChange={(event) => onToggle(event.target.checked)} className="size-4 accent-navy-800" />
        {option.label_ar}
      </label>
      {stored && hasDetails(stored) && (
        <p className={`ps-7 text-xs ${removing ? 'font-medium text-crimson-600' : 'text-navy-800/60'}`}>
          {removing
            ? `عند الحفظ يُزال هذا اللقاح مع ما سُجّل له: ${detailsText(stored)}.`
            : `مسجّل سابقاً: ${detailsText(stored)}. يبقى كما هو عند الحفظ.`}
        </p>
      )}
      {children}
    </div>
  )
}
