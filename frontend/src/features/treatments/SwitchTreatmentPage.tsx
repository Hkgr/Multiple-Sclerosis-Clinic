import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, CircleCheck, LoaderCircle, Lock } from 'lucide-react'
import { flushSync } from 'react-dom'
import { useWatch } from 'react-hook-form'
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
import { sameValue } from '../visits/visitMerge'
import { createTreatment, fetchTreatment, fetchTreatments, refreshAfterTreatment, treatmentKeys, updateTreatment, type Treatment, type TreatmentAttempt } from './api'
import { handleWriteError, previousCandidates } from './components/formHelpers'
import { StopFields } from './components/StopFields'
import { TreatmentFormFrame } from './components/TreatmentFormFrame'
import { useTreatmentForm, useTreatmentSections } from './components/treatmentFormHooks'
import { useTreatmentBodies } from './components/TreatmentFormSections'
import { ErrorBanner, UncertainBanner } from './TreatmentFormPage'
import {
  currentDuplicate,
  emptyTreatmentForm,
  medicationKind,
  stopPayload,
  toTreatmentPayload,
  treatmentToForm,
  validateStop,
  validateTreatment,
  type StopValues,
  type TreatmentBody,
  type TreatmentFormValues,
} from './treatmentValues'

/**
 * /patients/:patientId/treatments/:treatmentId/switch: تبديل علاج حالي على ثلاث خطوات (إيقاف، علاج جديد، مراجعة).
 * التنفيذ طلبان: PUT يوقف السجل القديم نفسه، ثم POST يضيف الجديد. لا قاعدة طبية ولا اختيار للدواء نيابة عن الطبيب.
 */
export default function SwitchTreatmentPage() {
  usePageTitle('تبديل علاج دوائي')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const treatmentId = parseId(params.treatmentId)
  const queryClient = useQueryClient()
  // كل حالة الصفحة لمسار واحد (مريض + علاج): إن تغيّر المسار والمكوّن محمّل لا يبقى شيء من المسار السابق
  const route = `${patientId ?? '-'}:${treatmentId ?? '-'}`
  const [deniedFor, setDeniedFor] = useState<string | null>(null)
  const readDenied = deniedFor === route
  // العلاج كما فُتح في هذا المسار: بصمته مجمّدة، ولا تُستبدل الصفحة بعد إيقافه في الخطوة الأولى ولا بالتحديث الخلفي
  const [openedFor, setOpenedFor] = useState<{ route: string; treatment: Treatment } | null>(null)
  const opened = openedFor?.route === route ? openedFor.treatment : null
  const patient = usePatient(patientId)
  const lookups = useLookups()
  const list = useQuery({ queryKey: treatmentKeys.list(patientId ?? 0), queryFn: () => fetchTreatments(patientId ?? 0), enabled: patientId !== null })
  const treatment = useQuery({
    queryKey: treatmentKeys.one(patientId ?? 0, treatmentId ?? 0),
    queryFn: () => fetchTreatment(patientId ?? 0, treatmentId ?? 0),
    enabled: patientId !== null && treatmentId !== null,
    retry: false,
  })
  if (opened === null && treatment.data && treatment.data.id === treatmentId) setOpenedFor({ route, treatment: treatment.data })

  const status = (query: { isError: boolean; error: unknown }) => (query.isError ? toApiError(query.error).status : null)
  const forbidden = readDenied || status(patient) === 403 || status(treatment) === 403 || status(list) === 403
  const gone = patientId === null || treatmentId === null || status(patient) === 404 || (opened === null && status(treatment) === 404)
  const back = patientId !== null && treatmentId !== null ? `/patients/${patientId}/treatments/${treatmentId}` : '/patients'
  const headingId = 'treatment-switch-heading'

  function denyRead() {
    setDeniedFor(route)
    if (patientId !== null) queryClient.removeQueries({ queryKey: treatmentKeys.all(patientId) })
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={back} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          العودة إلى تفاصيل العلاج
        </Link>
        <h1 id={headingId} className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          تبديل علاج دوائي
        </h1>
      </header>
      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على علاجات هذا المريض</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">رفض الخادم العرض، فأُخفيت البيانات.</p>
        </Card>
      ) : gone ? (
        status(treatment) === 404 ? (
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
          <InlineError message={`تعذّر تحميل القوائم اللازمة. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : treatment.isError && !opened ? (
        <Card>
          <InlineError message={`تعذّر تحميل العلاج. ${treatment.error.message}`} onRetry={() => void treatment.refetch()} />
        </Card>
      ) : !patient.data || patient.data.id !== patientId || !lookups.data || !opened ? (
        <div role="status" aria-label="جارٍ تحميل بيانات العلاج" className="space-y-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : !opened.is_current ? (
        <Card className="space-y-3 px-6 py-10 text-center">
          <p className="font-semibold">هذا العلاج ليس علاجاً حالياً، فلا يُبدَّل.</p>
          <p className="text-sm text-navy-800/65">لإضافة علاج جديد استخدم «إضافة علاج» من قائمة العلاجات.</p>
          <Link to={`/patients/${patientId}/treatments`} className="inline-flex min-h-11 items-center font-semibold text-myelin-600 underline underline-offset-4">
            العلاجات الدوائية
          </Link>
        </Card>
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
              تعذّر تحميل علاجات المريض الأخرى (لاختيار العلاج السابق في ملف Rituximab). بقية الخطوات متاحة، والتنفيذ يعيد قراءتها للتحقق من التكرار قبل أي إرسال.
              <RetryButton onRetry={() => void list.refetch()} />
            </p>
          )}
          <TreatmentSwitcher key={route} patient={patient.data} lookups={lookups.data} old={opened} list={list.data} headingId={headingId} onReadDenied={denyRead} />
        </>
      )}
    </div>
  )
}

type Step = 'stop' | 'new' | 'review'
type Phase =
  | { kind: 'idle' }
  | { kind: 'stop-uncertain'; checking: boolean; again: boolean }
  /** final: لا تُعاد المحاولة من هذه الصفحة (تغيّر العلاج أو حُذف أو رُفضت الصلاحية) */
  | { kind: 'stop-failed'; title: string; message?: string; final: boolean }
  | { kind: 'create-uncertain'; checking: boolean; again: boolean }
  | { kind: 'create-failed'; title: string; message?: string }

const STEPS: { id: Step; title: string }[] = [
  { id: 'stop', title: 'إيقاف العلاج الحالي' },
  { id: 'new', title: 'العلاج الجديد' },
  { id: 'review', title: 'المراجعة والتنفيذ' },
]

type SwitcherProps = { patient: PatientRecord; lookups: Lookups; old: Treatment; list: Treatment[] | undefined; headingId: string; onReadDenied: () => void }

function TreatmentSwitcher({ patient, lookups, old, list, headingId, onReadDenied }: SwitcherProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const today = clinicToday()
  const [step, setStep] = useState<Step>('stop')
  const [stopValues, setStopValues] = useState<StopValues>(() => ({ stop_date: '', stop_reason: '', switch_type: '', notes: old.notes ?? '' }))
  const [stopErrors, setStopErrors] = useState<Partial<Record<keyof StopValues, string>>>({})
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [stopped, setStopped] = useState<Treatment | null>(null)
  const [created, setCreated] = useState<{ id: number; replayed: boolean } | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  // تسلسل واحد لكل نقرة: التحقق المسبق ثم الإيقاف ثم الإضافة، والنقرة التالية لا تبدأ قبل انتهائه
  const busy = useRef(false)
  // لا يبدأ طلب جديد بعد مغادرة الصفحة أو تغيّر مسارها (ما أُرسل يكمل، وما بعده لا يُرسل)
  const alive = useRef(true)
  const [checkingList, setCheckingList] = useState(false)
  const sentStop = useRef<TreatmentBody | null>(null)
  const attempt = useRef<TreatmentAttempt | null>(null)
  const suggested = useRef(false)
  const form = useTreatmentForm(emptyTreatmentForm({ is_current: 'true' }), { today, medications: lookups.medications })
  const { formRef, sections } = useTreatmentSections(form)
  const bodies = useTreatmentBodies({ control: form.control, lookups, savedMedication: null, medicationLocked: false, previousCandidates: previousCandidates(list, null, null), fixedCurrent: true })
  const medicationId = useWatch({ control: form.control, name: 'medication_id' })
  const newKind = medicationKind(lookups.medications, medicationId)
  const stopMutation = useMutation({ retry: false, mutationFn: (body: TreatmentBody) => updateTreatment(patient.id, old.id, body) })
  const createMutation = useMutation({ retry: false, mutationFn: createTreatment })
  const pending = checkingList || stopMutation.isPending || createMutation.isPending || ((phase.kind === 'stop-uncertain' || phase.kind === 'create-uncertain') && phase.checking)
  const uncertain = phase.kind === 'stop-uncertain' || phase.kind === 'create-uncertain'
  const finalFailure = phase.kind === 'stop-failed' && phase.final
  const touched = stopped !== null || form.formState.isDirty || stopValues.stop_date !== '' || stopValues.stop_reason !== '' || stopValues.switch_type !== '' || stopValues.notes !== (old.notes ?? '')
  const { dialog } = useWorkGuard({ page: pending ? 'pending' : uncertain ? 'uncertain' : created === null && touched && !finalFailure ? 'dirty' : 'clean' })

  // اقتراح العلاج الموقوف «علاجاً سابقاً» لملف Rituximab، مرة واحدة، والطبيب يغيّره أو يمحوه
  useEffect(() => {
    if (newKind !== 'rituximab' || suggested.current) return
    suggested.current = true
    if (form.getValues('rituximab.previous_treatment_id') === '') form.setValue('rituximab.previous_treatment_id', String(old.id), { shouldDirty: true })
  }, [newKind, form, old.id])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (created) void navigate(`/patients/${patient.id}/treatments/${created.id}`, { replace: true, state: { saved: true, switched: true, replayed: created.replayed } })
  }, [created, navigate, patient.id])

  const newValues = (): TreatmentFormValues => ({ ...form.getValues(), is_current: 'true', stop_date: '', stop_reason: '', switch_type: '' })

  function toNew() {
    const errors = validateStop(stopValues, old.start_date ?? null, today)
    setStopErrors(errors)
    if (Object.keys(errors).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-switch-stop] [aria-invalid="true"]')?.focus())
      return
    }
    setStep('new')
  }

  function markStopped(record: Treatment) {
    sentStop.current = null
    setStopped(record)
    queryClient.setQueryData(treatmentKeys.one(patient.id, record.id), record)
    void refreshAfterTreatment(queryClient, patient.id)
  }

  /** نقرة التنفيذ أو التحقق: لا تبدأ إن كان تسلسل سابق جارياً */
  function run() {
    if (busy.current || pending || finalFailure || created) return
    busy.current = true
    void execute().finally(() => {
      busy.current = false
    })
  }

  /** الطلبان بالترتيب. الثاني لا يبدأ إلا بعد تأكد الأول، والأول لا يُعاد بعد نجاحه */
  async function execute() {
    if (phase.kind === 'stop-uncertain') return verifyStop()
    if (phase.kind === 'create-uncertain') return create(true)
    const stopCheck = stopped ? {} : validateStop(stopValues, old.start_date ?? null, today)
    if (Object.keys(stopCheck).length) {
      setStopErrors(stopCheck)
      setStep('stop')
      return
    }
    if (Object.keys(validateTreatment(newValues(), { today, medications: lookups.medications })).length) {
      flushSync(() => setStep('new'))
      void form.trigger().then(() => sections.reveal(Object.keys(validateTreatment(newValues(), { today, medications: lookups.medications }))))
      return
    }
    if (stopped) return create(false)
    if (!(await noCurrentDuplicate()) || !alive.current) return
    if (await stop()) await create(false)
  }

  /**
   * قبل الإيقاف: قراءة حديثة لعلاجات المريض (لا ما في الذاكرة)، فإن كان الدواء الجديد علاجاً حالياً آخر لا يُرسل شيء.
   * الخادم يعيد التحقق عند الإضافة، لأن محطة أخرى قد تضيفه بعد هذه القراءة.
   */
  async function noCurrentDuplicate(): Promise<boolean> {
    setCheckingList(true)
    setPhase({ kind: 'idle' })
    try {
      const rows = await queryClient.fetchQuery({ queryKey: treatmentKeys.list(patient.id), queryFn: () => fetchTreatments(patient.id), staleTime: 0 })
      const same = currentDuplicate(rows, toTreatmentPayload(newValues(), lookups.medications), old.id)
      if (!same) return true
      form.setError('medication_id', { type: 'server', message: 'هذا الدواء مسجّل علاجاً حالياً آخر لهذا المريض.' })
      setPhase({
        kind: 'stop-failed',
        final: false,
        title: `لم يُنفَّذ التبديل: الدواء الجديد (${same.medication_name}) مسجّل علاجاً حالياً آخر لهذا المريض.`,
        message: 'لم يُوقف العلاج الحالي ولم يُضَف شيء، وبياناتك باقية. اختر دواءً آخر في الخطوة الثانية، أو راجع العلاج الحالي الآخر أولاً.',
      })
      return false
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 403) onReadDenied()
      else
        setPhase({
          kind: 'stop-failed',
          final: false,
          title: `تعذّر التحقق من علاجات المريض الحالية، فلم يُنفَّذ التبديل ولم يُرسل شيء. ${apiError.message}`,
          message: 'بياناتك باقية. أعد المحاولة بعد قليل.',
        })
      return false
    } finally {
      setCheckingList(false)
    }
  }

  /** الخطوة الأولى: true إن تأكد الإيقاف ويمكن متابعة الإضافة */
  async function stop(): Promise<boolean> {
    const body = Object.freeze(stopPayload(old, stopValues, lookups.medications))
    sentStop.current = body
    setPhase({ kind: 'idle' })
    try {
      markStopped(await stopMutation.mutateAsync(body))
      return alive.current
    } catch (failure) {
      const apiError = toApiError(failure)
      if (isUncertain(apiError)) {
        setPhase({ kind: 'stop-uncertain', checking: false, again: false })
        return false
      }
      sentStop.current = null
      if (apiError.kind === 'conflict') {
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
        setPhase({ kind: 'stop-failed', final: true, title: 'لم يُنفَّذ التبديل: تغيّر العلاج الحالي من محطة أخرى بعد فتح هذه الصفحة (ربما أُوقف أو عُدّل).', message: 'لم يُوقف شيء ولم يُضَف شيء. ارجع إلى تفاصيل العلاج وراجع آخر نسخة.' })
      } else if (apiError.status === 404) {
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
        setPhase({ kind: 'stop-failed', final: true, title: 'لم يُنفَّذ التبديل: حُذف العلاج الحالي من مكان آخر.', message: 'لم يُضَف العلاج الجديد.' })
      } else if (apiError.kind === 'forbidden') {
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.one(patient.id, old.id) })
        setPhase({ kind: 'stop-failed', final: true, title: 'لم يُنفَّذ التبديل: حسابك لا يملك صلاحية إدارة العلاجات.' })
      } else if (apiError.kind === 'validation') {
        const fields = apiError.fieldErrors
        setStopErrors({ stop_date: fields.stop_date?.[0], stop_reason: fields.stop_reason?.[0], switch_type: fields.switch_type?.[0], notes: fields.notes?.[0] })
        setStep('stop')
        setPhase({ kind: 'stop-failed', final: false, title: 'لم يُوقف العلاج الحالي، فلم يُضَف الجديد. راجع معلومات الإيقاف.' })
      } else {
        if (apiError.kind === 'unauthenticated') toast.error('انتهت الجلسة ولم يُنفَّذ التبديل. سجّل الدخول ثم أعد المحاولة.')
        setPhase({ kind: 'stop-failed', final: false, title: `لم يُوقف العلاج الحالي، فلم يُضَف الجديد. لم يُحفظ شيء. ${apiError.message}` })
      }
      return false
    }
  }

  /** بعد إيقاف غير مؤكد: يقرأ العلاج فقط ولا يعيد الإيقاف، فإن تأكد الإيقاف تُستكمل الإضافة */
  async function verifyStop() {
    const body = sentStop.current
    if (!body) return
    setPhase({ kind: 'stop-uncertain', checking: true, again: false })
    try {
      const fresh = await fetchTreatment(patient.id, old.id)
      if (fresh.revision === old.revision) {
        sentStop.current = null
        setPhase({ kind: 'stop-failed', final: false, title: 'تبيّن بعد التحقق أن العلاج الحالي لم يُوقف، ولم يُضَف الجديد. يمكنك تنفيذ التبديل مجدداً.' })
      } else if (sameValue({ ...body, revision: null }, { ...toTreatmentPayload(treatmentToForm(fresh), lookups.medications), revision: null })) {
        setPhase({ kind: 'idle' })
        markStopped(fresh)
        if (alive.current) await create(false)
      } else {
        sentStop.current = null
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
        setPhase({ kind: 'stop-failed', final: true, title: 'تغيّر العلاج الحالي من مكان آخر، ولم يتأكد أن الإيقاف حُفظ كما أرسلته.', message: 'لم يُضَف العلاج الجديد. ارجع إلى تفاصيل العلاج وراجع آخر نسخة.' })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) setPhase({ kind: 'stop-failed', final: true, title: 'حُذف العلاج الحالي من مكان آخر، فلم يُضَف الجديد.' })
      else if (apiError.status === 403) onReadDenied()
      else setPhase({ kind: 'stop-uncertain', checking: false, again: true })
    }
  }

  /** الخطوة الثانية وحدها: بالمحاولة نفسها إن كانت غير مؤكدة (الخادم يعيد ما حفظه ولا يكرره)، وبمحاولة جديدة بعد رفض مؤكد */
  async function create(retry: boolean) {
    const current =
      attempt.current ??
      Object.freeze({ key: newAttemptKey(), patientId: patient.id, body: Object.freeze(toTreatmentPayload(newValues(), lookups.medications)) })
    attempt.current = current
    setGeneralErrors([])
    setPhase(retry ? { kind: 'create-uncertain', checking: true, again: false } : { kind: 'idle' })
    try {
      const { record, replayed } = await createMutation.mutateAsync(current)
      attempt.current = null
      queryClient.setQueryData(treatmentKeys.one(patient.id, record.id), record)
      void refreshAfterTreatment(queryClient, patient.id)
      setPhase({ kind: 'idle' })
      setCreated({ id: record.id, replayed })
    } catch (failure) {
      const apiError = toApiError(failure)
      if (isUncertain(apiError)) {
        setPhase({ kind: 'create-uncertain', checking: false, again: retry })
        return
      }
      attempt.current = null
      if (apiError.kind === 'validation' && alive.current) flushSync(() => setStep('new'))
      const handled = handleWriteError(apiError, form, sections.reveal, setGeneralErrors)
      setPhase({
        kind: 'create-failed',
        title: 'أُوقف العلاج السابق، ولم يُضَف العلاج الجديد.',
        message: `${handled?.title ?? apiError.message} بيانات العلاج الجديد باقية هنا؛ «إضافة العلاج الجديد» يرسلها وحدها ولا يعيد الإيقاف.`,
      })
    }
  }

  const oldStoppedNote = stopped && (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-myelin-500/[0.07] px-4 py-3 text-sm text-navy-800 ring-1 ring-myelin-500/25">
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-myelin-600" aria-hidden="true" />
      أُوقف العلاج السابق (<bdi dir="auto">{old.medication_name}</bdi>) في هذه العملية، ولا يُعاد إيقافه. لا يُعاد تنشيطه تلقائياً.
    </p>
  )

  const banner = (
    <>
      {phase.kind === 'stop-failed' && (
        <div className="space-y-2">
          <ErrorBanner title={phase.title} message={phase.message} />
          {phase.final && (
            <Link to={`/patients/${patient.id}/treatments/${old.id}`} className="inline-flex min-h-11 items-center font-semibold text-myelin-600 underline underline-offset-4">
              تفاصيل العلاج الحالي
            </Link>
          )}
        </div>
      )}
      {phase.kind === 'stop-uncertain' && (
        <UncertainBanner
          title="إيقاف العلاج الحالي غير مؤكد، ولم يُضَف العلاج الجديد بعد."
          body="انقطع الاتصال أو تعذّرت قراءة رد الخادم. «التحقق من النتيجة» يقرأ العلاج فقط ولا يعيد الإيقاف؛ إن تبيّن أنه أُوقف تُستكمل إضافة الجديد."
          again={phase.again}
          checking={phase.checking}
          action="التحقق من النتيجة"
          onAction={run}
        />
      )}
      {phase.kind === 'create-uncertain' && (
        <UncertainBanner
          title="أُوقف العلاج السابق، وإضافة العلاج الجديد غير مؤكدة."
          body="قد يكون العلاج الجديد حُفظ. «التحقق وإكمال الإضافة» يرسل المحاولة نفسها: إن كانت قد حُفظت يعيدها الخادم ولا يكررها، ولا يُعاد الإيقاف."
          again={phase.again}
          checking={phase.checking}
          action="التحقق وإكمال الإضافة"
          onAction={run}
        />
      )}
      {phase.kind === 'create-failed' && <ErrorBanner title={phase.title} message={phase.message} />}
      {oldStoppedNote}
    </>
  )

  const locked = pending || uncertain || finalFailure || created !== null
  const newName =
    newKind === 'other' ? form.getValues('medication_other') : (lookups.medications.find((medication) => String(medication.id) === medicationId)?.name_en ?? '')

  return (
    <div className="space-y-4">
      <ol aria-label="خطوات التبديل" className="grid gap-2 sm:grid-cols-3">
        {STEPS.map((item, index) => {
          const active = item.id === step
          const done = (item.id === 'stop' && stopped !== null) || STEPS.findIndex((entry) => entry.id === step) > index
          return (
            <li
              key={item.id}
              aria-current={active ? 'step' : undefined}
              className={`flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm ring-1 ${active ? 'bg-white font-semibold text-navy-800 ring-myelin-500/50' : 'bg-mist-50 text-navy-800/70 ring-navy-800/10'}`}
            >
              <span className={`grid size-6 place-items-center rounded-full text-xs tabular-nums ${done ? 'bg-myelin-500 text-white' : 'bg-navy-800/[0.07]'}`}>{index + 1}</span>
              {item.title}
            </li>
          )
        })}
      </ol>

      {step === 'stop' && (
        <Card className="space-y-4 p-5" data-switch-stop="">
          <h2 className="font-display text-lg font-semibold">١. إيقاف العلاج الحالي</h2>
          {banner}
          <OldTreatment old={old} />
          {stopped ? (
            <p className="text-sm text-navy-800/70">معلومات الإيقاف حُفظت ولا تُعدَّل من هنا.</p>
          ) : (
            <StopFields
              values={stopValues}
              errors={stopErrors}
              onChange={(key, value) => {
                setStopValues((current) => ({ ...current, [key]: value }))
                setStopErrors((current) => ({ ...current, [key]: undefined }))
              }}
              lookups={lookups}
              startDate={old.start_date ?? null}
              today={today}
              disabled={locked}
            />
          )}
          <ul className="list-disc space-y-1 ps-5 text-sm text-navy-800/80">
            <li>يصبح هذا العلاج «سابقاً» بالسجل نفسه وكل قيمه. لا يُحذف ولا يُنشأ له سجل جديد.</li>
            <li>لا يُحفظ شيء قبل المراجعة والتنفيذ في الخطوة الثالثة.</li>
            <li>لا تُلغى مواعيد التسريب تلقائياً، ولا يتغير أي علاج حالي آخر.</li>
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link to={`/patients/${patient.id}/treatments/${old.id}`} className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-navy-800/75 hover:text-navy-800">
              إلغاء
            </Link>
            <button type="button" onClick={stopped ? () => setStep('new') : toNew} disabled={locked} className={primary}>
              التالي: العلاج الجديد
              <ArrowLeft className="size-4" aria-hidden="true" />
            </button>
          </div>
        </Card>
      )}

      {step === 'new' && (
        <div>
            <h2 className="mb-3 font-display text-lg font-semibold">٢. العلاج الجديد</h2>
            <TreatmentFormFrame
              form={form}
              sections={sections}
              formRef={formRef}
              medications={lookups.medications}
              headingId={headingId}
              bodies={bodies}
              banner={
                <>
                  {banner}
                  {newKind === 'rituximab' && (
                    <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
                      اقتُرح العلاج الذي يُوقف (<bdi dir="auto">{old.medication_name}</bdi>) «علاجاً سابقاً» في ملف Rituximab، ويمكنك تغييره أو محوه.
                    </p>
                  )}
                </>
              }
              generalErrors={generalErrors}
              locked={locked}
              submit={{ label: 'التالي: المراجعة', pendingLabel: 'جارٍ التنفيذ…', pending: false, disabled: locked, hint: 'لا يُحفظ شيء قبل المراجعة والتنفيذ.' }}
              cancel={{ label: 'السابق', onClick: () => setStep('stop') }}
              onValid={() => setStep('review')}
            />
        </div>
      )}

      {step === 'review' && (
        <Card className="space-y-4 p-5">
          <h2 className="font-display text-lg font-semibold">٣. المراجعة والتنفيذ</h2>
          {banner}
          <div className="grid gap-3 md:grid-cols-2">
            <Review title="يُوقف">
              <Row label="الدواء">
                <bdi dir="auto">{old.medication_name}</bdi>
              </Row>
              <Row label="تاريخ البدء">{old.start_date ? formatDay(old.start_date) : '—'}</Row>
              <Row label="تاريخ الإيقاف">{(stopped?.stop_date ?? stopValues.stop_date) ? formatDay(stopped?.stop_date ?? stopValues.stop_date) : '—'}</Row>
              <Row label="سبب الإيقاف">{label('stop_reason', stopped?.stop_reason ?? stopValues.stop_reason) ?? '—'}</Row>
              <Row label="نوع التبديل">{(stopped ? stopped.switch_type : stopValues.switch_type) ? (label('switch_type', stopped?.switch_type ?? stopValues.switch_type) ?? '—') : 'غير محدد'}</Row>
            </Review>
            <Review title="يُضاف علاجاً حالياً">
              <Row label="الدواء">
                <bdi dir="auto">{newName || '—'}</bdi>
              </Row>
              <Row label="الخط العلاجي">{form.getValues('line_number') || '—'}</Row>
              <Row label="تاريخ البدء">{form.getValues('start_date') ? formatDay(form.getValues('start_date')) : '—'}</Row>
              <Row label="الجرعة والنظام">{form.getValues('dose_regimen') ? <bdi dir="auto">{form.getValues('dose_regimen')}</bdi> : '—'}</Row>
              {newKind === 'rituximab' && <Row label="ملف Rituximab">{label('rituximab_target', form.getValues('rituximab.target_disease')) ?? '—'}</Row>}
            </Review>
          </div>
          <ul className="list-disc space-y-1 ps-5 text-sm text-navy-800/80">
            <li>يُنفَّذ التبديل بطلبين: إيقاف العلاج الحالي (السجل نفسه)، ثم إضافة العلاج الجديد.</li>
            <li>إن تعذّرت الإضافة بعد الإيقاف يبقى العلاج السابق موقوفاً، وتبقى بيانات الجديد هنا لإضافته وحده دون إعادة الإيقاف.</li>
            <li>لا يُوقف أي علاج حالي آخر، ولا تُلغى مواعيد التسريب تلقائياً.</li>
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={() => setStep('new')} disabled={locked} className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-medium text-navy-800/75 hover:text-navy-800 disabled:opacity-50">
              <ArrowRight className="size-4" aria-hidden="true" />
              السابق
            </button>
            <button type="button" onClick={run} disabled={pending || finalFailure || created !== null} className={primary}>
              {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {pending
                ? checkingList
                  ? 'جارٍ التحقق من العلاجات الحالية…'
                  : stopMutation.isPending
                    ? 'جارٍ إيقاف العلاج الحالي…'
                    : 'جارٍ إضافة العلاج الجديد…'
                : uncertain
                  ? 'التحقق من النتيجة'
                  : stopped
                    ? 'إضافة العلاج الجديد'
                    : 'تنفيذ التبديل'}
            </button>
          </div>
        </Card>
      )}

      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: stopped
            ? 'أُوقف العلاج السابق ولم يُضَف العلاج الجديد بعد. إن غادرت تُفقد بيانات العلاج الجديد، ويبقى السابق موقوفاً.'
            : 'بيانات التبديل التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'نتيجة التبديل غير مؤكدة. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة. «التحقق» يحسم الأمر دون تكرار.',
          pending: 'التبديل قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </div>
  )
}

const primary =
  'inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-5 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60'

function OldTreatment({ old }: { old: Treatment }) {
  return (
    <p className="rounded-xl bg-mist-50 px-4 py-3 text-sm">
      <bdi dir="auto" className="font-semibold">
        {old.medication_name}
      </bdi>
      {old.line_number != null && <> · الخط {old.line_number}</>} · {old.start_date ? `بدأ ${formatDay(old.start_date)}` : 'بلا تاريخ بدء'}
      {old.dose_regimen && (
        <>
          {' '}
          · الجرعة المسجّلة: <bdi dir="auto">{old.dose_regimen}</bdi>
        </>
      )}
    </p>
  )
}

function Review({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl p-4 ring-1 ring-navy-800/10">
      <h3 className="mb-2 text-sm font-semibold text-navy-800/70">{title}</h3>
      <dl className="space-y-1.5 text-sm">{children}</dl>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-navy-800/60">{label}:</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  )
}
