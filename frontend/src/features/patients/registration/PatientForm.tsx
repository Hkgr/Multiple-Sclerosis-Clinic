import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, type FieldErrors } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { Section } from '../../../components/form/Section'
import { SectionNav, type NavSection } from '../../../components/form/SectionNav'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { useWorkGuard } from '../../../lib/useWorkGuard'
import type { Lookups } from '../../lookups/api'
import { createPatient, isUncertain, newAttemptKey, patientKeys, type JsonBody, type SavedPatient } from '../api'
import {
  emptyPatientForm,
  formPathForServerKey,
  labelForPath,
  patientFormSchema,
  SECTION_IDS,
  sectionOf,
  toPayload,
  type PatientFormValues,
  type SectionId,
} from './patientValues'
import { BasisSection, ConsentSection, CoreFields, DiagnosisSection, HistorySection, ListsSection, PersonalSection } from './sections'

type SectionConfig = { id: SectionId; number: string; title: string; description: string; Body: typeof CoreFields }

const SECTIONS: SectionConfig[] = [
  { id: 'core', number: '01', title: 'البيانات الأساسية', description: 'الحقول الستة المطلوبة لحفظ المريض.', Body: CoreFields },
  { id: 'personal', number: '02', title: 'المعلومات الشخصية والاجتماعية', description: 'التواصل والسكن والعمل والقياسات وحالة المتابعة.', Body: PersonalSection },
  { id: 'lists', number: '03', title: 'السوابق المرضية والحساسية والأدوية', description: '«لم يُسجّل» يبقى مختلفاً عن «لا يوجد».', Body: ListsSection },
  { id: 'history', number: '04', title: 'تاريخ المرض', description: 'أول عرض والنوبة الأولى والانتكاسات قبل التسجيل.', Body: HistorySection },
  { id: 'diagnosis', number: '05', title: 'التشخيص ونمط المرض', description: 'النمط ونشاط المرض وتاريخ التشخيص.', Body: DiagnosisSection },
  { id: 'basis', number: '06', title: 'أساس التشخيص والفحوص التشخيصية', description: 'معايير McDonald 2024 ونتائج OCB وKFLC والأضداد وVEP وOCT.', Body: BasisSection },
  { id: 'consent', number: '07', title: 'الموافقة البحثية والمرفقات', description: 'موافقة صريحة، ونسخة موقّعة اختيارية.', Body: ConsentSection },
]

const anchor = (id: string) => `section-${id}`

/** كل مسارات الأخطاء في النموذج، بما فيها المتداخلة */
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

type Banner =
  | { kind: 'error'; message: string }
  /** الطلب أُرسل ولم يصل جواب مؤكد. النموذج مقفل حتى يُعاد الطلب نفسه بمفتاحه */
  | { kind: 'uncertain'; checking: boolean; message?: string }

/** محاولة الحفظ الحالية: إعادة إرسالها بالمفتاح نفسه لا تُنشئ مريضاً ثانياً */
type Attempt = { key: string; payload: JsonBody; consentFile: File | null }

export type SavedRegistration = { patient: SavedPatient; replayed: boolean; consentFile: File | null }

type PatientFormProps = { lookups: Lookups; onSaved: (saved: SavedRegistration) => void; cancelTo: string }

export function PatientForm({ lookups, onSaved, cancelTo }: PatientFormProps) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const attempt = useRef<Attempt | null>(null)
  const testRules = lookups.diagnostic_tests
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(SECTION_IDS.map((id) => [id, true])) as Record<SectionId, boolean>)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const schema = useMemo(() => patientFormSchema(testRules), [testRules])
  const testNames = useMemo(
    () => Object.fromEntries((lookups.options.diagnostic_test ?? []).map((option) => [option.code, option.label_ar])),
    [lookups.options.diagnostic_test],
  )

  const form = useForm<PatientFormValues>({
    defaultValues: emptyPatientForm(testRules),
    resolver: zodResolver(schema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false, // التركيز يدوياً بعد فتح القسم
  })
  const { formState, handleSubmit, setError, setFocus } = form

  const mutation = useMutation({ mutationFn: (current: Attempt) => createPatient(current.payload, current.key), retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const busy = mutation.isPending || (uncertain && banner.checking)

  // أثناء الإرسال لا مغادرة، والحفظ غير المؤكد يحتاج تحذيراً لأن المغادرة تُضيّع مفتاح المحاولة
  const { dialog } = useWorkGuard({
    page: busy ? 'pending' : uncertain ? 'uncertain' : formState.isDirty && !mutation.isSuccess ? 'dirty' : 'clean',
  })

  const paths = errorPaths(formState.errors)
  const sectionErrors = paths.reduce<Record<SectionId, number>>(
    (counts, path) => ({ ...counts, [sectionOf(path)]: counts[sectionOf(path)] + 1 }),
    Object.fromEntries(SECTION_IDS.map((id) => [id, 0])) as Record<SectionId, number>,
  )
  const totalErrors = paths.length + generalErrors.length

  const nav: NavSection[] = [
    ...SECTIONS.map((section) => ({
      id: anchor(section.id),
      number: section.number,
      title: section.title,
      errors: sectionErrors[section.id],
      required: section.id === 'core',
    })),
    { id: 'section-assessment', number: '08', title: 'التقييم العصبي الأساسي', note: 'بعد الحفظ' },
  ]

  function goTo(id: string) {
    const section = SECTIONS.find((item) => anchor(item.id) === id)
    if (section) flushSync(() => setOpen((current) => ({ ...current, [section.id]: true })))
    const target = document.getElementById(id)
    target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true })
  }

  /** يفتح الأقسام التي فيها أخطاء ثم ينقل التركيز لأول حقل خاطئ */
  function revealErrors(errorList: string[]) {
    flushSync(() => {
      setOpen((current) => {
        const next = { ...current }
        for (const path of errorList) next[sectionOf(path)] = true
        return next
      })
    })
    focusFirstInvalid(formRef.current)
  }

  /** من ملخص الأخطاء: يفتح القسم وينقل التركيز إلى الحقل نفسه */
  function focusField(path: string) {
    const section = sectionOf(path)
    flushSync(() => setOpen((current) => ({ ...current, [section]: true })))
    const root = document.getElementById(anchor(section))
    try {
      setFocus(path as keyof PatientFormValues)
    } catch {
      // الحقول المركّبة (مثل الاختيار المتعدد) لا مرجع واحداً لها
    }
    let target = document.activeElement instanceof HTMLElement && root?.contains(document.activeElement) ? document.activeElement : null
    if (!target) {
      target = root?.querySelector<HTMLElement>('input[aria-invalid="true"]:not([type="radio"]), select[aria-invalid="true"], textarea[aria-invalid="true"], fieldset[aria-invalid="true"] input') ?? null
      target?.focus({ preventScroll: true })
    }
    target?.scrollIntoView({ block: 'center' })
  }

  function saved(patient: SavedPatient, replayed: boolean, consentFile: File | null) {
    attempt.current = null
    void queryClient.invalidateQueries({ queryKey: patientKeys.all })
    void queryClient.invalidateQueries({ queryKey: ['alerts'] })
    onSaved({ patient, replayed, consentFile })
  }

  function send(current: Attempt, values: PatientFormValues | null) {
    if (submitting.current) return
    submitting.current = true
    setGeneralErrors([])

    mutation.mutate(current, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: ({ record, replayed }) => saved(record, replayed, current.consentFile),
      onError: (error) => {
        const apiError = toApiError(error)
        if (isUncertain(apiError)) {
          setBanner({ kind: 'uncertain', checking: false, message: values === null ? 'ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.' : undefined })
          return
        }
        // جواب نهائي: المحاولة انتهت، والحفظ التالي محاولة جديدة بمفتاح جديد
        attempt.current = null
        if (apiError.kind === 'validation') {
          const snapshot = values ?? form.getValues()
          const errorList: string[] = []
          const general: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(key, snapshot, testRules)
            const label = path ? labelForPath(path, testNames) : null
            const message = localizeServerMessage(messages[0] ?? '', key, label)
            if (path) {
              setError(path as keyof PatientFormValues, { type: 'server', message })
              errorList.push(path)
            } else {
              general.push(message)
            }
          }
          setGeneralErrors(general)
          setBanner({ kind: 'error', message: 'لم يُحفظ المريض. راجع الحقول المعلّمة، وبقية البيانات محفوظة في النموذج.' })
          revealErrors(errorList)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          // آلية المشروع: إفراغ الجلسة يعيد إلى /login. الطلب رُفض فلم يُحفظ شيء، فلا يبقى التحقق معلّقاً
          setBanner(null)
          toast.error('انتهت الجلسة ولم يُحفظ المريض. سجّل الدخول ثم أعد التسجيل.')
          return
        }
        if (apiError.kind === 'forbidden') {
          setBanner({ kind: 'error', message: 'لم يُحفظ المريض: حسابك لا يملك صلاحية تسجيل المرضى والتشخيص.' })
          return
        }
        if (apiError.kind === 'conflict') {
          // المحاولة سجّلت المريض فعلاً، ثم حُذف سجله: لا يُعرض نجاح، ولا يُنشأ من جديد تلقائياً
          setBanner({
            kind: 'error',
            message:
              'تبيّن أن هذه المحاولة سجّلت المريض، ثم حُذف سجله بعد ذلك، فلم يُسجَّل من جديد. الرقم الوطني ما زال محجوزاً للسجل المحذوف: يستطيع من يملك صلاحية الحذف استعادته.',
          })
          return
        }
        setBanner({ kind: 'error', message: `لم يُحفظ المريض. ${apiError.message}` })
      },
    })
  }

  function submit(values: PatientFormValues) {
    if (submitting.current || uncertain) return
    setBanner(null)
    const consentFile = values.research_consent === 'yes' ? values.consent_file : null
    attempt.current = { key: newAttemptKey(), payload: toPayload(values, testRules), consentFile }
    send(attempt.current, values)
  }

  /** بعد جواب غير مؤكد: الطلب نفسه بالمفتاح نفسه. إن كان قد حُفظ يعيده الخادم ولا يكرره */
  function confirmAttempt() {
    if (!attempt.current) return
    setBanner({ kind: 'uncertain', checking: true })
    send(attempt.current, null)
  }

  return (
    <FormProvider {...form}>
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
        <aside className="mb-4 lg:mb-0">
          <SectionNav sections={nav} onGo={goTo} />
        </aside>

        <form
          ref={formRef}
          noValidate
          aria-labelledby="new-patient-heading"
          onSubmit={(event) => void handleSubmit(submit, (errors) => revealErrors(errorPaths(errors)))(event)}
          className="min-w-0 space-y-3"
        >
          {banner?.kind === 'error' && (
            <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
              <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">{banner.message}</p>
                {generalErrors.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </div>
            </div>
          )}

          {uncertain && (
            <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <div className="flex items-start gap-3">
                <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                <div className="space-y-1 leading-relaxed">
                  <p className="font-semibold">الحفظ غير مؤكد.</p>
                  <p>
                    انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد يكون المريض قد سُجّل. النموذج مقفل حتى يتأكد الحفظ.
                    «التحقق وإكمال الحفظ» يرسل المحاولة نفسها: إن كانت قد حُفظت يعيدها الخادم كما هي ولا يكررها.
                  </p>
                  {banner.message && <p className="font-medium">{banner.message}</p>}
                </div>
              </div>
              <button
                type="button"
                onClick={confirmAttempt}
                disabled={banner.checking}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
              >
                {banner.checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
                {banner.checking ? 'جارٍ التحقق…' : 'التحقق وإكمال الحفظ'}
              </button>
            </div>
          )}

          {totalErrors > 1 && (
            <nav aria-label="ملخص الأخطاء" className="rounded-2xl bg-white p-4 text-sm ring-1 ring-crimson-500/25">
              <p className="mb-2 font-semibold text-crimson-600">{totalErrors} حقول تحتاج مراجعة:</p>
              <ul className="flex flex-wrap gap-2">
                {paths.map((path) => (
                  <li key={path}>
                    <button
                      type="button"
                      onClick={() => focusField(path)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-crimson-500/[0.06] px-2.5 text-crimson-600 hover:bg-crimson-500/10 focus-visible:outline-2 focus-visible:outline-crimson-500"
                    >
                      <span className="text-xs tabular-nums opacity-70">{SECTIONS.find((section) => section.id === sectionOf(path))?.number}</span>
                      {labelForPath(path, testNames)}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {/* أثناء الحفظ أو عدم التأكد: القيم مقفلة حتى لا يختلف المحفوظ عما يظهر */}
          <fieldset disabled={busy || uncertain} className="min-w-0 space-y-3">
            <legend className="sr-only">بيانات المريض</legend>
            {SECTIONS.map(({ id, number, title, description, Body }) => (
              <Section
                key={id}
                id={anchor(id)}
                number={number}
                title={title}
                description={description}
                kind={id === 'core' ? 'required' : 'optional'}
                open={open[id]}
                onToggle={id === 'core' ? undefined : () => setOpen((current) => ({ ...current, [id]: !current[id] }))}
                errorCount={sectionErrors[id]}
              >
                <Body lookups={lookups} />
              </Section>
            ))}
          </fieldset>

          <section id="section-assessment" aria-labelledby="section-assessment-heading" className="scroll-mt-24 rounded-2xl bg-white/60 px-5 py-3.5 ring-1 ring-navy-800/[0.06]">
            <h2 id="section-assessment-heading" tabIndex={-1} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 focus-visible:outline-3 focus-visible:outline-myelin-500/40">
              <span aria-hidden="true" className="font-display text-sm font-semibold text-myelin-600 tabular-nums">
                08
              </span>
              <span className="font-display text-base font-semibold text-navy-800/70">التقييم العصبي الأساسي</span>
              <span className="text-xs text-navy-800/55">يُضاف بعد حفظ المريض، وهو اختياري.</span>
            </h2>
          </section>

          {/* الحفظ والإلغاء متاحان دائماً دون المرور بالأقسام */}
          <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-t-xl lg:px-4">
            <div className="flex flex-wrap items-center justify-end gap-3">
              {totalErrors > 0 && (
                <p className="me-auto text-sm font-medium text-crimson-600" aria-live="polite">
                  {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
                </p>
              )}
              <Link
                to={cancelTo}
                className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
              >
                إلغاء
              </Link>
              <button
                type="submit"
                disabled={busy || uncertain}
                className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ المريض'}
              </button>
            </div>
          </div>
        </form>
      </div>
      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'بيانات المريض التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد يكون المريض حُفظ. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة، وقد يتكرر التسجيل إن أُعيد يدوياً. «التحقق وإكمال الحفظ» يحسم الأمر دون تكرار.',
          pending: 'بيانات المريض قيد الإرسال الآن. انتظر حتى يصل رد الخادم، فالمغادرة في هذه اللحظة تترك الحفظ غير مؤكد.',
        }}
      />
    </FormProvider>
  )
}
