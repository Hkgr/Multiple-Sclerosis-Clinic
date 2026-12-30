import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, Pencil, RotateCcw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { toApiError, type ApiError } from '../../lib/apiError'
import type { Work } from '../../lib/useWorkGuard'
import { lookupOptions, useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain } from '../patients/api'
import { fetchPatient, recordKeys, type PatientRecord } from '../patients/records/api'
import { Panel } from '../patients/records/PatientSheet'
import { refreshPatient } from '../patients/workspace/api'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { isStatusChanged, saveReproductiveStatus } from './api'
import { PREGNANT, statusAfterConflict } from './pregnancyValues'

type Seen = { status: string | null; revision: string }
type Banner =
  | { kind: 'error'; message: string }
  | { kind: 'uncertain'; checking: boolean }
  | { kind: 'changed'; latest: string | null; mine: string | null }
  | { kind: 'fetching' }

/**
 * أولاً: الحالة الإنجابية الحالية، تُعدَّل وحدها دون نموذج المريضة كله، وبالبصمة التي رآها المستخدم.
 * لا تتغير تلقائياً من سجل الحمل: انتهاء حمل والحالة «حمل حالي» يطلب مراجعتها فقط.
 */
export function ReproductiveStatus({
  patient,
  canEdit,
  reviewRequested,
  onReviewDone,
  onWorkChange,
}: {
  patient: PatientRecord
  canEdit: boolean
  reviewRequested: boolean
  onReviewDone: () => void
  onWorkChange: (work: Work) => void
}) {
  const queryClient = useQueryClient()
  const label = useLookupLabel()
  const lookups = useLookups()
  const options = lookupOptions(lookups.data, 'reproductive_status')
  const [editing, setEditing] = useState(false)
  const [seen, setSeen] = useState<Seen>({ status: patient.reproductive_status ?? null, revision: patient.reproductive_revision })
  const [choice, setChoice] = useState<string | null>(patient.reproductive_status ?? null)
  const [banner, setBanner] = useState<Banner | null>(null)
  const sending = useRef(false)
  // ما أُرسل في آخر محاولة، للتحقق بعد نتيجة غير مؤكدة
  const sent = useRef<Seen | null>(null)
  // جلسة التعديل الحالية: تتغير عند الفتح والإلغاء، فرد قراءة يخص جلسة سابقة يُتجاهل
  const session = useRef(0)
  const firstChoice = useRef<HTMLInputElement>(null)
  const mutation = useMutation({ retry: false, mutationFn: ({ status, revision }: Seen) => saveReproductiveStatus(patient.id, status, revision) })

  const name = (status: string | null) => (status ? (label('reproductive_status', status) ?? status) : 'غير مسجّلة')
  const uncertain = banner?.kind === 'uncertain'
  const fetching = banner?.kind === 'fetching'
  const dirty = editing && (choice !== seen.status || banner?.kind === 'changed')
  const work: Work = mutation.isPending || (uncertain && banner.checking) ? 'pending' : uncertain ? 'uncertain' : dirty ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  function open() {
    session.current += 1
    sent.current = null
    // يبدأ من الحالة كما هي الآن في ملف المريضة وبصمتها
    setSeen({ status: patient.reproductive_status ?? null, revision: patient.reproductive_revision })
    setChoice(patient.reproductive_status ?? null)
    setBanner(null)
    setEditing(true)
    onReviewDone()
    requestAnimationFrame(() => firstChoice.current?.focus())
  }

  function done(status: string | null, revision: string, message: string) {
    sent.current = null
    queryClient.setQueryData<PatientRecord>(recordKeys.patient(patient.id), (old) => (old ? { ...old, reproductive_status: status, reproductive_revision: revision } : old))
    void refreshPatient(queryClient, patient.id)
    setBanner(null)
    setEditing(false)
    toast.success(message)
  }

  /** 409 أو تحقق بعد انقطاع: الحالة المحفوظة الآن تصبح الأساس، واختيار المستخدم يبقى ظاهراً ليقرر من جديد */
  function showLatest(latest: PatientRecord, mine: string | null) {
    sent.current = null
    if (statusAfterConflict(mine, latest.reproductive_status ?? null) === 'already-saved') {
      done(latest.reproductive_status ?? null, latest.reproductive_revision, 'الحالة الإنجابية المحفوظة هي اختيارك نفسه.')
      return
    }
    queryClient.setQueryData(recordKeys.patient(patient.id), latest)
    setSeen({ status: latest.reproductive_status ?? null, revision: latest.reproductive_revision })
    setBanner({ kind: 'changed', latest: latest.reproductive_status ?? null, mine })
  }

  /**
   * رُفضت إعادة قراءة ملف المريضة (403): لا يبقى معروضاً ما لا يحق له. يُفرَّغ الملف من الكاش ويُعاد طلبه،
   * فتعرض الصفحة رفضه بدل البيانات المخزنة.
   */
  function readDenied() {
    sent.current = null
    setBanner(null)
    setEditing(false)
    void queryClient.resetQueries({ queryKey: recordKeys.patient(patient.id), exact: true })
  }

  async function loadLatest(mine: string | null) {
    const current = session.current
    setBanner({ kind: 'fetching' })
    try {
      const latest = await fetchPatient(patient.id)
      if (current !== session.current) return
      showLatest(latest, mine)
    } catch (error) {
      if (current !== session.current) return
      if (toApiError(error).status === 403) {
        readDenied()
        return
      }
      setBanner({ kind: 'error', message: 'عدّل مستخدم آخر الحالة الإنجابية بعد أن فتحتها، فلم يُحفظ اختيارك، وتعذّر جلب الحالة الحالية. أعد المحاولة.' })
    }
  }

  function failed(error: ApiError, mine: string | null) {
    if (isUncertain(error)) {
      setBanner({ kind: 'uncertain', checking: false })
      return
    }
    sent.current = null
    if (isStatusChanged(error)) void loadLatest(mine)
    else if (error.status === 403) setBanner({ kind: 'error', message: 'لا تملك صلاحية تعديل الحالة الإنجابية، فلم يُحفظ شيء.' })
    else if (error.kind === 'validation') setBanner({ kind: 'error', message: 'لم تُحفظ الحالة الإنجابية: القيمة غير مقبولة.' })
    else if (error.kind === 'unauthenticated') setBanner({ kind: 'error', message: 'انتهت الجلسة، فلم تُحفظ الحالة الإنجابية. سجّل الدخول ثم أعد المحاولة.' })
    else setBanner({ kind: 'error', message: `لم تُحفظ الحالة الإنجابية. ${error.message}` })
  }

  function save() {
    if (sending.current || uncertain || fetching) return
    sending.current = true
    const attempt = { status: choice, revision: seen.revision }
    sent.current = attempt
    setBanner(null)
    mutation.mutate(attempt, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: (saved) => done(saved.reproductive_status, saved.reproductive_revision, 'حُفظت الحالة الإنجابية.'),
      onError: (error) => failed(toApiError(error), attempt.status),
    })
  }

  /** بعد نتيجة غير مؤكدة: قراءة فقط. البصمة لم تتغير = لم يُحفظ؛ تغيّرت = إما حُفظ اختياره، أو عدّلها غيره */
  async function verify() {
    const attempt = sent.current
    if (!attempt) return
    const current = session.current
    setBanner({ kind: 'uncertain', checking: true })
    try {
      const latest = await fetchPatient(patient.id)
      if (current !== session.current) return
      if (latest.reproductive_revision === attempt.revision) {
        sent.current = null
        setBanner({ kind: 'error', message: 'تبيّن بعد التحقق أن الحالة لم تُحفظ. اختيارك كما هو، ويمكنك الحفظ مجدداً.' })
        return
      }
      showLatest(latest, attempt.status)
    } catch (error) {
      if (current !== session.current) return
      if (toApiError(error).status === 403) readDenied()
      else setBanner({ kind: 'uncertain', checking: false })
    }
  }

  const reviewing = reviewRequested && (patient.reproductive_status ?? null) === PREGNANT && !editing

  return (
    <Panel
      title="الحالة الإنجابية الحالية"
      actions={
        canEdit &&
        !editing && (
          <button type="button" className={smallAction} onClick={open}>
            <Pencil className="size-4" aria-hidden="true" />
            تعديل الحالة
          </button>
        )
      }
    >
      {reviewing && (
        <div role="alert" className="mb-4 flex flex-wrap items-start gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="font-semibold">سُجّل انتهاء حمل، والحالة الإنجابية ما زالت «{name(PREGNANT)}». راجعها.</p>
            <p>لا تتغير الحالة تلقائياً.</p>
            <div className="flex flex-wrap gap-2">
              {canEdit && (
                <button type="button" className={smallAction} onClick={open}>
                  مراجعة الحالة
                </button>
              )}
              <button type="button" className={smallAction} onClick={onReviewDone}>
                إبقاؤها كما هي
              </button>
            </div>
          </div>
        </div>
      )}

      {!editing ? (
        <p className="text-sm">
          <span className="text-navy-800/65">الحالة: </span>
          <span className={`font-semibold ${(patient.reproductive_status ?? null) === PREGNANT ? 'text-crimson-600' : 'text-navy-800'}`}>{name(patient.reproductive_status ?? null)}</span>
        </p>
      ) : (
        <form
          noValidate
          aria-label="تعديل الحالة الإنجابية"
          onSubmit={(event) => {
            event.preventDefault()
            save()
          }}
          className="space-y-4"
        >
          {banner?.kind === 'error' && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {banner.message}
            </p>
          )}
          {banner?.kind === 'changed' && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              عدّل مستخدم آخر الحالة الإنجابية إلى «{name(banner.latest)}» بعد أن فتحتها، فلم يُحفظ اختيارك «{name(banner.mine)}». راجع الاختيار ثم احفظ، أو ألغِ لإبقاء
              الحالة المحفوظة.
            </p>
          )}
          {fetching && (
            <p role="status" className="flex items-center gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              عدّل مستخدم آخر الحالة الإنجابية بعد أن فتحتها، فلم يُحفظ اختيارك. جارٍ جلب الحالة المحفوظة الآن…
            </p>
          )}
          {uncertain && (
            <div role="alert" className="space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <p className="font-semibold">لم يتأكد حفظ الحالة الإنجابية.</p>
              <p>انقطع الاتصال أو تعذّرت قراءة رد الخادم. «التحقق من النتيجة» يقرأ الحالة المحفوظة دون إعادة إرسال.</p>
              <button type="button" className={smallAction} disabled={banner.checking} onClick={() => void verify()}>
                {banner.checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
                التحقق من النتيجة
              </button>
            </div>
          )}
          <fieldset disabled={mutation.isPending || uncertain}>
            <legend className="mb-2 text-sm font-medium text-navy-800/75">الحالة الإنجابية</legend>
            <div className="flex flex-wrap gap-2">
              {[...options.map((option) => ({ code: option.code as string | null, text: option.label_ar })), { code: null, text: 'غير مسجّلة' }].map((option, index) => (
                <label
                  key={option.code ?? 'none'}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 text-sm has-[:checked]:border-myelin-500 has-[:checked]:bg-myelin-500/[0.07] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-myelin-500"
                >
                  <input
                    ref={index === 0 ? firstChoice : undefined}
                    type="radio"
                    name="reproductive_status"
                    className="size-4 accent-myelin-600"
                    checked={choice === option.code}
                    onChange={() => setChoice(option.code)}
                  />
                  {option.text}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryAction} disabled={mutation.isPending || uncertain || fetching || (choice === seen.status && banner?.kind !== 'changed')}>
              {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              حفظ الحالة
            </button>
            <button
              type="button"
              className={quietAction}
              disabled={mutation.isPending || uncertain}
              onClick={() => {
                session.current += 1
                sent.current = null
                setEditing(false)
                setBanner(null)
              }}
            >
              إلغاء
            </button>
          </div>
        </form>
      )}
    </Panel>
  )
}
