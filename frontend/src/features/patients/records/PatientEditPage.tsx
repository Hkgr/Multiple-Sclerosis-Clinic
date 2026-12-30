import { useEffect, useMemo, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CircleAlert, Info, LoaderCircle } from 'lucide-react'
import { FormProvider, useForm, type FieldErrors } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { Section } from '../../../components/form/Section'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { usePageTitle } from '../../../lib/usePageTitle'
import { useWorkGuard } from '../../../lib/useWorkGuard'
import type { Lookups } from '../../lookups/api'
import { useLookupLabel, useLookups } from '../../lookups/hooks'
import { patientKeys } from '../api'
import { usePermissions } from '../../auth/hooks'
import {
  formPathForServerKey,
  labelForPath,
  patientFormSchema,
  sectionOf,
  toDiagnosisPayload,
  toHistoryPayload,
  toUpdatePayload,
  type PatientFormValues,
  type SectionId,
  type UpdateBody,
} from '../registration/patientValues'
import { BasisSection, ConsentSection, CoreFields, DiagnosisSection, HistorySection, ListsSection, PersonalSection } from '../registration/sections'
import { diagnosisTarget, fetchPatient, isDiagnosisChanged, recordKeys, saveDiagnosis, updateHistory, updatePatient, type DiagnosisTarget, type PatientRecord } from './api'
import { DiagnosisConflict } from './DiagnosisConflict'
import { useDiagnosisConflict } from './useDiagnosisConflict'
import { backLink, currentDiagnosis, parseId } from './display'
import { formFromRecord } from './editValues'
import { usePatient } from './hooks'
import { NotFound } from './PatientIdentity'

/** أجزاء الحفظ: لكل منها طلبه على الخادم وصلاحيته */
type Block = 'basic' | 'history' | 'diagnosis'
const BLOCK_ORDER: Block[] = ['basic', 'history', 'diagnosis']
const BLOCK_NAMES: Record<Block, string> = { basic: 'البيانات الأساسية', history: 'تاريخ المرض', diagnosis: 'التشخيص' }

type EditSection = {
  id: Exclude<SectionId, 'consent'> | 'consent'
  number: string
  title: string
  description: string
  Body: typeof CoreFields
  /** clinical: يحتاج clinical.manage */
  clinical?: boolean
}

// الأرقام نفسها في نموذج التسجيل
const SECTIONS: EditSection[] = [
  { id: 'core', number: '01', title: 'البيانات الأساسية', description: 'الهوية والمستشفى وتاريخ التسجيل.', Body: CoreFields },
  { id: 'personal', number: '02', title: 'المعلومات الشخصية والاجتماعية', description: 'التواصل والسكن والعمل والقياسات وحالة المتابعة.', Body: PersonalSection },
  { id: 'lists', number: '03', title: 'السوابق المرضية والحساسية والأدوية', description: '«لم يُسجّل» يبقى مختلفاً عن «لا يوجد».', Body: ListsSection },
  { id: 'history', number: '04', title: 'تاريخ المرض', description: 'أول عرض والنوبة الأولى والانتكاسات قبل التسجيل.', Body: HistorySection, clinical: true },
  {
    id: 'diagnosis',
    number: '05',
    title: 'التشخيص ونمط المرض',
    description: 'تصحيح التشخيص الحالي أو استكماله: النمط ونشاط المرض وتاريخ التشخيص.',
    Body: DiagnosisSection,
    clinical: true,
  },
  {
    id: 'basis',
    number: '06',
    title: 'أساس التشخيص',
    description: 'معايير McDonald 2024 والانتشار في المكان والزمن والأدلة. نتائج الفحوص لا تُعدَّل هنا.',
    Body: BasisSection,
    clinical: true,
  },
  { id: 'consent', number: '07', title: 'الموافقة البحثية', description: 'موافقة صريحة. نسخة الموافقة الموقّعة من المرفقات.', Body: ConsentSection },
]

/** القسم الذي يظهر فيه الحقل في صفحة التعديل: التشخيص نفسه في 05 لا في 01 */
function sectionFor(path: string): SectionId {
  const root = path.split('.')[0]
  return root === 'diagnosis' || root === 'diagnosis_other' ? 'diagnosis' : sectionOf(path)
}

function blockOf(root: string): Block {
  const section = sectionFor(root)
  if (section === 'history') return 'history'
  if (section === 'diagnosis' || section === 'basis') return 'diagnosis'
  return 'basic'
}

/** فشل جزء بعد أن حُفظ ما قبله: يُقال بالضبط ما حُفظ وما لم يُحفظ، ومعه آخر ملف أعاده الخادم */
class BlockError extends Error {
  readonly block: Block
  readonly saved: Block[]
  readonly cause: unknown
  readonly latest: PatientRecord

  constructor(block: Block, saved: Block[], cause: unknown, latest: PatientRecord) {
    super('block failed')
    this.block = block
    this.saved = saved
    this.cause = cause
    this.latest = latest
  }
}

type FormRoot = keyof PatientFormValues

/** الحالة الإنجابية المعتمدة وبصمتها معاً، كما كانتا لحظة الحفظ أو فتح التأكيد */
type StatusPin = { status: string; revision: string }
/** جلب الحالة المحفوظة الآن بعد 409: جارٍ أو فشل. لا حفظ ولا تأكيد مسح حتى يكتمل */
type StatusFetch = { failed: boolean; mine: string; prefix: string }

function pick(source: PatientFormValues, roots: readonly FormRoot[]): Partial<PatientFormValues> {
  return Object.fromEntries(roots.map((root) => [root, source[root]])) as Partial<PatientFormValues>
}

function errorPaths(errors: FieldErrors, prefix = ''): string[] {
  const paths: string[] = []
  for (const [key, value] of Object.entries(errors)) {
    if (!value || typeof value !== 'object') continue
    const path = prefix ? `${prefix}.${key}` : key
    if ('message' in value && typeof value.message === 'string') paths.push(path)
    else paths.push(...errorPaths(value as FieldErrors, path))
  }
  return paths
}

export default function PatientEditPage() {
  usePageTitle('تعديل بيانات المريض')
  const id = parseId(useParams().patientId)
  const patient = usePatient(id)
  const lookups = useLookups()

  if (id === null) return <NotFound />

  return (
    <div className="mx-auto max-w-4xl">
      <Link to={`/patients/${id}`} className={backLink}>
        <ArrowRight className="size-4" aria-hidden="true" />
        العودة إلى ملف المريض
      </Link>
      <h1 id="edit-patient-heading" className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
        تعديل بيانات المريض
      </h1>

      {patient.isPending || lookups.isPending ? (
        <div role="status" aria-label="جارٍ تحميل بيانات المريض" className="mt-4 space-y-4">
          <Skeleton className="h-72 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : patient.isError ? (
        toApiError(patient.error).status === 404 ? (
          <NotFound />
        ) : toApiError(patient.error).status === 403 ? (
          <Card className="mt-4">
            <p role="alert" className="text-sm font-medium text-crimson-600">
              لا تملك صلاحية الاطلاع على بيانات هذا المريض.
            </p>
          </Card>
        ) : (
          <Card className="mt-4">
            <InlineError message={`تعذّر تحميل بيانات المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
          </Card>
        )
      ) : lookups.isError ? (
        <Card className="mt-4">
          <InlineError message={`تعذّر تحميل القوائم. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : (
        // القيم الأولى من المحفوظ عند فتح الصفحة. تحديث الملف في الخلفية لا يمسح ما يُكتب
        <EditForm key={patient.data.id} record={patient.data} lookups={lookups.data} />
      )}
    </div>
  )
}

function EditForm({ record, lookups }: { record: PatientRecord; lookups: Lookups }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { can } = usePermissions()
  const clinical = can('clinical.manage')
  const sections = SECTIONS.filter((section) => !section.clinical || clinical)
  const formRef = useRef<HTMLFormElement>(null)
  // التشخيص الحالي الذي يُصحَّح كما كان عند فتح الصفحة (معرّفه وبصمته): تحديث الملف لا يغيّره،
  // والخادم يرفض (409) تصحيحاً لنسخة تغيّرت بعده. مريض بلا تشخيص: يُنشأ أول مرة، ثم يُصحَّح هو
  const diagnosis = useRef<DiagnosisTarget | null>(diagnosisTarget(currentDiagnosis(record)))
  const { conflict, review, clear } = useDiagnosisConflict(record.id)
  // التشخيص الذي رُفض تصحيحه، للعرض أثناء المراجعة
  const [refused, setRefused] = useState<DiagnosisTarget | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  // حفظ ينتظر تأكيد مسح الحالة الإنجابية بتصحيح الجنس إلى ذكر
  const [pendingClear, setPendingClear] = useState<{ values: PatientFormValues; blocks: Block[]; pin: StatusPin } | null>(null)
  const [statusFetch, setStatusFetch] = useState<StatusFetch | null>(null)
  // رقم آخر محاولة جلب: رد محاولة أقدم يُتجاهل
  const fetchAttempt = useRef(0)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  // الصلاحيات ثابتة طوال الجلسة: schema واحد للنموذج
  const [schema] = useState(() => patientFormSchema([], 'edit', clinical))
  const defaults = useMemo(() => formFromRecord(record), [record])

  const form = useForm<PatientFormValues>({
    defaultValues: defaults,
    resolver: zodResolver(schema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { formState, handleSubmit, setError, setValues, resetDefaultValues } = form
  const dirtyRoots = Object.keys(formState.dirtyFields)
  // القيم المحفوظة التي يُقاس عليها «المعدَّل»: تتقدّم بعد كل جزء يحفظه الخادم
  const baseline = useRef<PatientFormValues>(defaults)
  // بصمة الحالة الإنجابية كما فُتحت: تبويب الحمل يعدّلها أيضاً، فلا يكتب هذا النموذج فوق ما حفظه غيره
  const statusRevision = useRef(record.reproductive_revision)
  // نسخة منها للعرض: تبطل نافذة تأكيد فُتحت على بصمة أقدم
  const [adoptedRevision, setAdoptedRevision] = useState(record.reproductive_revision)
  const label = useLookupLabel()

  function adoptRevision(revision: string) {
    statusRevision.current = revision
    setAdoptedRevision(revision)
  }

  const pinStatus = (): StatusPin => ({ status: baseline.current.reproductive_status, revision: statusRevision.current })

  /**
   * الحالة الإنجابية تُرسل فقط إن غيّرها المستخدم هنا، ومعها بصمتها. لم تتغير: لا تُرسل، فيبقى ما حفظه غيره.
   * تصحيح الجنس إلى ذكر: الخادم يمسحها.
   */
  function guardStatus(body: UpdateBody, values: PatientFormValues, pin: StatusPin): UpdateBody {
    const { reproductive_status: status, ...rest } = body
    // تصحيح الجنس إلى ذكر يمسح حالة محفوظة: تغيير صريح، بالبصمة المثبّتة مع قيمتها وتأكيد المستخدم
    if (values.sex !== 'female' && pin.status !== '') return { ...rest, reproductive_status: null, reproductive_revision: pin.revision, clear_reproductive_status: true }
    const changed = values.sex === 'female' && values.reproductive_status !== pin.status
    return changed ? { ...rest, reproductive_status: status ?? null, reproductive_revision: pin.revision } : rest
  }

  /** الجنس صار ذكراً والحالة الإنجابية المحفوظة غير فارغة: الحفظ يمسحها */
  const clearsStatus = (values: PatientFormValues) => values.sex !== 'female' && baseline.current.reproductive_status !== ''

  /**
   * رُفضت قراءة ملف المريض (403): لا يبقى معروضاً ولا في الذاكرة. يُفرَّغ ملفه وكل ما تحته من الكاش ويُعاد طلبه،
   * فتعرض الصفحة رفض القراءة بدل النموذج القديم.
   */
  function readDenied() {
    void queryClient.resetQueries({ queryKey: recordKeys.patient(record.id) })
  }

  /**
   * 409 reproductive_status_changed: لم يُكتب شيء. تُجلب الحالة المحفوظة الآن (الحفظ وتأكيد المسح ممنوعان أثناء الجلب)،
   * وتُعرض في الحقل مع بصمتها، ويقرر المستخدم ثم يعيد الحفظ. رد محاولة أقدم يُتجاهل.
   */
  async function adoptLatestStatus(mine: string, prefix: string) {
    const statusName = (value: string | null | undefined) => (value ? (label('reproductive_status', value) ?? value) : 'غير مسجّلة')
    const attempt = ++fetchAttempt.current
    setStatusFetch({ failed: false, mine, prefix })
    setBanner(null)
    try {
      const latest = await fetchPatient(record.id)
      if (attempt !== fetchAttempt.current) return
      adoptRevision(latest.reproductive_revision)
      const value = latest.reproductive_status ?? ''
      baseline.current = { ...baseline.current, reproductive_status: value }
      setValues({ reproductive_status: value })
      resetDefaultValues(baseline.current)
      setStatusFetch(null)
      setBanner(
        `${prefix}عدّل مستخدم آخر الحالة الإنجابية إلى «${statusName(latest.reproductive_status)}» بعد أن فتحت النموذج، فلم يُحفظ شيء من «البيانات الأساسية». ` +
          `الحقل يعرض الحالة المحفوظة الآن (كان اختيارك «${statusName(mine)}»). راجعها ثم أعد الحفظ.`,
      )
    } catch (error) {
      if (attempt !== fetchAttempt.current) return
      if (toApiError(error).status === 403) {
        setStatusFetch(null)
        readDenied()
        return
      }
      setStatusFetch({ failed: true, mine, prefix })
    }
  }

  /**
   * يجعل أجزاءً من النموذج مطابقة لملف أعاده الخادم: قيمها (ومنها المخفية غير المسجّلة في النموذج مثل
   * finding_details، والشرطية، ومعرّفات الأسطر الجديدة record_id) وقيمها الأصلية معاً، فتصبح غير معدّلة.
   * بقية النموذج تبقى كما أدخلها المستخدم، ومعدّلة إن كانت معدّلة.
   */
  function rebase(server: PatientRecord, blocks: Block[]) {
    const fresh = formFromRecord(server)
    const roots = (Object.keys(fresh) as FormRoot[]).filter((root) => blocks.includes(blockOf(root)))
    const adopted = pick(fresh, roots)
    baseline.current = { ...baseline.current, ...adopted }
    // الحالة الإنجابية من «البيانات الأساسية»: تُعتمد قيمتها وبصمتها من الرد نفسه. اعتماد التشخيص وحده لا يمسّها
    if (blocks.includes('basic')) adoptRevision(server.reproductive_revision)
    setValues(adopted)
    resetDefaultValues(baseline.current)
  }

  /** الأجزاء المعدّلة فقط، بالترتيب. إعادة جزء حُفظ قبل فشل ما بعده لا تكرر شيئاً */
  async function saveBlocks({ values, blocks, pin }: { values: PatientFormValues; blocks: Block[]; pin: StatusPin }): Promise<PatientRecord> {
    let latest = record
    const saved: Block[] = []
    for (const block of blocks) {
      try {
        if (block === 'basic') latest = await updatePatient(record.id, guardStatus(toUpdatePayload(values), values, pin))
        else if (block === 'history') latest = await updateHistory(record.id, toHistoryPayload(values))
        else {
          latest = await saveDiagnosis(record.id, diagnosis.current, toDiagnosisPayload(values))
          diagnosis.current = diagnosisTarget(currentDiagnosis(latest)) ?? diagnosis.current
        }
      } catch (error) {
        if (saved.length > 0) {
          queryClient.setQueryData(recordKeys.patient(record.id), latest)
          // تُعلَّم قديمة دون جلب فوري: جلب في الخلفية يفشل (انقطاع أثناء مراجعة تعارض التشخيص مثلاً)
          // كان يحوّل ملف المريض المعروض إلى حالة خطأ تستبدل النموذج وما فيه من قيم غير محفوظة
          void queryClient.invalidateQueries({ queryKey: patientKeys.all, refetchType: 'none' })
        }
        throw new BlockError(block, saved, error, latest)
      }
      saved.push(block)
    }
    return latest
  }

  const mutation = useMutation({ mutationFn: saveBlocks, retry: false })

  const { dialog } = useWorkGuard({
    page: mutation.isPending ? 'pending' : formState.isDirty && !mutation.isSuccess ? 'dirty' : 'clean',
  })

  // بعد الحفظ تصبح الصفحة «نظيفة» في عرض أول، ثم يُنتقل إلى الملف دون تحذير مغادرة
  useEffect(() => {
    if (mutation.isSuccess) void navigate(`/patients/${record.id}`)
  }, [mutation.isSuccess, navigate, record.id])

  const paths = errorPaths(formState.errors)
  const counts = paths.reduce<Record<string, number>>((all, path) => ({ ...all, [sectionFor(path)]: (all[sectionFor(path)] ?? 0) + 1 }), {})
  const totalErrors = paths.length + generalErrors.length

  /** الأجزاء المعدّلة عن آخر ما حفظه الخادم فقط: ما حُفظ في محاولة سابقة لا يُعاد إرساله */
  function submit(values: PatientFormValues) {
    if (statusFetch !== null) return
    const changed = new Set(dirtyRoots.map(blockOf))
    const blocks = BLOCK_ORDER.filter((block) => changed.has(block) && (block === 'basic' || clinical))
    if (blocks.length === 0) {
      toast.info('لا تعديلات لحفظها.')
      return
    }
    if (blocks.includes('basic') && clearsStatus(values)) {
      if (!clinical) {
        setBanner('تصحيح الجنس إلى ذكر يمسح الحالة الإنجابية المحفوظة، وهذا يحتاج صلاحية البيانات السريرية. لم يُحفظ شيء.')
        return
      }
      setPendingClear({ values, blocks, pin: pinStatus() })
      return
    }
    run(values, blocks)
  }

  function run(values: PatientFormValues, blocks: Block[], pin: StatusPin = pinStatus()) {
    // أثناء مراجعة التعارض زر الحفظ معطّل، و«حفظ قيمي فوق آخر نسخة» يرسل التشخيص وحده بعد إغلاقها
    if (mutation.isPending || statusFetch !== null) return
    setBanner(null)
    setGeneralErrors([])
    mutation.mutate(
      { values, blocks, pin },
      {
        onSuccess: (saved) => {
          queryClient.setQueryData(recordKeys.patient(saved.id), saved)
          void queryClient.invalidateQueries({ queryKey: patientKeys.all })
          void queryClient.invalidateQueries({ queryKey: ['alerts'] })
          toast.success('حُفظت تعديلات بيانات المريض.')
        },
        onError: (error) => {
          const { block, saved, cause, latest } = error instanceof BlockError ? error : new BlockError('basic', [], error, record)
          const apiError = toApiError(cause)
          // ما حُفظ قبل الفشل يُقال صراحة، ويصير هو الأصل (بمعرّفات الخادم): الإعادة لا ترسله ثانية
          if (saved.length > 0) rebase(latest, saved)
          const done = saved.length > 0 ? `حُفظ ${saved.map((item) => `«${BLOCK_NAMES[item]}»`).join(' و')}، ` : ''
          const failed = saved.length === 0 && block === 'basic' ? 'لم تُحفظ التعديلات' : `${saved.length > 0 ? 'و' : ''}لم يُحفظ «${BLOCK_NAMES[block]}»`
          if (block === 'diagnosis' && isDiagnosisChanged(apiError)) {
            // القيم باقية في النموذج، ومراجعة آخر نسخة قبل أي إعادة
            if (saved.length > 0) setBanner(`${done}${failed}.`)
            setRefused(diagnosis.current)
            void review()
            return
          }
          if (block === 'basic' && apiError.status === 403 && apiError.reason === 'reproductive_status_forbidden') {
            setBanner(`${done}لم تُحفظ «البيانات الأساسية»: تغيير الحالة الإنجابية يحتاج صلاحية البيانات السريرية.`)
            return
          }
          if (block === 'basic' && apiError.kind === 'conflict' && apiError.reason === 'reproductive_status_changed') {
            void adoptLatestStatus(values.reproductive_status, done)
            return
          }
          if (apiError.kind === 'validation') {
            const general: string[] = []
            for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
              // طلبا التاريخ والتشخيص يرجعان المفاتيح دون بادئة القسم
              const serverKey = block === 'history' ? `history.${key}` : block === 'diagnosis' ? `diagnosis.${key}` : key
              const path = formPathForServerKey(serverKey, values, [])
              const message = localizeServerMessage(messages[0] ?? '', key, path ? labelForPath(path) : null)
              if (path) setError(path as keyof PatientFormValues, { type: 'server', message })
              else general.push(message)
            }
            setGeneralErrors(general)
            setBanner(`${done}${failed}. راجع الحقول المعلّمة، وبقية ما أدخلته باقٍ في النموذج.`)
            focusFirstInvalid(formRef.current)
            return
          }
          if (apiError.kind === 'forbidden') {
            setBanner(`${done}${failed}: حسابك لا يملك صلاحية تعديل ${block === 'basic' ? 'بيانات المرضى' : 'البيانات السريرية'}.`)
            return
          }
          if (apiError.status === 404) {
            setBanner(`${done}${failed}: لم يعد هذا السجل موجوداً (ربما حُذف).`)
            return
          }
          if (apiError.kind === 'unauthenticated') {
            toast.error(`انتهت الجلسة. ${done}${failed}. سجّل الدخول ثم أعد التعديل.`)
            return
          }
          // كل طلب يرسل حالة قسمه كاملة، فإعادته بعد انقطاع لا تكرر شيئاً
          setBanner(`${done}لم يتأكد حفظ «${BLOCK_NAMES[block]}». ${apiError.message} أعد الحفظ: الإعادة آمنة ولا تكرر شيئاً.`)
        },
      },
    )
  }

  /**
   * بعد مراجعة التعارض: قيم التشخيص كما هي، على آخر نسخة من التشخيص نفسه.
   * التشخيص وحده يُرسل: لا يُكتب فوق بيانات أخرى للمريض ربما عدّلها غيرك أثناء المراجعة.
   */
  function saveMine(latest: PatientRecord) {
    const next = diagnosisTarget(currentDiagnosis(latest))
    if (!next || next.id !== refused?.id) return
    diagnosis.current = next
    setRefused(null)
    clear()
    void handleSubmit((values) => run(values, ['diagnosis']), () => focusFirstInvalid(formRef.current))()
  }

  /**
   * بعد مراجعة التعارض: كل قيم التشخيص وأساسه من آخر نسخة (أو التشخيص الحالي الجديد)، ومنها المخفية
   * والشرطية، وتصبح هي الأصل فلا تُعدّ معدّلة. بقية ما أدخله المستخدم ولم يُحفظ يبقى كما هو.
   */
  function takeLatest(latest: PatientRecord) {
    diagnosis.current = diagnosisTarget(currentDiagnosis(latest))
    rebase(latest, ['diagnosis'])
    setRefused(null)
    clear()
    setBanner(null)
  }

  return (
    <FormProvider {...form}>
      <p className="mt-1 text-sm leading-relaxed text-navy-800/65">
        <bdi className="font-semibold tabular-nums">{record.code}</bdi> · {record.full_name}
      </p>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-mist-100/70 px-3 py-2.5 text-sm leading-relaxed text-navy-800/75">
        <Info className="mt-0.5 size-4 shrink-0 text-myelin-600" aria-hidden="true" />
        {clinical
          ? 'تُحفظ الأقسام التي عدّلتها فقط. القسمان 05 و06 يصحّحان التشخيص الحالي أو يستكملانه. نتائج الفحوص التشخيصية لا تُعدَّل من هذه الصفحة.'
          : 'هنا البيانات الأساسية وقوائمها. تاريخ المرض والتشخيص يعدّلهما من يملك صلاحية البيانات السريرية.'}
      </p>

      <form
        ref={formRef}
        noValidate
        aria-labelledby="edit-patient-heading"
        onSubmit={(event) => void handleSubmit(submit, () => focusFirstInvalid(formRef.current))(event)}
        className="mt-4 space-y-3"
      >
        {conflict && refused && (
          <DiagnosisConflict
            conflict={conflict}
            target={refused}
            busy={mutation.isPending}
            onRetryReview={() => void review()}
            onSaveMine={saveMine}
            onTakeLatest={takeLatest}
          />
        )}
        {statusFetch && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            {statusFetch.failed ? (
              <>
                <span className="min-w-0 flex-1">
                  {statusFetch.prefix}عدّل مستخدم آخر الحالة الإنجابية بعد أن فتحت النموذج، فلم يُحفظ شيء من «البيانات الأساسية»، وتعذّر جلب الحالة الحالية. تعديلاتك
                  باقية، ولا يُحفظ شيء قبل مراجعة الحالة الحالية. أعد المحاولة.
                </span>
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium ring-1 ring-gold-500/50 hover:bg-gold-400/20"
                  onClick={() => void adoptLatestStatus(statusFetch.mine, statusFetch.prefix)}
                >
                  إعادة المحاولة
                </button>
              </>
            ) : (
              <>
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                عدّل مستخدم آخر الحالة الإنجابية بعد أن فتحت النموذج، فلم يُحفظ شيء. جارٍ جلب الحالة المحفوظة الآن…
              </>
            )}
          </div>
        )}
        {banner && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">{banner}</p>
              {generalErrors.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          </div>
        )}

        <fieldset disabled={mutation.isPending || mutation.isSuccess} className="min-w-0 space-y-3">
          <legend className="sr-only">بيانات المريض</legend>
          {sections.map(({ id, number, title, description, Body }) => {
            // أثناء مراجعة تعارض التشخيص (جلباً أو فشلاً أو جاهزة): «حفظ قيمي فوق آخر نسخة» يرسل التشخيص وحده
            // ثم يغادر الصفحة، فالأقسام الأخرى مقفلة حتى لا يُكتب فيها ما يضيع. قيمها غير المحفوظة باقية
            const locked = conflict !== null && id !== 'diagnosis' && id !== 'basis'
            return (
              <Section
                key={id}
                id={`section-${id}`}
                number={number}
                title={title}
                description={description}
                kind={id === 'core' ? 'required' : 'optional'}
                open
                errorCount={counts[id] ?? 0}
              >
                <fieldset disabled={locked} aria-describedby={locked ? `section-${id}-locked` : undefined} className="min-w-0">
                  {locked && (
                    <p id={`section-${id}-locked`} className="mb-3 text-xs font-medium text-navy-800/65">
                      مقفل حتى تحسم تعارض التشخيص أعلاه. قيمه كما هي.
                    </p>
                  )}
                  <Body lookups={lookups} mode="edit" statusLocked={!clinical} />
                </fieldset>
              </Section>
            )
          })}
        </fieldset>

        <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-t-xl lg:px-4">
          <div className="flex flex-wrap items-center justify-end gap-3">
            {totalErrors > 0 && (
              <p className="me-auto text-sm font-medium text-crimson-600" aria-live="polite">
                {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
              </p>
            )}
            <Link
              to={`/patients/${record.id}`}
              className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
            >
              إلغاء
            </Link>
            <button
              type="submit"
              disabled={mutation.isPending || mutation.isSuccess || conflict !== null || statusFetch !== null}
              className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={pendingClear !== null}
        title="مسح الحالة الإنجابية"
        confirmLabel="تصحيح الجنس ومسح الحالة"
        // تغيّرت الحالة المعتمدة بعد فتح النافذة: التأكيد القديم لا يمسح حالة لم يرها المستخدم
        error={pendingClear && pendingClear.pin.revision !== adoptedRevision ? 'تغيّرت الحالة الإنجابية المعتمدة بعد فتح هذه النافذة. ألغِ، وراجع الحالة الحالية، ثم أعد الحفظ لتأكيد مسحها من جديد.' : null}
        confirmDisabled={pendingClear !== null && (pendingClear.pin.revision !== adoptedRevision || statusFetch !== null)}
        onConfirm={() => {
          const next = pendingClear
          if (!next || next.pin.revision !== statusRevision.current || statusFetch !== null) return
          setPendingClear(null)
          run(next.values, next.blocks, next.pin)
        }}
        onCancel={() => setPendingClear(null)}
      >
        <p>
          تصحيح الجنس إلى ذكر يمسح الحالة الإنجابية المحفوظة («{pendingClear ? (label('reproductive_status', pendingClear.pin.status) ?? pendingClear.pin.status) : ''}»). إن
          عدّلها مستخدم آخر منذ فتحت النموذج، لن يُحفظ شيء وتُعرض الحالة الحالية.
        </p>
      </ConfirmDialog>
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'التعديلات التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون التعديلات حُفظت. أعد الحفظ للتأكد.',
          pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </FormProvider>
  )
}
