import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CircleAlert, GitMerge, LoaderCircle, Lock, RotateCcw, TriangleAlert } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { Card, InlineError, RetryButton, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { formatDay } from '../appointments/dates'
import type { Lookups } from '../lookups/api'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import type { PatientRecord } from '../patients/records/api'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotFound } from '../patients/records/PatientIdentity'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity } from '../patients/workspace/PatientWorkspaceHeader'
import { applyMerge, planMerge, sameValue, type Choice, type MergePlan } from '../visits/visitMerge'
import { createTreatment, fetchTreatment, fetchTreatments, refreshAfterTreatment, treatmentKeys, updateTreatment, type Treatment, type TreatmentAttempt } from './api'
import { TreatmentFormFrame } from './components/TreatmentFormFrame'
import { useTreatmentForm, useTreatmentSections } from './components/treatmentFormHooks'
import { handleWriteError, previousCandidates } from './components/formHelpers'
import { useTreatmentBodies } from './components/TreatmentFormSections'
import {
  emptyTreatmentForm,
  formFromUnits,
  labelForUnit,
  medicationKind,
  toTreatmentPayload,
  treatmentToForm,
  treatmentUnits,
  type TreatmentBody,
  type TreatmentFormValues,
} from './treatmentValues'

/**
 * /patients/:patientId/treatments/new و /patients/:patientId/treatments/:treatmentId/edit
 * المسار يحمل المعرّفات الداخلية فقط، والقيم المدخلة في ذاكرة الصفحة فقط.
 */
export default function TreatmentFormPage() {
  const params = useParams()
  const patientId = parseId(params.patientId)
  const editing = params.treatmentId !== undefined
  const treatmentId = editing ? parseId(params.treatmentId) : null
  usePageTitle(editing ? 'تعديل علاج دوائي' : 'إضافة علاج دوائي')
  const [readDenied, setReadDenied] = useState(false)
  const queryClient = useQueryClient()
  const patient = usePatient(patientId)
  const lookups = useLookups()
  const list = useQuery({ queryKey: treatmentKeys.list(patientId ?? 0), queryFn: () => fetchTreatments(patientId ?? 0), enabled: patientId !== null })
  const treatment = useQuery({
    queryKey: treatmentKeys.one(patientId ?? 0, treatmentId ?? 0),
    queryFn: () => fetchTreatment(patientId ?? 0, treatmentId ?? 0),
    enabled: editing && patientId !== null && treatmentId !== null,
    retry: false,
  })
  const status = (query: { isError: boolean; error: unknown }) => (query.isError ? toApiError(query.error).status : null)
  const forbidden = readDenied || status(patient) === 403 || status(treatment) === 403 || status(list) === 403
  const gone = patientId === null || (editing && treatmentId === null) || status(patient) === 404 || status(treatment) === 404
  const back = patientId === null ? '/patients' : editing && treatmentId !== null ? `/patients/${patientId}/treatments/${treatmentId}` : `/patients/${patientId}/treatments`
  const headingId = 'treatment-form-heading'

  function denyRead() {
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: treatmentKeys.all(patientId) })
  }

  const loading = patient.isPending || lookups.isPending || (editing && treatment.isPending) || (list.isPending && !list.isError)

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={back} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          {editing ? 'العودة إلى تفاصيل العلاج' : 'العودة إلى العلاجات الدوائية'}
        </Link>
        <h1 id={headingId} className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          {editing ? 'تعديل علاج دوائي' : 'إضافة علاج دوائي'}
        </h1>
      </header>
      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على علاجات هذا المريض</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">رفض الخادم العرض، فأُخفي النموذج ولم يُحفظ شيء.</p>
        </Card>
      ) : gone ? (
        editing && status(treatment) === 404 ? (
          <Card className="px-6 py-12 text-center">
            <p className="font-semibold">لم يُعثر على هذا العلاج.</p>
            <p className="mt-1 text-sm text-navy-800/65">ربما حُذف، أو أن الرابط غير صحيح.</p>
          </Card>
        ) : (
          <NotFound />
        )
      ) : patient.isError && !patient.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
        </Card>
      ) : lookups.isError && !lookups.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل القوائم اللازمة للنموذج. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : editing && treatment.isError && !treatment.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل العلاج. ${treatment.error.message}`} onRetry={() => void treatment.refetch()} />
        </Card>
      ) : loading || !patient.data || !lookups.data || (editing && !treatment.data) ? (
        <div role="status" aria-label="جارٍ تحميل بيانات العلاج" className="space-y-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <div
            className="sticky top-0 z-20 -mx-4 mb-3 border-b border-navy-800/[0.06] bg-mist-50/95 px-4 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
            style={{ minHeight: COMPACT_IDENTITY_HEIGHT }}
          >
            <CompactIdentity patient={patient.data} />
          </div>
          {list.isError && (
            <p role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              تعذّر تحميل علاجات المريض الأخرى (لاختيار العلاج السابق في ملف Rituximab). بقية النموذج متاحة.
              <RetryButton onRetry={() => void list.refetch()} />
            </p>
          )}
          {editing && treatment.data ? (
            <TreatmentEditor
              key={`${patient.data.id}:${treatment.data.id}`}
              patient={patient.data}
              lookups={lookups.data}
              initial={treatment.data}
              list={list.data}
              headingId={headingId}
              onReadDenied={denyRead}
            />
          ) : (
            <TreatmentCreator key={patient.data.id} patient={patient.data} lookups={lookups.data} list={list.data} headingId={headingId} />
          )}
        </>
      )}
    </div>
  )
}

/* ───────────── الإضافة ───────────── */

type CreateBanner = { kind: 'error'; title: string; message?: string } | { kind: 'uncertain'; checking: boolean; again: boolean }

const UNCERTAIN_COPY = {
  title: 'حفظ العلاج غير مؤكد.',
  body: 'انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد يكون العلاج حُفظ. النموذج مقفل حتى يتأكد الحفظ. «التحقق وإكمال الحفظ» يرسل العلاج نفسه: إن كان قد حُفظ يعيده الخادم ولا يكرره.',
}

function TreatmentCreator({ patient, lookups, list, headingId }: { patient: PatientRecord; lookups: Lookups; list: Treatment[] | undefined; headingId: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const submitting = useRef(false)
  const attempt = useRef<TreatmentAttempt | null>(null)
  const [banner, setBanner] = useState<CreateBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [saved, setSaved] = useState<{ id: number; replayed: boolean } | null>(null)
  const today = clinicToday()
  const form = useTreatmentForm(emptyTreatmentForm(), { today, medications: lookups.medications })
  const { formRef, sections } = useTreatmentSections(form)
  const bodies = useTreatmentBodies({ control: form.control, lookups, savedMedication: null, medicationLocked: false, previousCandidates: previousCandidates(list, null, null) })
  const mutation = useMutation({ mutationFn: createTreatment, retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const busy = mutation.isPending || (uncertain && banner.checking)
  const { dialog } = useWorkGuard({ page: busy ? 'pending' : uncertain ? 'uncertain' : form.formState.isDirty && saved === null ? 'dirty' : 'clean' })

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/treatments/${saved.id}`, { replace: true, state: { saved: true, replayed: saved.replayed } })
  }, [saved, navigate, patient.id])

  function send(current: TreatmentAttempt, retry: boolean) {
    if (submitting.current) return
    submitting.current = true
    setGeneralErrors([])
    mutation.mutate(current, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: ({ record, replayed }) => {
        attempt.current = null
        queryClient.setQueryData(treatmentKeys.one(patient.id, record.id), record)
        void refreshAfterTreatment(queryClient, patient.id)
        setBanner(null)
        setSaved({ id: record.id, replayed })
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (isUncertain(apiError)) {
          setBanner({ kind: 'uncertain', checking: false, again: retry })
          return
        }
        attempt.current = null
        const handled = handleWriteError(apiError, form, sections.reveal, setGeneralErrors)
        setBanner(handled ?? { kind: 'error', title: `لم يُحفظ العلاج. ${apiError.message}` })
      },
    })
  }

  function submit(values: TreatmentFormValues) {
    if (submitting.current || uncertain) return
    setBanner(null)
    attempt.current = Object.freeze({ key: newAttemptKey(), patientId: patient.id, body: Object.freeze(toTreatmentPayload(values, lookups.medications)) })
    send(attempt.current, false)
  }

  function confirmAttempt() {
    if (!attempt.current) return
    setBanner({ kind: 'uncertain', checking: true, again: false })
    send(attempt.current, true)
  }

  const locked = busy || uncertain || saved !== null
  return (
    <>
      <TreatmentFormFrame
        form={form}
        sections={sections}
        formRef={formRef}
        medications={lookups.medications}
        headingId={headingId}
        bodies={bodies}
        banner={
          <>
            {banner?.kind === 'error' && <ErrorBanner title={banner.title} message={banner.message} />}
            {banner?.kind === 'uncertain' && (
              <UncertainBanner title={UNCERTAIN_COPY.title} body={UNCERTAIN_COPY.body} again={banner.again} checking={banner.checking} action="التحقق وإكمال الحفظ" onAction={confirmAttempt} />
            )}
          </>
        }
        generalErrors={generalErrors}
        locked={locked}
        submit={{ label: 'حفظ العلاج', pendingLabel: 'جارٍ الحفظ…', pending: mutation.isPending, disabled: locked, hint: 'الحفظ يضيف علاجاً إلى سجل المريض، ولا يوقف علاجاً آخر.' }}
        cancel={{ href: `/patients/${patient.id}/treatments`, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'بيانات العلاج التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد يكون العلاج حُفظ. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة، وقد يتكرر إن أُدخل يدوياً. «التحقق وإكمال الحفظ» يحسم الأمر دون تكرار.',
          pending: 'العلاج قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}

/* ───────────── التعديل ───────────── */

type EditBanner =
  | { kind: 'error'; title: string; message?: string; final?: boolean }
  | { kind: 'uncertain'; checking: boolean; failed: boolean }
  | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: Treatment; latestValues: TreatmentFormValues; mine: TreatmentFormValues; plan: MergePlan; units: { mine: Record<string, unknown>; theirs: Record<string, unknown> } }

function TreatmentEditor({
  patient,
  lookups,
  initial,
  list,
  headingId,
  onReadDenied,
}: {
  patient: PatientRecord
  lookups: Lookups
  initial: Treatment
  list: Treatment[] | undefined
  headingId: string
  onReadDenied: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const submitting = useRef(false)
  const sent = useRef<Readonly<TreatmentBody> | null>(null)
  // الأساس: النسخة التي يُعدَّل عليها (بصمتها تُرسل). لا يتغير بتحديث خلفي، بل باعتماد نسخة أحدث صراحة
  const [base, setBase] = useState(() => ({ treatment: initial, values: treatmentToForm(initial) }))
  const [banner, setBanner] = useState<EditBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [confirm, setConfirm] = useState<{ values: TreatmentFormValues; reasons: string[] } | null>(null)
  const [saved, setSaved] = useState(false)
  const today = clinicToday()
  const form = useTreatmentForm(base.values, { today, medications: lookups.medications, selfId: initial.id })
  const { formRef, sections } = useTreatmentSections(form)
  const savedPrevious = base.treatment.rituximab?.previous_treatment_id
    ? { id: base.treatment.rituximab.previous_treatment_id, name: base.treatment.rituximab.previous_treatment_name ?? null }
    : null
  const bodies = useTreatmentBodies({
    control: form.control,
    lookups,
    savedMedication: String(base.treatment.medication_id),
    medicationLocked: base.treatment.medication_locked,
    previousCandidates: previousCandidates(list, initial.id, savedPrevious),
  })
  const mutation = useMutation({ mutationFn: (body: Readonly<TreatmentBody>) => updateTreatment(patient.id, initial.id, body), retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const finalError = banner?.kind === 'error' && banner.final === true
  const busy = mutation.isPending || (uncertain && banner.checking) || banner?.kind === 'fetching-latest'
  const { dialog } = useWorkGuard({ page: mutation.isPending ? 'pending' : uncertain ? 'uncertain' : (form.formState.isDirty || conflict) && !saved ? 'dirty' : 'clean' })
  const medications = lookups.medications

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/treatments/${initial.id}`, { replace: true, state: { saved: true, edited: true } })
  }, [saved, navigate, patient.id, initial.id])

  function succeed(updated: Treatment) {
    sent.current = null
    queryClient.setQueryData(treatmentKeys.one(patient.id, updated.id), updated)
    void refreshAfterTreatment(queryClient, patient.id)
    setBanner(null)
    setSaved(true)
  }

  function review(fresh: Treatment, mine: TreatmentFormValues) {
    const latestValues = treatmentToForm(fresh)
    const units = { mine: treatmentUnits(mine), theirs: treatmentUnits(latestValues) }
    setConflict({ latest: fresh, latestValues, mine, plan: planMerge(treatmentUnits(base.values), units.mine, units.theirs), units })
    setChoices({})
    setBanner(null)
  }

  /** 409 treatment_changed: النموذج يبقى، وتُجلب أحدث نسخة لعرض ما تغيّر والاختيار. لا حفظ تلقائي */
  async function loadLatest(mine: TreatmentFormValues) {
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      review(await fetchTreatment(patient.id, initial.id), mine)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) setBanner({ kind: 'error', final: true, title: 'حُذف هذا العلاج من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
      else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      } else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  function send(values: TreatmentFormValues) {
    if (submitting.current) return
    submitting.current = true
    setGeneralErrors([])
    setBanner(null)
    const body = Object.freeze(toTreatmentPayload(values, medications, base.treatment.revision))
    sent.current = body
    mutation.mutate(body, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: succeed,
      onError: (error) => {
        const apiError = toApiError(error)
        if (isUncertain(apiError)) {
          setBanner({ kind: 'uncertain', checking: false, failed: false })
          return
        }
        sent.current = null
        if (apiError.kind === 'conflict' && apiError.reason === 'treatment_changed') {
          void loadLatest(values)
          return
        }
        if (apiError.kind === 'forbidden') {
          // رفض الكتابة وحدها: القيم تبقى لمن يحق له قراءتها. تُعاد قراءة العلاج، فإن رُفضت القراءة أيضاً أُخفيت الصفحة
          setBanner({ kind: 'error', final: true, title: 'لم تُحفظ التعديلات: حسابك لا يملك صلاحية تعديل العلاجات.' })
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.one(patient.id, initial.id) })
          return
        }
        if (apiError.status === 404) {
          setBanner({ kind: 'error', final: true, title: 'حُذف هذا العلاج من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
          return
        }
        const handled = handleWriteError(apiError, form, sections.reveal, setGeneralErrors)
        setBanner(handled ?? { kind: 'error', title: `لم تُحفظ التعديلات. ${apiError.message}` })
      },
    })
  }

  function submit(values: TreatmentFormValues) {
    if (submitting.current || uncertain || conflict || finalError || !form.formState.isDirty) return
    const reasons: string[] = []
    if (values.medication_id !== base.values.medication_id || (medicationKind(medications, values.medication_id) === 'other' && values.medication_other.trim() !== base.values.medication_other.trim())) {
      reasons.push(
        'تغيير الدواء يصحّح خطأ إدخال في هذا السجل نفسه، ويبقى تاريخ بدئه وبقية قيمه. إن كان المريض قد انتقل فعلاً إلى دواء آخر فاستخدم «تبديل العلاج» من صفحة العلاج، ليبقى العلاج السابق في السجل.',
      )
    }
    if (base.treatment.rituximab && medicationKind(medications, values.medication_id) !== 'rituximab') reasons.push('سيُحذف ملف Rituximab المحفوظ لهذا العلاج.')
    if (base.values.is_current === 'false' && values.is_current === 'true' && (base.values.stop_date || base.values.stop_reason))
      reasons.push('جعل العلاج حالياً يحذف تاريخ الإيقاف وسببه المحفوظين.')
    if (reasons.length) {
      setConfirm({ values, reasons })
      return
    }
    send(values)
  }

  /** بعد نتيجة غير مؤكدة: GET فقط، ونقارن المحفوظ بما أُرسل. تغيير من مستخدم آخر ليس دليلاً على نجاح التعديل */
  async function verify() {
    const body = sent.current
    if (!body) return
    setBanner({ kind: 'uncertain', checking: true, failed: false })
    try {
      const fresh = await fetchTreatment(patient.id, initial.id)
      if (fresh.revision === base.treatment.revision) {
        sent.current = null
        setBanner({ kind: 'error', title: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      if (sameValue({ ...body, revision: null }, { ...toTreatmentPayload(treatmentToForm(fresh), medications), revision: null })) {
        succeed(fresh)
        return
      }
      sent.current = null
      review(fresh, form.getValues())
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        sent.current = null
        setBanner({ kind: 'error', final: true, title: 'حُذف هذا العلاج من مكان آخر، فلم تُحفظ تعديلاتك.' })
      } else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      } else setBanner({ kind: 'uncertain', checking: false, failed: true })
    }
  }

  function adoptLatest() {
    if (!conflict) return
    setBase({ treatment: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    setConflict(null)
    toast.info('عُرضت النسخة المحفوظة الآن. لم يُحفظ شيء.')
  }

  /** «إبقاء تعديلاتي على النسخة الأحدث»: ما لم تلمسه من الأحدث، وما عدّلته يبقى، والمتعارض كما اخترت. لا حفظ تلقائي */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.units.mine, conflict.units.theirs, conflict.plan, choices)
    if (!merged) return
    setBase({ treatment: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    form.reset(formFromUnits(merged), { keepDefaultValues: true })
    setConflict(null)
    toast.info('دُمجت تعديلاتك مع النسخة الأحدث. راجعها ثم احفظ.')
  }

  const describe = (key: string, units: Record<string, unknown>) => describeUnit(key, units[key], label, medications)
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choices[key] === undefined).length : 0
  const locked = busy || uncertain || saved || conflict !== null || finalError

  const banners: ReactNode = (
    <>
      {base.treatment.revision !== initial.revision && !conflict && (
        <p role="status" className="rounded-xl bg-myelin-500/[0.07] px-4 py-2.5 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          النموذج الآن على النسخة المحفوظة الأحدث. الحفظ يرسل بصمتها.
        </p>
      )}
      {banner?.kind === 'error' && <ErrorBanner title={banner.title} message={banner.message} />}
      {banner?.kind === 'fetching-latest' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          {banner.failed ? (
            <>
              <p className="flex-1">عُدّل هذا العلاج من محطة أخرى، وتعذّر تحميل النسخة الأحدث لمراجعتها. بياناتك كما هي في النموذج.</p>
              <RetryButton onRetry={() => void loadLatest(form.getValues())}>إعادة تحميل النسخة الأحدث</RetryButton>
            </>
          ) : (
            <p className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              عُدّل هذا العلاج من محطة أخرى. جارٍ تحميل النسخة الأحدث للمراجعة…
            </p>
          )}
        </div>
      )}
      {banner?.kind === 'uncertain' && (
        <UncertainBanner
          title="حفظ التعديلات غير مؤكد."
          body="انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال. «التحقق من النتيجة» يقرأ العلاج من الخادم فقط ولا يعيد الإرسال."
          again={banner.failed}
          checking={banner.checking}
          action="التحقق من النتيجة"
          onAction={() => void verify()}
        />
      )}
      {confirm && (
        <section role="alertdialog" aria-labelledby="treatment-confirm-title" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
          <h2 id="treatment-confirm-title" className="font-semibold text-[#6b480c]">
            قبل حفظ التعديلات
          </h2>
          <ul className="list-disc space-y-1 ps-5">
            {confirm.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700"
              onClick={() => {
                const values = confirm.values
                setConfirm(null)
                send(values)
              }}
            >
              نعم، احفظ التعديلات
            </button>
            <button type="button" className="inline-flex min-h-11 items-center rounded-xl px-4 font-medium hover:bg-navy-800/5" onClick={() => setConfirm(null)}>
              تراجع
            </button>
          </div>
        </section>
      )}
      {conflict && (
        <section aria-labelledby="conflict-title" aria-live="assertive" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
          <h2 id="conflict-title" className="flex items-center gap-2 font-semibold text-[#6b480c]">
            <GitMerge className="size-4" aria-hidden="true" />
            عُدّل هذا العلاج من محطة أخرى بعد أن فتحته، فلم يُحفظ شيء من تعديلاتك.
          </h2>
          {!conflict.latest.is_current && base.treatment.is_current && <p className="font-medium">أصبح العلاج موقوفاً من محطة أخرى. لا يُعاد تفعيله إلا باختيارك الصريح.</p>}
          {conflict.plan.fromTheirs.length > 0 && (
            <div>
              <p className="font-medium">غيّره غيرك (يؤخذ من الأحدث):</p>
              <ul className="list-disc ps-5">
                {conflict.plan.fromTheirs.map((key) => (
                  <li key={key}>
                    {labelForUnit(key)}: {describe(key, conflict.units.theirs)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.fromMine.length > 0 && (
            <div>
              <p className="font-medium">عدّلته أنت (يبقى تعديلك):</p>
              <ul className="list-disc ps-5">
                {conflict.plan.fromMine.map((key) => (
                  <li key={key}>{labelForUnit(key)}</li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.conflicts.length > 0 && (
            <div className="space-y-2">
              <p className="font-medium">عدّلتماه كلاكما بقيمتين مختلفتين: اختر واحدة.</p>
              {conflict.plan.conflicts.map((key) => (
                <fieldset key={key} className="rounded-xl p-3 ring-1 ring-navy-800/10">
                  <legend className="px-1 font-medium">{labelForUnit(key)}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(['mine', 'theirs'] as const).map((side) => (
                      <label key={side} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg p-2 ring-1 ring-navy-800/10 has-checked:ring-myelin-500">
                        <input
                          type="radio"
                          name={`conflict-${key}`}
                          checked={choices[key] === side}
                          onChange={() => setChoices((current) => ({ ...current, [key]: side }))}
                          className="mt-1 size-4 accent-myelin-500"
                        />
                        <span>
                          <span className="block text-xs text-navy-800/60">{side === 'mine' ? 'تعديلك' : 'المحفوظ الآن'}</span>
                          <span className="block text-navy-800">{describe(key, conflict.units[side])}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={unresolved > 0}
              onClick={keepMine}
              className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              إبقاء تعديلاتي على النسخة الأحدث
            </button>
            <button type="button" onClick={adoptLatest} className="inline-flex min-h-11 items-center rounded-xl px-4 font-medium ring-1 ring-navy-800/15 hover:bg-navy-800/5">
              اعتماد النسخة الأحدث
            </button>
            {unresolved > 0 && <p className="self-center text-xs text-navy-800/60">بقي {unresolved} اختيار قبل الدمج.</p>}
          </div>
        </section>
      )}
    </>
  )

  return (
    <>
      <TreatmentFormFrame
        form={form}
        sections={sections}
        formRef={formRef}
        medications={medications}
        headingId={headingId}
        bodies={bodies}
        banner={banners}
        generalErrors={generalErrors}
        locked={locked || confirm !== null}
        submit={{
          label: 'حفظ التعديلات',
          pendingLabel: 'جارٍ الحفظ…',
          pending: mutation.isPending,
          disabled: locked || confirm !== null || !form.formState.isDirty,
          hint: form.formState.isDirty ? 'الحفظ يرسل العلاج كاملاً ببصمة النسخة التي فتحتها.' : 'لا تعديلات بعد.',
        }}
        cancel={{ href: `/patients/${patient.id}/treatments/${initial.id}`, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'تعديلات العلاج لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون التعديلات حُفظت. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة. «التحقق من النتيجة» يحسم الأمر دون إعادة إرسال.',
          pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}

/** وصف وحدة دمج للمراجعة: قيم كما سُجّلت، بأسمائها العربية */
function describeUnit(key: string, value: unknown, label: ReturnType<typeof useLookupLabel>, medications: Lookups['medications']): string {
  if (key === 'medication') {
    const unit = value as Pick<TreatmentFormValues, 'medication_id' | 'medication_other' | 'rituximab'>
    const medication = medications.find((item) => String(item.id) === unit.medication_id)
    const name = medicationKind(medications, unit.medication_id) === 'other' ? unit.medication_other || 'دواء آخر' : (medication?.name_en ?? '—')
    return medicationKind(medications, unit.medication_id) === 'rituximab'
      ? `${name} (المرض المستهدف: ${label('rituximab_target', unit.rituximab.target_disease) ?? '—'}، الوزن: ${unit.rituximab.weight_at_start_kg || '—'})`
      : name
  }
  if (key === 'status') {
    const unit = value as Pick<TreatmentFormValues, 'is_current' | 'stop_date' | 'stop_reason' | 'switch_type'>
    if (unit.is_current === 'true') return 'علاج حالي'
    return ['علاج سابق', unit.stop_date ? `أُوقف ${formatDay(unit.stop_date)}` : null, label('stop_reason', unit.stop_reason), label('switch_type', unit.switch_type)].filter(Boolean).join(' · ')
  }
  const text = typeof value === 'string' ? value : ''
  if (text === '') return 'لم يُسجَّل'
  const categories: Record<string, string> = {
    drug_source: 'drug_source',
    start_reason: 'start_reason',
    gd_lesions_before: 'no_yes_unavailable',
    adherence: 'adherence',
    effectiveness: 'effectiveness',
    main_side_effect: 'main_side_effect',
  }
  if (categories[key]) return label(categories[key], text) ?? text
  if (key === 'start_date') return formatDay(text)
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

export function ErrorBanner({ title, message }: { title: string; message?: string }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
      <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-semibold">{title}</p>
        {message && <p>{message}</p>}
      </div>
    </div>
  )
}

export function UncertainBanner({ title, body, again, checking, action, onAction }: { title: string; body: string; again: boolean; checking: boolean; action: string; onAction: () => void }) {
  return (
    <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="space-y-1 leading-relaxed">
          <p className="font-semibold">{title}</p>
          <p>{body}</p>
          {again && <p className="font-medium">ما زال الاتصال متعذراً، والنتيجة ما زالت غير مؤكدة. أعد المحاولة بعد قليل.</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={onAction}
        disabled={checking}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
      >
        {checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
        {checking ? 'جارٍ التحقق…' : action}
      </button>
    </div>
  )
}
