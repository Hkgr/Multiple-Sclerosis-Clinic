import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, GitMerge, LoaderCircle, Lock, Pill } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { z } from 'zod'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { Card, InlineError, RetryButton, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { isDone, type Appointment } from '../appointments/api'
import { formatDay } from '../appointments/dates'
import { usePatientAppointments } from '../appointments/hooks'
import { useCurrentUser } from '../auth/hooks'
import type { Lookups } from '../lookups/api'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import type { PatientRecord } from '../patients/records/api'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotFound } from '../patients/records/PatientIdentity'
import { refreshPatient, type PatientAlert, type PatientSummary } from '../patients/workspace/api'
import { usePatientAlerts, usePatientSummary } from '../patients/workspace/hooks'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity } from '../patients/workspace/PatientWorkspaceHeader'
import { primaryAction } from '../patients/workspace/styles'
import { fetchTreatments, treatmentKeys, type Treatment } from '../treatments/api'
import { ErrorBanner, UncertainBanner } from '../treatments/TreatmentFormPage'
import { applyMerge, planMerge, sameValue, type Choice, type MergePlan } from '../visits/visitMerge'
import { createInfusion, fetchInfusion, fetchInfusions, infusionKeys, updateInfusion, type Infusion, type InfusionAttempt, type InfusionListRow } from './api'
import { AppointmentCard, LastEdssNote, LastSession, PatientContext, RecentCbc } from './components/InfusionContext'
import { InfusionFormFrame } from './components/InfusionFormFrame'
import { useInfusionBodies } from './components/infusionBodies'
import { useInfusionForm, useInfusionSections } from './components/infusionFormHooks'
import type { TreatmentChoice } from './components/sectionMeta'
import { appointmentConflict, describeUnit, handleWriteError, rituximabChoices, type Banner } from './components/formSupport'
import {
  emptyInfusionForm,
  fieldLabel,
  formFromUnits,
  hiddenLosses,
  infusionToForm,
  infusionUnits,
  labelForUnit,
  toInfusionPayload,
  type AppointmentLink,
  type InfusionBody,
  type InfusionFormValues,
  type ValidationContext,
} from './infusionValues'

/** ما يمرّره الاستقبال مع الرابط (حالة التنقل لا العنوان): الموعد كما عُرض ببصمته، دون أي بيانات للمريض. يُتحقق منه كأي مدخل */
const startStateSchema = z.object({
  from: z.enum(['reception', 'workspace', 'treatment']).optional(),
  appointment: z.object({ id: z.number(), revision: z.string().min(1) }).optional(),
})

type Shared = {
  patient: PatientRecord
  lookups: Lookups
  treatments: Treatment[]
  infusions: InfusionListRow[] | undefined
  summary: PatientSummary | undefined
  alerts: PatientAlert[] | undefined
  headingId: string
}

/**
 * /patients/:patientId/infusions/new[?appointment=ID|?treatment=ID] و /patients/:patientId/infusions/:infusionId/edit
 * المسار يحمل المعرّفات الداخلية فقط، والقيم المدخلة في ذاكرة الصفحة فقط.
 * فتح النموذج من الاستقبال لا يغيّر حالة الموعد: الحفظ وحده يكمله.
 */
export default function InfusionFormPage() {
  const params = useParams()
  const patientId = parseId(params.patientId)
  const editing = params.infusionId !== undefined
  const infusionId = editing ? parseId(params.infusionId) : null
  usePageTitle(editing ? 'تعديل جلسة تسريب' : 'تسجيل جلسة تسريب')
  const [search] = useSearchParams()
  const location = useLocation()
  const queryClient = useQueryClient()
  const user = useCurrentUser()
  const [readDenied, setReadDenied] = useState(false)
  const rawAppointment = search.get('appointment')
  const appointmentId = rawAppointment === null ? null : parseId(rawAppointment)
  const rawTreatment = search.get('treatment')
  const treatmentParam = rawTreatment === null ? null : parseId(rawTreatment)
  const state = startStateSchema.safeParse(location.state ?? {})
  const start = state.success ? state.data : {}
  const from = start.from ?? (appointmentId !== null ? 'reception' : treatmentParam !== null ? 'treatment' : 'workspace')

  const patient = usePatient(patientId)
  const lookups = useLookups()
  const id = patientId ?? 0
  const treatments = useQuery({ queryKey: treatmentKeys.list(id), queryFn: () => fetchTreatments(id), enabled: patientId !== null })
  const infusions = useQuery({ queryKey: infusionKeys.list(id), queryFn: () => fetchInfusions(id), enabled: patientId !== null })
  const infusion = useQuery({ queryKey: infusionKeys.one(id, infusionId ?? 0), queryFn: () => fetchInfusion(id, infusionId ?? 0), enabled: editing && patientId !== null && infusionId !== null, retry: false })
  const summary = usePatientSummary(id)
  const alerts = usePatientAlerts(id)
  const status = (query: { isError: boolean; error: unknown }) => (query.isError ? toApiError(query.error).status : null)
  const forbidden = readDenied || status(patient) === 403 || status(infusion) === 403 || status(treatments) === 403 || status(infusions) === 403
  const invalid = patientId === null || (editing && infusionId === null) || (rawAppointment !== null && appointmentId === null) || (rawTreatment !== null && treatmentParam === null)
  const gone = invalid || status(patient) === 404 || status(infusion) === 404
  const back =
    patientId === null ? '/patients' : editing && infusionId !== null ? `/patients/${patientId}/infusions/${infusionId}` : from === 'reception' ? '/reception' : from === 'treatment' && treatmentParam ? `/patients/${patientId}/treatments/${treatmentParam}` : `/patients/${patientId}/infusions`
  const backLabel = editing ? 'العودة إلى تفاصيل الجلسة' : from === 'reception' ? 'العودة إلى الاستقبال' : from === 'treatment' ? 'العودة إلى تفاصيل العلاج' : 'العودة إلى جلسات التسريب'
  const headingId = 'infusion-form-heading'

  function denyRead() {
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: infusionKeys.all(patientId) })
  }

  const loading = patient.isPending || lookups.isPending || (treatments.isPending && !treatments.isError) || (editing && infusion.isPending)

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={back} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          {backLabel}
        </Link>
        <h1 id={headingId} className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          {editing ? 'تعديل جلسة تسريب' : 'تسجيل جلسة تسريب'}
        </h1>
      </header>
      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على جلسات تسريب هذا المريض</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">رفض الخادم العرض، فأُخفي النموذج ولم يُحفظ شيء.</p>
        </Card>
      ) : gone ? (
        editing && status(infusion) === 404 ? (
          <Card className="px-6 py-12 text-center">
            <p className="font-semibold">لم يُعثر على هذه الجلسة.</p>
            <p className="mt-1 text-sm text-navy-800/65">ربما حُذفت، أو أن الرابط غير صحيح.</p>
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
      ) : treatments.isError && !treatments.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل علاجات المريض. ${treatments.error.message}`} onRetry={() => void treatments.refetch()} />
        </Card>
      ) : editing && infusion.isError && !infusion.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل الجلسة. ${infusion.error.message}`} onRetry={() => void infusion.refetch()} />
        </Card>
      ) : loading || !patient.data || !lookups.data || !treatments.data || (editing && !infusion.data) ? (
        <div role="status" aria-label="جارٍ تحميل نموذج الجلسة" className="space-y-4">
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
          {infusions.isError && (
            <p role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              تعذّر تحميل الجلسات السابقة (لعرض آخر جلسة). بقية النموذج متاحة.
              <RetryButton onRetry={() => void infusions.refetch()} />
            </p>
          )}
          {editing && infusion.data ? (
            <InfusionEditor
              key={`${user.data?.id ?? 0}:${patient.data.id}:${infusion.data.id}`}
              patient={patient.data}
              lookups={lookups.data}
              treatments={treatments.data}
              infusions={infusions.data}
              summary={summary.data}
              alerts={alerts.data}
              headingId={headingId}
              initial={infusion.data}
              onReadDenied={denyRead}
            />
          ) : (
            <InfusionCreator
              key={`${user.data?.id ?? 0}:${patient.data.id}`}
              patient={patient.data}
              lookups={lookups.data}
              treatments={treatments.data}
              infusions={infusions.data}
              summary={summary.data}
              alerts={alerts.data}
              headingId={headingId}
              appointmentId={appointmentId}
              seenRevision={start.appointment && start.appointment.id === appointmentId ? start.appointment.revision : null}
              treatmentId={treatmentParam}
              back={back}
            />
          )}
        </>
      )}
    </div>
  )
}

/** سياق التحقق لحظة الحفظ: بدء العلاج المختار الآن وحدود وحدات التحاليل من القوائم */
const validationContext = (choices: readonly TreatmentChoice[], lookups: Lookups) => (values: Pick<InfusionFormValues, 'treatment_id'>): ValidationContext => ({
    today: clinicToday(),
    treatmentStart: choices.find((row) => String(row.id) === values.treatment_id)?.start_date ?? null,
    labs: lookups.lab_tests.map((test) => ({ code: test.code, unit: test.unit ?? '', max: test.max ?? null })),
})

/** تأكيد قبل الحفظ: قيم مدخلة في حقول تابعة صارت مخفية ستُحذف */
function LossConfirm({ lost, onConfirm, onCancel }: { lost: string[]; onConfirm: () => void; onCancel: () => void }) {
  return (
    <section role="alertdialog" aria-labelledby="infusion-loss-title" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
      <h2 id="infusion-loss-title" className="font-semibold text-[#6b480c]">
        قيم لن تُحفظ
      </h2>
      <p>هذه الحقول فيها قيم أدخلتها، لكنها لم تعد تنطبق على الإجابات الحالية فستُحذف عند الحفظ:</p>
      <ul className="list-disc space-y-1 ps-5">
        {lost.map((path) => (
          <li key={path}>{fieldLabel(path)}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700" onClick={onConfirm}>
          نعم، احفظ دونها
        </button>
        <button type="button" className="inline-flex min-h-11 items-center rounded-xl px-4 font-medium hover:bg-navy-800/5" onClick={onCancel}>
          تراجع
        </button>
      </div>
    </section>
  )
}

/* ───────────── التسجيل ───────────── */

type CreateBanner = Banner | { kind: 'uncertain'; checking: boolean; again: boolean }
type LinkChoice = { kind: 'appointment'; id: number; revision: string } | { kind: 'standalone' } | null

const CREATE_UNCERTAIN = {
  title: 'حفظ الجلسة غير مؤكد.',
  body: 'انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد تكون الجلسة حُفظت (ومعها موعدها وتحاليلها). النموذج مقفل حتى يتأكد الحفظ. «التحقق وإكمال الحفظ» يرسل الجلسة نفسها: إن كانت قد حُفظت يعيدها الخادم ولا يكررها.',
}

function InfusionCreator({
  patient,
  lookups,
  treatments,
  infusions,
  summary,
  alerts,
  headingId,
  appointmentId,
  seenRevision,
  treatmentId,
  back,
}: Shared & { appointmentId: number | null; seenRevision: string | null; treatmentId: number | null; back: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const appointments = usePatientAppointments(patient.id)
  const choices = rituximabChoices(treatments)
  const today = clinicToday()
  // من الاستقبال: موعده وبصمته كما عُرضا. تحديث الصفحة بلا حالة التنقل: البصمة كما يراها المستخدم الآن
  const opened = appointmentId === null ? null : (appointments.data?.find((row) => row.id === appointmentId) ?? null)
  // الموعد الذي فُتح منه النموذج مختار مبدئياً، والمستخدم يغيّره صراحة (undefined = لم يختر بعد)
  const [picked, setLink] = useState<LinkChoice | undefined>(undefined)
  // بعد تعارض الموعد: مواعيد محمّلة بعده فقط، لا نسخة الذاكرة القديمة (0 = لا تعارض)
  const [reloadAfter, setReloadAfter] = useState(0)
  const fresh = appointments.data !== undefined && appointments.dataUpdatedAt > reloadAfter
  const appointmentsLoading = !fresh && (appointments.isFetching || !appointments.isError)
  const appointmentsFailed = !fresh && appointments.isError && !appointments.isFetching
  // فُتح النموذج من موعد محدد، أو رُفض موعد الحفظ: لا تُحفظ الجلسة مستقلة إلا باختيار صريح
  const mustChoose = appointmentId !== null || reloadAfter > 0
  const link: LinkChoice = picked !== undefined ? picked : opened && !isDone(opened) ? { kind: 'appointment', id: opened.id, revision: seenRevision ?? opened.revision } : null

  // من علاج محدد: هو وحده إن كان متاحاً، ولا يُختار غيره بدلاً منه. الدخول العادي: العلاج الحالي الوحيد. يُحسب مرة عند الفتح (قيمة النموذج الأولى)
  const requestedGone = treatmentId !== null && !choices.some((row) => row.id === treatmentId)
  const preselected = treatmentId !== null ? (requestedGone ? '' : String(treatmentId)) : choices.length === 1 && choices[0].is_current ? String(choices[0].id) : ''
  const form = useInfusionForm(emptyInfusionForm({ treatment_id: preselected, infusion_date: opened?.appointment_date ?? today }), validationContext(choices, lookups))
  const { formRef, sections } = useInfusionSections(form)
  const busy = useRef(false)
  const alive = useRef(true)
  const attempt = useRef<InfusionAttempt | null>(null)
  const [banner, setBanner] = useState<CreateBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [confirm, setConfirm] = useState<{ values: InfusionFormValues; lost: string[] } | null>(null)
  const [saved, setSaved] = useState<{ id: number; replayed: boolean } | null>(null)
  const mutation = useMutation({ mutationFn: createInfusion, retry: false })
  const label = useLookupLabel()
  const uncertain = banner?.kind === 'uncertain'
  const pending = mutation.isPending || (uncertain && banner.checking)
  const { dialog } = useWorkGuard({ page: pending ? 'pending' : uncertain ? 'uncertain' : (form.formState.isDirty || picked !== undefined) && saved === null ? 'dirty' : 'clean' })
  const date = form.watch('infusion_date')

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/infusions/${saved.id}`, { replace: true, state: { saved: true, replayed: saved.replayed } })
  }, [saved, navigate, patient.id])

  // مواعيد التسريب المفتوحة في يوم الجلسة: الحفظ يكمل واحداً منها باختيار صريح، أو تُحفظ الجلسة مستقلة
  const candidates = (appointments.data ?? []).filter((row) => row.appointment_type === 'infusion' && !isDone(row) && ['scheduled', 'waiting', 'with_doctor'].includes(row.status) && row.appointment_date === date)
  const chosen = link?.kind === 'appointment' ? ((appointments.data ?? []).find((row) => row.id === link.id) ?? null) : null

  /** الإرسال والانتظار والنتيجة في تسلسل واحد: ضغطة واحدة تكمل كل شيء، والضغط المتكرر لا يرسل طلباً ثانياً */
  async function send(current: InfusionAttempt, retry: boolean) {
    if (busy.current) return
    busy.current = true
    setGeneralErrors([])
    try {
      const { record, replayed } = await mutation.mutateAsync(current)
      attempt.current = null
      queryClient.setQueryData(infusionKeys.one(patient.id, record.id), record)
      void refreshPatient(queryClient, patient.id)
      if (!alive.current) return
      setBanner(null)
      setSaved({ id: record.id, replayed })
    } catch (error) {
      if (!alive.current) return
      const apiError = toApiError(error)
      if (isUncertain(apiError)) {
        setBanner({ kind: 'uncertain', checking: false, again: retry })
        return
      }
      attempt.current = null
      const conflict = apiError.kind === 'conflict' ? appointmentConflict(apiError.reason) : null
      if (conflict) {
        // لا اعتماد تلقائي للنسخة الأحدث: يُعرض الموعد كما صار، ويختار المستخدم من جديد
        setLink(null)
        setReloadAfter(Date.now())
        void appointments.refetch()
        void queryClient.invalidateQueries({ queryKey: ['appointments'] })
        sections.reveal(['appointment'])
        setBanner({ kind: 'error', title: conflict })
        return
      }
      const handled = handleWriteError(apiError, current.body, form, sections.reveal, setGeneralErrors)
      setBanner(handled ?? { kind: 'error', title: `لم تُحفظ الجلسة. ${apiError.message}` })
    } finally {
      busy.current = false
    }
  }

  function linkFor(values: InfusionFormValues): AppointmentLink | 'missing' | 'other-day' | 'unknown' {
    // قبل وصول مواعيد المريض (أو بعد فشل تحميلها) لا يُعرف الموعد المفتوح: لا تُحفظ الجلسة مستقلة ضمنياً
    if (!fresh && link?.kind !== 'standalone') return 'unknown'
    if (link?.kind === 'standalone') return null
    if (link?.kind === 'appointment') return chosen && chosen.appointment_date !== values.infusion_date ? 'other-day' : { id: link.id, revision: link.revision }
    return candidates.length > 0 || mustChoose ? 'missing' : null
  }

  function start(values: InfusionFormValues) {
    const appointment = linkFor(values)
    if (appointment === 'missing' || appointment === 'other-day' || appointment === 'unknown') {
      setGeneralErrors([
        appointment === 'missing'
          ? candidates.length > 0
            ? 'للمريض موعد تسريب مفتوح في يوم الجلسة: اختر الموعد الذي تكمله الجلسة، أو «جلسة مستقلة».'
            : 'الموعد الذي فُتحت منه الجلسة لم يعد متاحاً لإكمالها. لم يُحفظ شيء: اختر «جلسة مستقلة» صراحة إن أردت حفظها دون موعد.'
          : appointment === 'other-day'
            ? 'الموعد المختار في يوم آخر غير تاريخ الجلسة. غيّر التاريخ أو اختر «جلسة مستقلة».'
            : 'لم تُحمَّل مواعيد المريض، فلا يُعرف الموعد الذي تكمله الجلسة. أعد تحميل المواعيد ثم احفظ.',
      ])
      sections.reveal(['appointment'])
      return
    }
    setBanner(null)
    const next: InfusionAttempt = Object.freeze({ key: newAttemptKey(), patientId: patient.id, body: Object.freeze(toInfusionPayload(values, { appointment })) })
    attempt.current = next
    void send(next, false)
  }

  function submit(values: InfusionFormValues) {
    if (busy.current || uncertain || saved) return
    const lost = hiddenLosses(values)
    if (lost.length) {
      setConfirm({ values, lost })
      return
    }
    start(values)
  }

  function confirmAttempt() {
    if (!attempt.current) return
    setBanner({ kind: 'uncertain', checking: true, again: false })
    void send(attempt.current, true)
  }

  const appointmentChooser = (
    <AppointmentChooser
      candidates={candidates}
      opened={opened}
      openedId={appointmentId}
      link={link}
      onChange={(next) => {
        setGeneralErrors([])
        setLink(next)
      }}
      loading={appointmentsLoading}
      failed={appointmentsFailed}
      mustChoose={mustChoose}
      onRetry={() => void appointments.refetch()}
    />
  )
  const bodies = useInfusionBodies({
    lookups,
    treatments: choices,
    label,
    slots: {
      session: (
        <>
          {requestedGone && (
            <p role="alert" className="rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              العلاج الذي فُتح منه النموذج لم يعد متاحاً (ربما حُذف). لم يُختر علاج آخر بدلاً منه: اختر علاج Rituximab صراحة قبل الحفظ.
            </p>
          )}
          {chosen && <AppointmentCard appointment={chosen} />}
          <LastSession rows={infusions} />
        </>
      ),
      appointment: appointmentChooser,
      before: <PatientContext patient={patient} summary={summary} alerts={alerts} />,
      assessment: <LastEdssNote summary={summary} />,
      labs: <RecentCbc summary={summary} />,
    },
  })

  if (choices.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-3 px-4 py-12 text-center">
        <Pill className="size-7 text-navy-800/30" aria-hidden="true" />
        <p className="font-semibold">لا يوجد علاج Rituximab مسجّل لهذا المريض.</p>
        <p className="max-w-md text-sm text-navy-800/65">جلسات التسريب تتبع علاج Rituximab. سجّل العلاج أولاً من العلاجات الدوائية.</p>
        <Link to={`/patients/${patient.id}/treatments`} className={`${primaryAction} mt-2`}>
          الانتقال إلى العلاجات الدوائية
        </Link>
      </Card>
    )
  }

  const locked = pending || uncertain || saved !== null || confirm !== null || banner?.final === true
  return (
    <>
      <InfusionFormFrame
        form={form}
        sections={sections}
        formRef={formRef}
        headingId={headingId}
        bodies={bodies}
        banner={
          <>
            {banner?.kind === 'error' && <ErrorBanner title={banner.title} message={banner.message} />}
            {banner?.kind === 'uncertain' && (
              <UncertainBanner title={CREATE_UNCERTAIN.title} body={CREATE_UNCERTAIN.body} again={banner.again} checking={banner.checking} action="التحقق وإكمال الحفظ" onAction={confirmAttempt} />
            )}
            {confirm && (
              <LossConfirm
                lost={confirm.lost}
                onCancel={() => setConfirm(null)}
                onConfirm={() => {
                  const values = confirm.values
                  setConfirm(null)
                  start(values)
                }}
              />
            )}
          </>
        }
        generalErrors={generalErrors}
        locked={locked}
        submit={{
          label: 'حفظ الجلسة',
          pendingLabel: 'جارٍ الحفظ…',
          pending,
          // الحفظ ينتظر مواعيد المريض: بدونها قد تُحفظ الجلسة دون أن تكمل موعدها
          disabled: locked || appointmentsLoading,
          hint: appointmentsLoading
            ? 'جارٍ تحميل مواعيد المريض قبل الحفظ…'
            : link?.kind === 'appointment' ? 'الحفظ يسجّل الجلسة ويكمل موعد التسريب المختار معاً.' : 'الحفظ يسجّل الجلسة وتحاليلها وتقييمها وموعدها القادم معاً.',
        }}
        cancel={{ href: back, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'بيانات الجلسة التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون الجلسة حُفظت. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة، وقد تتكرر إن أُدخلت يدوياً. «التحقق وإكمال الحفظ» يحسم الأمر دون تكرار.',
          pending: 'الجلسة قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}

/** اختيار الموعد الذي تكمله الجلسة: صريح دائماً. لا يُكمل موعد متابعة، ولا موعد في يوم آخر */
function AppointmentChooser({
  candidates,
  opened,
  openedId,
  link,
  onChange,
  loading,
  failed,
  mustChoose,
  onRetry,
}: {
  candidates: Appointment[]
  opened: Appointment | null
  openedId: number | null
  link: LinkChoice
  onChange: (link: LinkChoice) => void
  loading: boolean
  failed: boolean
  /** لا اختيار ضمني: خيار «جلسة مستقلة» يظهر ولو لم يبق موعد مرشح */
  mustChoose: boolean
  onRetry: () => void
}) {
  const label = useLookupLabel()
  const openedGone = openedId !== null && !loading && (!opened || isDone(opened))
  if (loading) return <p className="text-sm text-navy-800/60">جارٍ تحميل مواعيد التسريب…</p>
  if (failed)
    return (
      <p role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
        تعذّر تحميل مواعيد المريض، فلا يمكن اختيار موعد تكمله الجلسة.
        <RetryButton onRetry={onRetry} />
      </p>
    )
  return (
    <fieldset id="infusion-appointment" className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium text-navy-800/85">الموعد الذي تكمله الجلسة</legend>
      {openedGone && (
        <p role="alert" className="rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
          {opened && isDone(opened) ? 'الموعد الذي فُتح منه النموذج سُجّلت له جلسة أو زيارة من قبل.' : 'الموعد الذي فُتح منه النموذج لم يعد موجوداً.'} لن يُكمل الحفظ أي موعد ما لم تختر.
        </p>
      )}
      {candidates.length === 0 && !mustChoose ? (
        <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/70">لا موعد تسريب مفتوح للمريض في يوم الجلسة: تُحفظ الجلسة مستقلة، دون إكمال أي موعد.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {candidates.length === 0 && <p className="w-full text-sm text-navy-800/70">لا موعد تسريب مفتوح للمريض في يوم الجلسة الآن. الحفظ دون موعد يحتاج اختيارك الصريح.</p>}
          {candidates.map((row) => (
            <label key={row.id} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 py-2 text-sm has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.08] has-checked:font-semibold">
              <input
                type="radio"
                name="infusion-appointment"
                checked={link?.kind === 'appointment' && link.id === row.id}
                onChange={() => onChange({ kind: 'appointment', id: row.id, revision: row.revision })}
                className="size-4 accent-myelin-500"
              />
              <span>
                موعد {formatDay(row.appointment_date, { weekday: false })}
                {row.appointment_time ? (
                  <>
                    {' '}
                    <bdi dir="ltr">{row.appointment_time.slice(0, 5)}</bdi>
                  </>
                ) : null}{' '}
                · {label('appointment_status', row.status)}
              </span>
            </label>
          ))}
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 py-2 text-sm has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.08] has-checked:font-semibold">
            <input type="radio" name="infusion-appointment" checked={link?.kind === 'standalone'} onChange={() => onChange({ kind: 'standalone' })} className="size-4 accent-myelin-500" />
            جلسة مستقلة (لا تكمل موعداً)
          </label>
        </div>
      )}
    </fieldset>
  )
}

/* ───────────── التعديل ───────────── */

type EditBanner = Banner | { kind: 'uncertain'; checking: boolean; failed: boolean } | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: Infusion; latestValues: InfusionFormValues; plan: MergePlan; units: { mine: Record<string, unknown>; theirs: Record<string, unknown> } }

function InfusionEditor({ patient, lookups, treatments, infusions, summary, alerts, headingId, initial, onReadDenied }: Shared & { initial: Infusion; onReadDenied: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const busy = useRef(false)
  const alive = useRef(true)
  const sent = useRef<Readonly<InfusionBody> | null>(null)
  // الأساس: النسخة التي يُعدَّل عليها (بصمتها تُرسل). لا يتغير بتحديث خلفي، بل باعتماد نسخة أحدث صراحة
  const [base, setBase] = useState(() => ({ infusion: initial, values: infusionToForm(initial) }))
  const savedTreatment = initial.treatment ? { id: initial.treatment.id, label: `${initial.treatment.medication_name ?? 'Rituximab'} · محذوف من السجل` } : null
  const choices = rituximabChoices(treatments, savedTreatment)
  const form = useInfusionForm(base.values, validationContext(choices, lookups))
  const { formRef, sections } = useInfusionSections(form)
  const [banner, setBanner] = useState<EditBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [choicesMade, setChoicesMade] = useState<Record<string, Choice>>({})
  const [confirm, setConfirm] = useState<{ values: InfusionFormValues; lost: string[] } | null>(null)
  const [saved, setSaved] = useState(false)
  const mutation = useMutation({ mutationFn: (body: Readonly<InfusionBody>) => updateInfusion(patient.id, initial.id, body), retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const finalError = banner?.kind === 'error' && banner.final === true
  const pending = mutation.isPending || (uncertain && banner.checking) || banner?.kind === 'fetching-latest'
  const { dialog } = useWorkGuard({ page: mutation.isPending ? 'pending' : uncertain ? 'uncertain' : (form.formState.isDirty || conflict) && !saved ? 'dirty' : 'clean' })
  const payload = (values: InfusionFormValues, infusion: Infusion) => toInfusionPayload(values, { revision: infusion.revision, assessmentBase: infusion.assessment })

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/infusions/${initial.id}`, { replace: true, state: { saved: true, edited: true } })
  }, [saved, navigate, patient.id, initial.id])

  function succeed(updated: Infusion) {
    sent.current = null
    queryClient.setQueryData(infusionKeys.one(patient.id, updated.id), updated)
    void refreshPatient(queryClient, patient.id)
    setBanner(null)
    setSaved(true)
  }

  function review(fresh: Infusion, mine: InfusionFormValues) {
    const latestValues = infusionToForm(fresh)
    const units = { mine: infusionUnits(mine), theirs: infusionUnits(latestValues) }
    setConflict({ latest: fresh, latestValues, plan: planMerge(infusionUnits(base.values), units.mine, units.theirs), units })
    setChoicesMade({})
    setBanner(null)
  }

  /** 409 infusion_changed: النموذج يبقى، وتُجلب أحدث نسخة لعرض ما تغيّر والاختيار. لا حفظ تلقائي */
  async function loadLatest(mine: InfusionFormValues) {
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      const fresh = await fetchInfusion(patient.id, initial.id)
      if (alive.current) review(fresh, mine)
    } catch (failure) {
      if (!alive.current) return
      const apiError = toApiError(failure)
      if (apiError.status === 404) setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الجلسة من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  async function send(values: InfusionFormValues) {
    if (busy.current) return
    busy.current = true
    setGeneralErrors([])
    setBanner(null)
    const body = Object.freeze(payload(values, base.infusion))
    sent.current = body
    try {
      const updated = await mutation.mutateAsync(body)
      if (alive.current) succeed(updated)
      else {
        queryClient.setQueryData(infusionKeys.one(patient.id, updated.id), updated)
        void refreshPatient(queryClient, patient.id)
      }
    } catch (error) {
      if (!alive.current) return
      const apiError = toApiError(error)
      if (isUncertain(apiError)) {
        setBanner({ kind: 'uncertain', checking: false, failed: false })
        return
      }
      sent.current = null
      if (apiError.kind === 'conflict' && apiError.reason === 'infusion_changed') {
        void loadLatest(values)
        return
      }
      if (apiError.kind === 'conflict' && apiError.reason === 'appointment_linked') {
        form.setError('infusion_date', { type: 'server', message: `أكملت هذه الجلسة موعد يوم ${base.infusion.appointment ? formatDay(base.infusion.appointment.appointment_date) : 'آخر'}، فلا يُنقل تاريخها إلى يوم آخر.` })
        sections.reveal(['infusion_date'])
        setBanner({ kind: 'error', title: 'لم تُحفظ التعديلات: تاريخ الجلسة مرتبط بالموعد الذي أكملته.' })
        return
      }
      if (apiError.kind === 'forbidden') {
        setBanner({ kind: 'error', final: true, title: 'لم تُحفظ التعديلات: حسابك لا يملك صلاحية تعديل جلسات التسريب.' })
        void queryClient.invalidateQueries({ queryKey: infusionKeys.one(patient.id, initial.id) })
        return
      }
      if (apiError.status === 404) {
        setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الجلسة من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
        return
      }
      const handled = handleWriteError(apiError, body, form, sections.reveal, setGeneralErrors)
      setBanner(handled ?? { kind: 'error', title: `لم تُحفظ التعديلات. ${apiError.message}` })
    } finally {
      busy.current = false
    }
  }

  function submit(values: InfusionFormValues) {
    if (busy.current || uncertain || conflict || finalError || !form.formState.isDirty) return
    const lost = hiddenLosses(values)
    if (lost.length) {
      setConfirm({ values, lost })
      return
    }
    void send(values)
  }

  /** بعد نتيجة غير مؤكدة: GET فقط، ونقارن المحفوظ بما أُرسل. تغيير من مستخدم آخر ليس دليلاً على نجاح التعديل */
  async function verify() {
    const body = sent.current
    if (!body) return
    setBanner({ kind: 'uncertain', checking: true, failed: false })
    try {
      const fresh = await fetchInfusion(patient.id, initial.id)
      if (!alive.current) return
      if (fresh.revision === base.infusion.revision) {
        sent.current = null
        setBanner({ kind: 'error', title: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      if (sameValue({ ...body, revision: null }, { ...payload(infusionToForm(fresh), fresh), revision: null })) {
        succeed(fresh)
        return
      }
      sent.current = null
      review(fresh, form.getValues())
    } catch (failure) {
      if (!alive.current) return
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        sent.current = null
        setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الجلسة من مكان آخر، فلم تُحفظ تعديلاتك.' })
      } else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      } else setBanner({ kind: 'uncertain', checking: false, failed: true })
    }
  }

  function adoptLatest() {
    if (!conflict) return
    setBase({ infusion: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    setConflict(null)
    toast.info('عُرضت النسخة المحفوظة الآن. لم يُحفظ شيء.')
  }

  /** «إبقاء تعديلاتي على النسخة الأحدث»: ما لم تلمسه من الأحدث، وما عدّلته يبقى، والمتعارض كما اخترت. لا حفظ تلقائي */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.units.mine, conflict.units.theirs, conflict.plan, choicesMade)
    if (!merged) return
    setBase({ infusion: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    form.reset(formFromUnits(merged), { keepDefaultValues: true })
    setConflict(null)
    toast.info('دُمجت تعديلاتك مع النسخة الأحدث. راجعها ثم احفظ.')
  }

  const describe = (key: string, units: Record<string, unknown>) => describeUnit(key, units[key], label, choices)
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choicesMade[key] === undefined).length : 0
  const locked = pending || uncertain || saved || conflict !== null || finalError || confirm !== null
  const linkedAppointment = base.infusion.appointment

  const bodies = useInfusionBodies({
    lookups,
    treatments: choices,
    label,
    slots: {
      session: (
        <>
          {linkedAppointment ? (
            <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
              أكملت هذه الجلسة موعد التسريب يوم {formatDay(linkedAppointment.appointment_date)}. التعديل لا يغيّر الموعد، ولا يُنقل تاريخ الجلسة إلى يوم آخر.
            </p>
          ) : (
            <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">جلسة مستقلة: لم تكمل موعداً، والتعديل لا يربطها بموعد.</p>
          )}
          <LastSession rows={infusions} exceptId={initial.id} />
        </>
      ),
      before: <PatientContext patient={patient} summary={summary} alerts={alerts} />,
      assessment: <LastEdssNote summary={summary} />,
      labs: (
        <>
          {base.infusion.day_labs_ambiguous && (
            <p role="alert" className="rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              للجلسة أكثر من تحليل مسجّل في يوم التسريب، فلا يُعرف أيها تحاليل الجلسة. لا تُعرض القيم هنا ولا تُعدَّل من نموذج الجلسة: راجعها وعدّلها من سجل التحاليل.
            </p>
          )}
          <RecentCbc summary={summary} />
        </>
      ),
    },
  })

  const banners: ReactNode = (
    <>
      {base.infusion.revision !== initial.revision && !conflict && (
        <p role="status" className="rounded-xl bg-myelin-500/[0.07] px-4 py-2.5 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          النموذج الآن على النسخة المحفوظة الأحدث. الحفظ يرسل بصمتها.
        </p>
      )}
      {banner?.kind === 'error' && <ErrorBanner title={banner.title} message={banner.message} />}
      {banner?.kind === 'fetching-latest' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          {banner.failed ? (
            <>
              <p className="flex-1">عُدّلت هذه الجلسة من محطة أخرى، وتعذّر تحميل النسخة الأحدث لمراجعتها. بياناتك كما هي في النموذج.</p>
              <RetryButton onRetry={() => void loadLatest(form.getValues())}>إعادة تحميل النسخة الأحدث</RetryButton>
            </>
          ) : (
            <p className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              عُدّلت هذه الجلسة من محطة أخرى. جارٍ تحميل النسخة الأحدث للمراجعة…
            </p>
          )}
        </div>
      )}
      {banner?.kind === 'uncertain' && (
        <UncertainBanner
          title="حفظ التعديلات غير مؤكد."
          body="انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال. «التحقق من النتيجة» يقرأ الجلسة من الخادم فقط ولا يعيد الإرسال."
          again={banner.failed}
          checking={banner.checking}
          action="التحقق من النتيجة"
          onAction={() => void verify()}
        />
      )}
      {confirm && (
        <LossConfirm
          lost={confirm.lost}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const values = confirm.values
            setConfirm(null)
            void send(values)
          }}
        />
      )}
      {conflict && (
        <section aria-labelledby="conflict-title" aria-live="assertive" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
          <h2 id="conflict-title" className="flex items-center gap-2 font-semibold text-[#6b480c]">
            <GitMerge className="size-4" aria-hidden="true" />
            عُدّلت هذه الجلسة من محطة أخرى بعد أن فتحتها، فلم يُحفظ شيء من تعديلاتك.
          </h2>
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
          {conflict.plan.fromTheirs.length === 0 && conflict.plan.fromMine.length === 0 && conflict.plan.conflicts.length === 0 && (
            <p>تغيّر ما يرتبط بالجلسة (موعدها القادم أو تحاليلها أو علاجها) دون قيمها في النموذج. اعتمد النسخة الأحدث ثم أعد الحفظ.</p>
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
                          checked={choicesMade[key] === side}
                          onChange={() => setChoicesMade((current) => ({ ...current, [key]: side }))}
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
      <InfusionFormFrame
        form={form}
        sections={sections}
        formRef={formRef}
        headingId={headingId}
        bodies={bodies}
        banner={banners}
        generalErrors={generalErrors}
        locked={locked}
        submit={{
          label: 'حفظ التعديلات',
          pendingLabel: 'جارٍ الحفظ…',
          pending: mutation.isPending,
          disabled: locked || !form.formState.isDirty,
          hint: form.formState.isDirty ? 'الحفظ يرسل الجلسة كاملة ببصمة النسخة التي فتحتها.' : 'لا تعديلات بعد.',
        }}
        cancel={{ href: `/patients/${patient.id}/infusions/${initial.id}`, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'تعديلات الجلسة لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون التعديلات حُفظت. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة. «التحقق من النتيجة» يحسم الأمر دون إعادة إرسال.',
          pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}
