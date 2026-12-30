import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, GitMerge, LoaderCircle, Lock } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { z } from 'zod'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { Card, InlineError, RetryButton, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { formatDay } from '../appointments/dates'
import { useCurrentUser } from '../auth/hooks'
import { fetchInfusions, infusionKeys, type InfusionListRow } from '../infusions/api'
import type { LookupOption } from '../lookups/api'
import { isUncertain, newAttemptKey } from '../patients/api'
import type { PatientRecord } from '../patients/records/api'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotFound } from '../patients/records/PatientIdentity'
import { refreshPatient } from '../patients/workspace/api'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity } from '../patients/workspace/PatientWorkspaceHeader'
import { fetchTreatments, treatmentKeys, type Treatment } from '../treatments/api'
import { ErrorBanner, UncertainBanner } from '../treatments/TreatmentFormPage'
import { applyMerge, planMerge, sameValue, type Choice, type MergePlan } from '../visits/visitMerge'
import { createLab, fetchLab, labKeys, updateLab, type Lab, type LabAttempt, type LabListRow } from './api'
import { LabSectionBody } from './components/LabFields'
import { LabFormFrame } from './components/LabFormFrame'
import { useLabForm, useLabSections } from './components/labFormHooks'
import { describeLabUnit, handleLabWriteError, infusionChoices, treatmentChoices, type Banner, type LinkChoice } from './components/labFormSupport'
import { useContextLabel, useLabTests, usePatientLabs } from './hooks'
import {
  emptyLabForm,
  fieldLabel,
  formFromUnits,
  hiddenLosses,
  labelForUnit,
  labToForm,
  labUnits,
  LINK_CONTEXT,
  toLabPayload,
  type LabBody,
  type LabFormValues,
  type LabTestDef,
  type SectionId,
  type ValidationContext,
} from './labValues'

/** ما يمرّره الرابط مع حالة التنقل (لا العنوان): من أين فُتح النموذج، دون أي بيانات للمريض */
const startStateSchema = z.object({ from: z.enum(['workspace', 'treatment', 'infusion']).optional() })

type Shared = {
  patient: PatientRecord
  tests: LabTestDef[]
  contexts: LookupOption[]
  /** قوائم الربط كما وصلت. undefined: لم تصل، أو فشلت، أو رُفضت قراءتها (403) فلا يُعرض منها شيء مخزَّن */
  treatmentRows: readonly Treatment[] | undefined
  infusionRows: readonly InfusionListRow[] | undefined
  /** قائمة رُفضت قراءتها: لا ارتباط جديد منها */
  denied: { treatment: boolean; infusion: boolean }
  labs: LabListRow[] | undefined
  /** قائمة تحاليل المريض لتنبيه تحاليل يوم الجلسة: لا يُحفظ تحليل لجلسة قبل أن تصل (ولا يُتجاوز التنبيه بفشل تحميلها) */
  labsFailed: boolean
  onRetryLabs: () => void
  headingId: string
}

/** كل تحليل في القوائم له حقل ('' = لم يُسجّل)، والمحفوظ الذي لا تعرفه القوائم يبقى كما هو */
const withAllTests = (values: LabFormValues, tests: readonly LabTestDef[]): LabFormValues => ({ ...values, results: { ...Object.fromEntries(tests.map((test) => [test.code, ''])), ...values.results } })

/**
 * /patients/:patientId/labs/new[?treatment=ID|?infusion=ID] و /patients/:patientId/labs/:labId/edit
 * المسار يحمل المعرّفات الداخلية فقط، والقيم المدخلة في ذاكرة الصفحة فقط.
 */
export default function LabFormPage() {
  const params = useParams()
  const patientId = parseId(params.patientId)
  const editing = params.labId !== undefined
  const labId = editing ? parseId(params.labId) : null
  usePageTitle(editing ? 'تعديل تحليل' : 'إضافة تحليل')
  const [search] = useSearchParams()
  const location = useLocation()
  const queryClient = useQueryClient()
  const user = useCurrentUser()
  const [readDenied, setReadDenied] = useState(false)
  const rawTreatment = search.get('treatment')
  const treatmentParam = rawTreatment === null ? null : parseId(rawTreatment)
  const rawInfusion = search.get('infusion')
  const infusionParam = rawInfusion === null ? null : parseId(rawInfusion)
  const state = startStateSchema.safeParse(location.state ?? {})
  const from = (state.success ? state.data.from : undefined) ?? (treatmentParam !== null ? 'treatment' : infusionParam !== null ? 'infusion' : 'workspace')

  const patient = usePatient(patientId)
  const { tests, lookups } = useLabTests()
  const id = patientId ?? 0
  const treatments = useQuery({ queryKey: treatmentKeys.list(id), queryFn: () => fetchTreatments(id), enabled: patientId !== null })
  const infusions = useQuery({ queryKey: infusionKeys.list(id), queryFn: () => fetchInfusions(id), enabled: patientId !== null })
  const labs = usePatientLabs(id, patientId !== null)
  const lab = useQuery({ queryKey: labKeys.one(id, labId ?? 0), queryFn: () => fetchLab(id, labId ?? 0), enabled: editing && patientId !== null && labId !== null, retry: false })
  const status = (query: { isError: boolean; error: unknown }) => (query.isError ? toApiError(query.error).status : null)
  const forbidden = readDenied || status(patient) === 403 || status(lab) === 403 || status(labs) === 403
  const invalid = patientId === null || (editing && labId === null) || (rawTreatment !== null && treatmentParam === null) || (rawInfusion !== null && infusionParam === null)
  const gone = invalid || status(patient) === 404 || status(lab) === 404
  const back =
    patientId === null
      ? '/patients'
      : editing && labId !== null
        ? `/patients/${patientId}/labs/${labId}`
        : from === 'treatment' && treatmentParam
          ? `/patients/${patientId}/treatments/${treatmentParam}`
          : from === 'infusion' && infusionParam
            ? `/patients/${patientId}/infusions/${infusionParam}`
            : `/patients/${patientId}/labs`
  const backLabel = editing ? 'العودة إلى تفاصيل التحليل' : from === 'treatment' ? 'العودة إلى تفاصيل العلاج' : from === 'infusion' ? 'العودة إلى جلسة التسريب' : 'العودة إلى التحاليل'
  const headingId = 'lab-form-heading'

  function denyRead() {
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: labKeys.all(patientId) })
  }

  // الإضافة من علاج أو جلسة محددة تنتظر قائمتها لتحديدها: لا نموذج بلا الارتباط المقصود ولا بتاريخ اليوم بدل تاريخ الجلسة.
  // قائمة غير مطلوبة لا تمنع العمل، وفشلها يمنع اختيار ارتباط جديد بها فقط
  const conflictingLinks = !editing && rawTreatment !== null && rawInfusion !== null
  // قائمة رُفضت قراءتها (ولو في تحديث خلفي) لا يُستعمل شيء مخزَّن منها
  const denied = { treatment: status(treatments) === 403, infusion: status(infusions) === 403 }
  const treatmentRows = denied.treatment ? undefined : treatments.data
  const infusionRows = denied.infusion ? undefined : infusions.data
  const required =
    editing ? null
    : treatmentParam !== null ? { query: treatments, rows: treatmentRows, denied: denied.treatment, what: 'علاجات المريض', why: 'العلاج' }
    : infusionParam !== null ? { query: infusions, rows: infusionRows, denied: denied.infusion, what: 'جلسات التسريب', why: 'الجلسة' }
    : null
  const requiredFailed = required !== null && required.query.isError && required.rows === undefined
  const ready = !patient.isPending && !!patient.data && !!lookups.data && (!editing || !!lab.data) && (required === null || required.rows !== undefined)
  // بعد فتح النموذج لا يُغلق ولا يُعاد تهيئته بتحديث خلفي أو إعادة تحميل قائمة (إلا لرفض القراءة أو غياب السجل)
  const [started, setStarted] = useState(false)
  if (ready && !started) setStarted(true)
  const contexts = lookups.data?.options.lab_context ?? []

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={back} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          {backLabel}
        </Link>
        <h1 id={headingId} className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          {editing ? 'تعديل تحليل' : 'إضافة تحليل'}
        </h1>
      </header>
      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على تحاليل هذا المريض</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">رفض الخادم العرض، فأُخفي النموذج ولم يُحفظ شيء.</p>
        </Card>
      ) : gone ? (
        editing && status(lab) === 404 ? (
          <Card className="px-6 py-12 text-center">
            <p className="font-semibold">لم يُعثر على هذا التحليل.</p>
            <p className="mt-1 text-sm text-navy-800/65">ربما حُذف، أو أن الرابط غير صحيح.</p>
          </Card>
        ) : (
          <NotFound />
        )
      ) : conflictingLinks ? (
        <Card role="alert" className="px-6 py-12 text-center">
          <p className="font-semibold">رابط الإضافة يحدد علاجاً وجلسة تسريب معاً.</p>
          <p className="mt-1 text-sm text-navy-800/65">التحليل يرتبط بأحدهما فقط، ولا يُختار أحدهما تلقائياً. افتح الإضافة من صفحة العلاج أو من صفحة الجلسة.</p>
        </Card>
      ) : patient.isError && !patient.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
        </Card>
      ) : lookups.isError && !lookups.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل قائمة التحاليل اللازمة للنموذج. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : editing && lab.isError && !lab.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل التحليل. ${lab.error.message}`} onRetry={() => void lab.refetch()} />
        </Card>
      ) : requiredFailed && !started ? (
        <Card>
          <InlineError
            message={
              required.denied
                ? `لا تملك صلاحية الاطلاع على ${required.what}، فلا يمكن ربط التحليل ب${required.why} التي فُتح منها النموذج. لم يُحفظ شيء.`
                : `تعذّر تحميل ${required.what} اللازمة لربط التحليل ب${required.why} التي فُتح منها النموذج. لا يمكن الحفظ قبل تحميلها، ولم يُحفظ شيء.`
            }
            onRetry={() => void required.query.refetch()}
          />
        </Card>
      ) : !started || !patient.data || !lookups.data || (editing && !lab.data) ? (
        <div role="status" aria-label="جارٍ تحميل نموذج التحليل" className="space-y-4">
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
          {((treatments.isError && !treatmentRows) || (infusions.isError && !infusionRows)) && (
            <p role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              {denied.treatment || denied.infusion ? 'لا تملك صلاحية الاطلاع على' : 'تعذّر تحميل'} {treatments.isError && !treatmentRows ? 'علاجات المريض' : 'جلسات التسريب'}، فلا يمكن اختيار ارتباط جديد بها الآن. الارتباط المحفوظ وبقية النموذج كما هي.
              <RetryButton
                onRetry={() => {
                  if (treatments.isError) void treatments.refetch()
                  if (infusions.isError) void infusions.refetch()
                }}
              />
            </p>
          )}
          {editing && lab.data ? (
            <LabEditor
              key={`${user.data?.id ?? 0}:${patient.data.id}:${lab.data.id}`}
              patient={patient.data}
              tests={tests}
              contexts={contexts}
              treatmentRows={treatmentRows}
              infusionRows={infusionRows}
              denied={denied}
              labs={labs.data}
              labsFailed={labs.isError && labs.data === undefined}
              onRetryLabs={() => void labs.refetch()}
              headingId={headingId}
              initial={lab.data}
              onReadDenied={denyRead}
            />
          ) : (
            <LabCreator
              key={`${user.data?.id ?? 0}:${patient.data.id}:${treatmentParam ?? ''}:${infusionParam ?? ''}`}
              patient={patient.data}
              tests={tests}
              contexts={contexts}
              treatmentRows={treatmentRows}
              infusionRows={infusionRows}
              denied={denied}
              labs={labs.data}
              labsFailed={labs.isError && labs.data === undefined}
              onRetryLabs={() => void labs.refetch()}
              headingId={headingId}
              treatmentId={treatmentParam}
              infusionId={infusionParam}
              back={back}
            />
          )}
        </>
      )}
    </div>
  )
}

const validationContext =
  (tests: readonly LabTestDef[], contexts: readonly LookupOption[], existing: boolean, saved?: Lab['results']) =>
  (): ValidationContext => ({ today: clinicToday(), tests, contexts: contexts.map((option) => option.code), existing, saved })

/** ارتباط جديد (غير المحفوظ) من قائمة رُفضت قراءتها: لا يُرسل */
const deniedLink = (values: LabFormValues, saved: { treatment_id: string; infusion_id: string }, denied: Shared['denied']) =>
  (denied.treatment && values.context === LINK_CONTEXT.treatment_id && values.treatment_id !== '' && values.treatment_id !== saved.treatment_id) ||
  (denied.infusion && values.context === LINK_CONTEXT.infusion_id && values.infusion_id !== '' && values.infusion_id !== saved.infusion_id)

const DENIED_LINK = 'لا تملك صلاحية الاطلاع على القائمة التي اختير منها الارتباط، فلا يمكن ربط التحليل بها. اختر «بلا ربط» أو أبقِ الارتباط المحفوظ.'

/** تحليل لجلسة تسريب لا يُحفظ قبل وصول قائمة تحاليل المريض: تنبيه تحاليل يومها لا يُتجاوز بفشل التحميل */
const sameDayUnknown = (values: LabFormValues, labs: LabListRow[] | undefined) => values.context === LINK_CONTEXT.infusion_id && values.infusion_id !== '' && labs === undefined

function SameDayPending({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <p role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
      تعذّر تحميل تحاليل المريض للتأكد من التحاليل المرتبطة بهذه الجلسة أو المسجّلة في يومها. لا يمكن الحفظ قبل التأكد.
      <RetryButton onRetry={onRetry} />
    </p>
  ) : (
    <p role="status" className="flex items-center gap-2 rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      جارٍ التحقق من تحاليل هذه الجلسة ويومها…
    </p>
  )
}

/** تأكيد قبل الحفظ: قيم مدخلة في حقول لم تعد تنطبق ستُحذف، فلا تُمسح بصمت */
function LossConfirm({ lost, onConfirm, onCancel }: { lost: string[]; onConfirm: () => void; onCancel: () => void }) {
  return (
    <section role="alertdialog" aria-labelledby="lab-loss-title" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
      <h2 id="lab-loss-title" className="font-semibold text-[#6b480c]">
        قيم لن تُحفظ
      </h2>
      <p>هذه الحقول فيها قيم، لكنها لم تعد تنطبق على الإجابات الحالية فستُحذف عند الحفظ:</p>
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

/** تحاليل أخرى مرتبطة بالجلسة أو مسجّلة في يومها: تنبيه قبل إضافة تحليل جديد لها، دون دمج ولا اختيار تلقائي */
function SameDayLabs({ patientId, infusion, labs, exceptId }: { patientId: number; infusion: LinkChoice | undefined; labs: LabListRow[] | undefined; exceptId?: number }) {
  if (!infusion || !labs) return null
  const related = labs.filter((row) => row.id !== exceptId && (row.infusion_id === infusion.id || (infusion.date !== null && row.panel_date === infusion.date)))
  if (related.length === 0) return null
  return (
    <div role="alert" className="space-y-1 rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
      <p className="font-medium">لهذه الجلسة {related.length === 1 ? 'تحليل مسجّل' : `${related.length} تحاليل مسجّلة`} مرتبطة بها أو في يومها:</p>
      <ul className="list-disc ps-5">
        {related.map((row) => (
          <li key={row.id}>
            <Link to={`/patients/${patientId}/labs/${row.id}`} className="underline-offset-2 hover:underline">
              تحليل {formatDay(row.panel_date, { weekday: false })} · {row.results.length} نتيجة
            </Link>
          </li>
        ))}
      </ul>
      <p>لتعديل قيم يوم الجلسة افتح التحليل الموجود. الحفظ هنا يضيف تحليلاً منفصلاً ولا يدمجه مع غيره، وقد يجعل نموذج الجلسة لا يعرف أي تحاليل اليوم تخصها.</p>
    </div>
  )
}

/* ───────────── الإضافة ───────────── */

type CreateBanner = Banner | { kind: 'uncertain'; checking: boolean; again: boolean }

const CREATE_UNCERTAIN = {
  title: 'حفظ التحليل غير مؤكد.',
  body: 'انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد يكون التحليل حُفظ. النموذج مقفل حتى يتأكد الحفظ. «التحقق وإكمال الحفظ» يرسل التحليل نفسه بالمحاولة نفسها: إن كان قد حُفظ يعيده الخادم ولا يكرره.',
}

function LabCreator({
  patient,
  tests,
  contexts,
  treatmentRows,
  infusionRows,
  denied,
  labs,
  labsFailed,
  onRetryLabs,
  headingId,
  treatmentId,
  infusionId,
  back,
}: Shared & { treatmentId: number | null; infusionId: number | null; back: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const treatments = treatmentChoices(treatmentRows, null)
  const infusions = infusionChoices(infusionRows, null)
  // الارتباط الذي فُتح منه النموذج: هو وحده إن كان متاحاً، ولا يُختار غيره بدلاً منه. يُحسب مرة عند الفتح،
  // والنموذج لا يُفتح قبل وصول قائمته (LabFormPage)، فغيابه منها يعني أنه لم يعد متاحاً
  const [opened] = useState(() => {
    const treatment = treatmentId !== null ? treatments.find((row) => row.id === treatmentId && !row.deleted) : undefined
    const infusion = infusionId !== null ? infusions.find((row) => row.id === infusionId && !row.deleted) : undefined
    return { treatment, infusion, treatmentGone: treatmentId !== null && !treatment, infusionGone: infusionId !== null && !infusion }
  })
  // ارتباط مقصود لم يعد متاحاً: لا يُحفظ دونه إلا بقرار صريح («متابعة دون ربط») أو باختيار ارتباط صالح
  const [unlinked, setUnlinked] = useState(false)
  const [linkPrompt, setLinkPrompt] = useState(false)
  const defaults = withAllTests(
    emptyLabForm({
      panel_date: opened.infusion?.date ?? clinicToday(),
      context: treatmentId !== null ? LINK_CONTEXT.treatment_id : infusionId !== null ? LINK_CONTEXT.infusion_id : '',
      treatment_id: opened.treatment ? String(opened.treatment.id) : '',
      infusion_id: opened.infusion ? String(opened.infusion.id) : '',
    }),
    tests,
  )
  const form = useLabForm(defaults, validationContext(tests, contexts, false))
  const { formRef, sections } = useLabSections(form, tests)
  const busy = useRef(false)
  const alive = useRef(true)
  const attempt = useRef<LabAttempt | null>(null)
  const [banner, setBanner] = useState<CreateBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [confirm, setConfirm] = useState<{ values: LabFormValues; lost: string[] } | null>(null)
  const [saved, setSaved] = useState<{ id: number; replayed: boolean } | null>(null)
  const mutation = useMutation({ mutationFn: createLab, retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const pending = mutation.isPending || (uncertain && banner.checking)
  const { dialog } = useWorkGuard({ page: pending ? 'pending' : uncertain ? 'uncertain' : form.formState.isDirty && saved === null ? 'dirty' : 'clean' })
  const infusionValue = form.watch('infusion_id')
  const context = form.watch('context')

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/labs/${saved.id}`, { replace: true, state: { saved: true, replayed: saved.replayed } })
  }, [saved, navigate, patient.id])

  /** الإرسال والانتظار والنتيجة في تسلسل واحد: الضغط المتكرر لا يرسل طلباً ثانياً */
  async function send(current: LabAttempt, retry: boolean) {
    if (busy.current) return
    busy.current = true
    setGeneralErrors([])
    try {
      const { record, replayed } = await mutation.mutateAsync(current)
      attempt.current = null
      queryClient.setQueryData(labKeys.one(patient.id, record.id), record)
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
      // رفض الكتابة: يُعاد فحص صلاحية القراءة (إن رُفضت أيضاً يُخفى النموذج كله)
      if (apiError.kind === 'forbidden') void queryClient.invalidateQueries({ queryKey: labKeys.list(patient.id) })
      const handled = handleLabWriteError(apiError, current.body, form, tests, sections.reveal, setGeneralErrors)
      setBanner(handled ?? { kind: 'error', title: 'لم يُحفظ التحليل. بياناتك كما هي في النموذج، أعد المحاولة بعد قليل.' })
    } finally {
      busy.current = false
    }
  }

  function start(values: LabFormValues) {
    setBanner(null)
    const next: LabAttempt = Object.freeze({ key: newAttemptKey(), patientId: patient.id, body: Object.freeze(toLabPayload(values, tests)) })
    attempt.current = next
    void send(next, false)
  }

  function submit(values: LabFormValues) {
    if (busy.current || uncertain || saved) return
    const missingLink =
      (opened.treatmentGone && values.context === LINK_CONTEXT.treatment_id && values.treatment_id === '') ||
      (opened.infusionGone && values.context === LINK_CONTEXT.infusion_id && values.infusion_id === '')
    if (missingLink && !unlinked) {
      setLinkPrompt(true)
      sections.reveal(['context'])
      return
    }
    if (sameDayUnknown(values, labs)) return
    if (deniedLink(values, { treatment_id: '', infusion_id: '' }, denied)) {
      setGeneralErrors([DENIED_LINK])
      return
    }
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

  const notices = (
    <>
      {(opened.treatmentGone || opened.infusionGone) && (
        <div role="alert" className={`space-y-2 rounded-xl px-3 py-2.5 text-sm ring-1 ${linkPrompt && !unlinked ? 'bg-crimson-500/[0.06] text-crimson-700 ring-crimson-500/30' : 'bg-gold-400/15 text-[#6b480c] ring-gold-500/30'}`}>
          <p>
            {opened.treatmentGone ? 'العلاج الذي فُتح منه النموذج لم يعد متاحاً (ربما حُذف). لم يُختر علاج آخر بدلاً منه.' : 'جلسة التسريب التي فُتح منها النموذج لم تعد متاحة (ربما حُذفت). لم تُختر جلسة أخرى بدلاً منها، وتاريخ التحليل لم يؤخذ منها.'}{' '}
            {unlinked ? 'اخترت المتابعة دون ربط: سيُحفظ التحليل غير مرتبط.' : `اختر ${opened.treatmentGone ? 'علاجاً' : 'جلسة'} من القائمة، أو اختر صراحة المتابعة دون ربط. لا يُحفظ التحليل قبل ذلك.`}
          </p>
          <button type="button" className="inline-flex min-h-11 items-center rounded-xl px-3 font-medium ring-1 ring-current/30 hover:bg-white/50" onClick={() => setUnlinked((value) => !value)}>
            {unlinked ? 'تراجع عن المتابعة دون ربط' : 'متابعة دون ربط'}
          </button>
        </div>
      )}
      {sameDayUnknown(form.getValues(), labs) && <SameDayPending failed={labsFailed} onRetry={onRetryLabs} />}
      {context === LINK_CONTEXT.infusion_id && <SameDayLabs patientId={patient.id} infusion={infusions.find((row) => String(row.id) === infusionValue)} labs={labs} />}
    </>
  )
  const emptyError = typeof form.formState.errors.results?.message === 'string' ? form.formState.errors.results.message : undefined
  const body = (id: SectionId) => (
    <LabSectionBody id={id} tests={tests} emptyError={emptyError} info={{ contexts, treatments, infusions, saved: { treatment_id: '', infusion_id: '' }, notices }} />
  )
  const locked = pending || uncertain || saved !== null || confirm !== null || banner?.final === true

  return (
    <>
      <LabFormFrame
        form={form}
        tests={tests}
        sections={sections}
        formRef={formRef}
        headingId={headingId}
        body={body}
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
        submit={{ label: 'حفظ التحليل', pendingLabel: 'جارٍ الحفظ…', pending, disabled: locked, hint: 'الحفظ يسجّل التحليل ونتائجه المدخلة فقط. الفارغ لا يُرسل.' }}
        cancel={{ href: back, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'بيانات التحليل التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد يكون التحليل حُفظ. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة، وقد يتكرر إن أُدخل يدوياً. «التحقق وإكمال الحفظ» يحسم الأمر دون تكرار.',
          pending: 'التحليل قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}

/* ───────────── التعديل ───────────── */

type EditBanner = Banner | { kind: 'uncertain'; checking: boolean; failed: boolean } | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: Lab; latestValues: LabFormValues; plan: MergePlan; units: { mine: Record<string, unknown>; theirs: Record<string, unknown> } }

function LabEditor({ patient, tests, contexts, treatmentRows, infusionRows, denied, labs, labsFailed, onRetryLabs, headingId, initial, onReadDenied }: Shared & { initial: Lab; onReadDenied: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const contextLabel = useContextLabel()
  const busy = useRef(false)
  const alive = useRef(true)
  const sent = useRef<Readonly<LabBody> | null>(null)
  // الأساس: النسخة التي يُعدَّل عليها (بصمتها تُرسل). لا يتغير بتحديث خلفي، بل باعتماد نسخة أحدث صراحة
  const [base, setBase] = useState(() => ({ lab: initial, values: withAllTests(labToForm(initial, tests), tests) }))
  const form = useLabForm(base.values, validationContext(tests, contexts, true, base.lab.results))
  // خيارات الربط والارتباط التاريخي من النسخة المعتمدة (base.lab)، فتتبعها بعد معالجة التعارض
  const treatments = treatmentChoices(treatmentRows, base.lab.treatment)
  const infusions = infusionChoices(infusionRows, base.lab.infusion)
  const { formRef, sections } = useLabSections(form, tests)
  const [banner, setBanner] = useState<EditBanner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [choicesMade, setChoicesMade] = useState<Record<string, Choice>>({})
  const [confirm, setConfirm] = useState<{ values: LabFormValues; lost: string[] } | null>(null)
  const [saved, setSaved] = useState(false)
  const mutation = useMutation({ mutationFn: (body: Readonly<LabBody>) => updateLab(patient.id, initial.id, body), retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const finalError = banner?.kind === 'error' && banner.final === true
  const pending = mutation.isPending || (uncertain && banner.checking) || banner?.kind === 'fetching-latest'
  const { dialog } = useWorkGuard({ page: mutation.isPending ? 'pending' : uncertain ? 'uncertain' : (form.formState.isDirty || conflict) && !saved ? 'dirty' : 'clean' })
  const payload = (values: LabFormValues, current: Lab) => toLabPayload(values, tests, { revision: current.revision, saved: current.results })
  const infusionValue = form.watch('infusion_id')
  const context = form.watch('context')

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/labs/${initial.id}`, { replace: true, state: { saved: true, edited: true } })
  }, [saved, navigate, patient.id, initial.id])

  function succeed(updated: Lab) {
    sent.current = null
    queryClient.setQueryData(labKeys.one(patient.id, updated.id), updated)
    void refreshPatient(queryClient, patient.id)
    setBanner(null)
    setSaved(true)
  }

  function review(fresh: Lab, mine: LabFormValues) {
    const latestValues = withAllTests(labToForm(fresh, tests), tests)
    const units = { mine: labUnits(mine), theirs: labUnits(latestValues) }
    setConflict({ latest: fresh, latestValues, plan: planMerge(labUnits(base.values), units.mine, units.theirs), units })
    setChoicesMade({})
    setBanner(null)
  }

  /** 409 lab_changed: النموذج يبقى، وتُجلب أحدث نسخة لعرض ما تغيّر والاختيار. لا حفظ تلقائي */
  async function loadLatest(mine: LabFormValues) {
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      const fresh = await fetchLab(patient.id, initial.id)
      if (alive.current) review(fresh, mine)
    } catch (failure) {
      if (!alive.current) return
      const apiError = toApiError(failure)
      if (apiError.status === 404) setBanner({ kind: 'error', final: true, title: 'حُذف هذا التحليل من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
      else if (apiError.status === 403) onReadDenied()
      else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  async function send(values: LabFormValues) {
    if (busy.current) return
    busy.current = true
    setGeneralErrors([])
    setBanner(null)
    const body = Object.freeze(payload(values, base.lab))
    sent.current = body
    try {
      const updated = await mutation.mutateAsync(body)
      if (alive.current) succeed(updated)
      else {
        queryClient.setQueryData(labKeys.one(patient.id, updated.id), updated)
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
      if (apiError.kind === 'conflict' && apiError.reason === 'lab_changed') {
        void loadLatest(values)
        return
      }
      if (apiError.kind === 'forbidden') {
        setBanner({ kind: 'error', final: true, title: 'لم تُحفظ التعديلات: حسابك لا يملك صلاحية تعديل التحاليل.' })
        void queryClient.invalidateQueries({ queryKey: labKeys.one(patient.id, initial.id) })
        return
      }
      if (apiError.status === 404) {
        setBanner({ kind: 'error', final: true, title: 'حُذف هذا التحليل من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
        return
      }
      const handled = handleLabWriteError(apiError, body, form, tests, sections.reveal, setGeneralErrors)
      setBanner(handled ?? { kind: 'error', title: 'لم تُحفظ التعديلات. بياناتك كما هي في النموذج، أعد المحاولة بعد قليل.' })
    } finally {
      busy.current = false
    }
  }

  function submit(values: LabFormValues) {
    if (busy.current || uncertain || conflict || finalError || !form.formState.isDirty) return
    if (sameDayUnknown(values, labs)) return
    if (deniedLink(values, base.values, denied)) {
      setGeneralErrors([DENIED_LINK])
      return
    }
    const lost = hiddenLosses(values)
    if (lost.length) {
      setConfirm({ values, lost })
      return
    }
    void send(values)
  }

  /** بعد نتيجة غير مؤكدة: GET فقط، ونقارن المحفوظ بما أُرسل. تغيّر البصمة وحده ليس دليلاً على نجاح التعديل */
  async function verify() {
    const body = sent.current
    if (!body) return
    setBanner({ kind: 'uncertain', checking: true, failed: false })
    try {
      const fresh = await fetchLab(patient.id, initial.id)
      if (!alive.current) return
      if (fresh.revision === base.lab.revision) {
        sent.current = null
        setBanner({ kind: 'error', title: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      if (sameValue({ ...body, revision: null }, { ...payload(labToForm(fresh, tests), fresh), revision: null })) {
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
        setBanner({ kind: 'error', final: true, title: 'حُذف هذا التحليل من مكان آخر، فلم تُحفظ تعديلاتك.' })
      } else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      } else setBanner({ kind: 'uncertain', checking: false, failed: true })
    }
  }

  function adoptLatest() {
    if (!conflict) return
    setBase({ lab: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    setConflict(null)
    toast.info('عُرضت النسخة المحفوظة الآن. لم يُحفظ شيء.')
  }

  /** «إبقاء تعديلاتي على النسخة الأحدث»: ما لم تلمسه من الأحدث، وما عدّلته يبقى، والمتعارض كما اخترت. لا حفظ تلقائي */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.units.mine, conflict.units.theirs, conflict.plan, choicesMade)
    if (!merged) return
    setBase({ lab: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    form.reset(withAllTests(formFromUnits(merged), tests), { keepDefaultValues: true })
    setConflict(null)
    toast.info('دُمجت تعديلاتك مع النسخة الأحدث. راجعها ثم احفظ.')
  }

  const describe = (key: string, units: Record<string, unknown>) => describeLabUnit(key, units[key], tests, contextLabel, { treatments, infusions })
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choicesMade[key] === undefined).length : 0
  const locked = pending || uncertain || saved || conflict !== null || finalError || confirm !== null
  const emptyError = typeof form.formState.errors.results?.message === 'string' ? form.formState.errors.results.message : undefined
  const notices = (
    <>
      {(base.lab.treatment?.deleted || base.lab.infusion?.deleted) && (
        <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75">
          {base.lab.treatment?.deleted ? 'العلاج' : 'جلسة التسريب'} المرتبطة بهذا التحليل حُذفت من السجل بعد الربط. يبقى الارتباط كما هو (سجل تاريخي)، ولا يمكن ربط التحليل بسجل محذوف آخر.
        </p>
      )}
      {sameDayUnknown(form.getValues(), labs) && <SameDayPending failed={labsFailed} onRetry={onRetryLabs} />}
      {context === LINK_CONTEXT.infusion_id && <SameDayLabs patientId={patient.id} infusion={infusions.find((row) => String(row.id) === infusionValue)} labs={labs} exceptId={initial.id} />}
    </>
  )
  const body = (id: SectionId) => (
    <LabSectionBody
      id={id}
      tests={tests}
      emptyError={emptyError}
      info={{ contexts, treatments, infusions, saved: { treatment_id: base.values.treatment_id, infusion_id: base.values.infusion_id }, notices }}
    />
  )

  const banners: ReactNode = (
    <>
      {base.lab.revision !== initial.revision && !conflict && (
        <p role="status" className="rounded-xl bg-myelin-500/[0.07] px-4 py-2.5 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          النموذج الآن على النسخة المحفوظة الأحدث. الحفظ يرسل بصمتها.
        </p>
      )}
      {banner?.kind === 'error' && <ErrorBanner title={banner.title} message={banner.message} />}
      {banner?.kind === 'fetching-latest' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          {banner.failed ? (
            <>
              <p className="flex-1">عُدّل هذا التحليل من مكان آخر (ربما من جلسة التسريب)، وتعذّر تحميل النسخة الأحدث لمراجعتها. بياناتك كما هي في النموذج.</p>
              <RetryButton onRetry={() => void loadLatest(form.getValues())}>إعادة تحميل النسخة الأحدث</RetryButton>
            </>
          ) : (
            <p className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              عُدّل هذا التحليل من مكان آخر. جارٍ تحميل النسخة الأحدث للمراجعة…
            </p>
          )}
        </div>
      )}
      {banner?.kind === 'uncertain' && (
        <UncertainBanner
          title="حفظ التعديلات غير مؤكد."
          body="انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال. «التحقق من النتيجة» يقرأ التحليل من الخادم فقط ولا يعيد الإرسال."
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
            عُدّل هذا التحليل من مكان آخر بعد أن فتحته (ربما من جلسة التسريب)، فلم يُحفظ شيء من تعديلاتك.
          </h2>
          {conflict.plan.fromTheirs.length > 0 && (
            <div>
              <p className="font-medium">غيّره غيرك (يؤخذ من الأحدث):</p>
              <ul className="list-disc ps-5">
                {conflict.plan.fromTheirs.map((key) => (
                  <li key={key}>
                    {labelForUnit(key, tests)}: {describe(key, conflict.units.theirs)}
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
                  <li key={key}>
                    {labelForUnit(key, tests)}: {describe(key, conflict.units.mine)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.fromTheirs.length === 0 && conflict.plan.fromMine.length === 0 && conflict.plan.conflicts.length === 0 && (
            <p>تغيّرت النسخة المحفوظة دون قيم في النموذج. اعتمد النسخة الأحدث ثم أعد الحفظ.</p>
          )}
          {conflict.plan.conflicts.length > 0 && (
            <div className="space-y-2">
              <p className="font-medium">عدّلتماه كلاكما بقيمتين مختلفتين: اختر واحدة.</p>
              {conflict.plan.conflicts.map((key) => (
                <fieldset key={key} className="rounded-xl p-3 ring-1 ring-navy-800/10">
                  <legend className="px-1 font-medium">{labelForUnit(key, tests)}</legend>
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
      <LabFormFrame
        form={form}
        tests={tests}
        sections={sections}
        formRef={formRef}
        headingId={headingId}
        body={body}
        banner={banners}
        generalErrors={generalErrors}
        locked={locked}
        submit={{
          label: 'حفظ التعديلات',
          pendingLabel: 'جارٍ الحفظ…',
          pending: mutation.isPending,
          disabled: locked || !form.formState.isDirty,
          hint: form.formState.isDirty ? 'الحفظ يرسل التحليل كاملاً ببصمة النسخة التي فتحتها.' : 'لا تعديلات بعد.',
        }}
        cancel={{ href: `/patients/${patient.id}/labs/${initial.id}`, label: 'إلغاء' }}
        onValid={submit}
      />
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'تعديلات التحليل لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون التعديلات حُفظت. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة. «التحقق من النتيجة» يحسم الأمر دون إعادة إرسال.',
          pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </>
  )
}
