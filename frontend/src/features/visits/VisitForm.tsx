import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { errorPaths, focusFirstInvalid } from '../../components/form/formUtils'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { Section } from '../../components/form/Section'
import { SectionNav, type NavSection } from '../../components/form/SectionNav'
import { toApiError } from '../../lib/apiError'
import { formatTime } from '../../lib/format'
import { localizeServerMessage } from '../../lib/serverMessages'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { isActive, isDone, type Appointment } from '../appointments/api'
import { formatDay } from '../appointments/dates'
import type { Lookups } from '../lookups/api'
import { lookupOptions, useLookupLabel } from '../lookups/hooks'
import { isUncertain, newAttemptKey } from '../patients/api'
import type { PatientRecord } from '../patients/records/api'
import type { EdssPoint } from '../patients/workspace/api'
import { createVisit, refreshAfterVisit, type PatientTreatment, type VisitAttempt } from './api'
import { VisitDetailsSection } from './components/VisitDetailsSection'
import { DecisionSection, NeuroSection, NotesSection, OrdersSection, SinceLastSection, SymptomsSection, TreatmentSection } from './components/VisitSections'
import {
  emptyVisitForm,
  formPathForServerKey,
  INDEPENDENT,
  labelForPath,
  SECTION_IDS,
  sectionOf,
  toVisitPayload,
  visitFormSchema,
  type SectionId,
  type VisitFormValues,
  type VisitRules,
} from './visitValues'

const SECTIONS: { id: SectionId; number: string; title: string; description: string }[] = [
  { id: 'visit', number: '01', title: 'بيانات الزيارة', description: 'الموعد الذي تكمله الزيارة، والمستشفى والتاريخ والنوع والطبيب.' },
  { id: 'since', number: '02', title: 'الحالة منذ الزيارة السابقة', description: 'نعم / لا / غير معروف، وملاحظة لكل سؤال.' },
  { id: 'treatment', number: '03', title: 'العلاج والحالة العامة', description: 'العلاج وقت الزيارة والالتزام والوزن والعمل والتدخين.' },
  { id: 'neuro', number: '04', title: 'التقييم العصبي وEDSS', description: 'FS وEDSS والمشي وT25FW وSDMT وPHQ-9.' },
  { id: 'symptoms', number: '05', title: 'تقييم الأعراض والوظائف', description: 'درجة كل عرض من 0 إلى 3.' },
  { id: 'decision', number: '06', title: 'حالة المرض والقرار العلاجي', description: 'يُسجَّل القرار فقط، دون تغيير سجل العلاج.' },
  { id: 'orders', number: '07', title: 'الفحوص والإحالات المطلوبة', description: 'اختيار متعدد، وتفاصيل اختيارية لكل طلب.' },
  { id: 'notes', number: '08', title: 'الملاحظات وموعد المتابعة', description: 'الملاحظات السريرية، وموعد متابعة قادم اختياري.' },
]

const anchor = (id: string) => `visit-${id}`

type Banner =
  | { kind: 'error'; title: string; message?: string }
  /** أُرسلت الزيارة ولم يصل جواب مؤكد: النموذج مقفل حتى تُعاد المحاولة نفسها بمفتاحها */
  | { kind: 'uncertain'; checking: boolean; again: boolean }

/** ما وصل من الاستقبال عن الموعد الذي فُتحت منه الزيارة: معرّفه وبصمته وما عُرض منه، دون بيانات المريض */
export type ReceptionAppointment = Pick<Appointment, 'id' | 'revision' | 'appointment_date' | 'appointment_time' | 'appointment_type' | 'visit_type' | 'status'>

type Props = {
  patient: PatientRecord
  lookups: Lookups
  today: string
  appointments: UseQueryResult<Appointment[]>
  treatments: UseQueryResult<PatientTreatment[]>
  lastEdss: EdssPoint | null | undefined
  /** الموعد الذي طُلب فتح الزيارة عليه (من الاستقبال)، كما عُرض هناك */
  start: { appointmentId: number | null; shown: ReceptionAppointment | null }
  doctorDefault: string
  backTo: { href: string; label: string }
  from: 'reception' | 'workspace'
}

/** مواعيد المتابعة النشطة للمريض في يوم الزيارة: وحدها تُكمَل بزيارة. التسريب لا يُكمَل من هنا أبداً */
const candidatesOn = (rows: Appointment[], date: string) =>
  rows.filter((row) => row.appointment_type === 'follow_up' && row.appointment_date === date && isActive(row.status) && !isDone(row))

export function VisitForm({ patient, lookups, today, appointments, treatments, lastEdss, start, doctorDefault, backTo, from }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const attempt = useRef<VisitAttempt | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [saved, setSaved] = useState<{ id: number; replayed: boolean } | null>(null)
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => Object.fromEntries(SECTION_IDS.map((id) => [id, true])) as Record<SectionId, boolean>)
  const codes = useMemo(
    () => ({
      questions: lookupOptions(lookups, 'visit_question').map((option) => option.code),
      symptoms: lookupOptions(lookups, 'symptom').map((option) => option.code),
      orders: lookupOptions(lookups, 'order_type').map((option) => option.code),
      referrals: lookupOptions(lookups, 'referral_specialty').map((option) => option.code),
    }),
    [lookups],
  )

  // الموعد المطلوب من الاستقبال: يُختار فقط إن كان ما زال موعد متابعة نشطاً اليوم لهذا المريض
  const startCandidate = start.appointmentId === null ? null : (candidatesOn(appointments.data ?? [], today).find((row) => row.id === start.appointmentId) ?? null)
  const [linked, setLinked] = useState<Appointment | null>(() => (startCandidate && start.shown ? { ...startCandidate, ...start.shown } : startCandidate))
  const startNotice =
    start.appointmentId !== null && startCandidate === null
      ? 'الموعد الذي فُتحت منه الزيارة لم يعد موعد متابعة نشطاً اليوم لهذا المريض (ربما أُلغي أو نُقل أو اكتمل)، فلم يُختر. راجع مواعيد المريض قبل الحفظ.'
      : null

  // قواعد التحقق التي تتغير مع البيانات (مواعيد اليوم، والأيام المحجوزة): تُقرأ لحظة التحقق
  const rulesRef = useRef<VisitRules>({ today, candidates: null, takenDates: new Set() })
  const form = useForm<VisitFormValues>({
    defaultValues: emptyVisitForm(codes, {
      today,
      hospitalId: patient.hospital_id,
      appointment: startCandidate ? String(startCandidate.id) : '',
      visitType: startCandidate?.visit_type && lookupOptions(lookups, 'visit_type').some((option) => option.code === startCandidate.visit_type) ? startCandidate.visit_type : undefined,
    }),
    resolver: (values, context, options) => zodResolver(visitFormSchema(rulesRef.current))(values, context, options),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { formState, handleSubmit, setError, setFocus } = form
  const visitDate = useWatch({ control: form.control, name: 'visit_date' })
  const choiceValue = useWatch({ control: form.control, name: 'appointment' })

  const rows = appointments.data
  const candidates = rows ? candidatesOn(rows, visitDate) : null
  const latest = linked ? rows?.find((row) => row.id === linked.id) : undefined
  const changed = linked && latest && latest.revision !== linked.revision && choiceValue === String(linked.id) ? latest : null
  // أيام فيها موعد متابعة محجوز: الموعد القادم لا يُكرَّر فيها ولا يُكتب فوقه
  const upcoming = (rows ?? []).filter((row) => row.appointment_date > today && isActive(row.status)).sort((a, b) => a.appointment_date.localeCompare(b.appointment_date))
  const takenDates = new Set(upcoming.filter((row) => row.appointment_type === 'follow_up').map((row) => row.appointment_date))
  const candidateIds = candidates?.map((row) => row.id).join(',') ?? null
  const takenKey = [...takenDates].join(',')
  useEffect(() => {
    rulesRef.current = { today, candidates: candidateIds === null ? null : candidateIds.split(',').filter(Boolean).map(Number), takenDates: new Set(takenKey.split(',').filter(Boolean)) }
  }, [today, candidateIds, takenKey])

  const mutation = useMutation({ mutationFn: createVisit, retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const busy = mutation.isPending || (uncertain && banner.checking)
  const { dialog } = useWorkGuard({
    page: busy ? 'pending' : uncertain ? 'uncertain' : formState.isDirty && saved === null ? 'dirty' : 'clean',
  })

  // بعد الحفظ تصبح الصفحة «نظيفة» في عرض أول، ثم يُنتقل إلى ملخص الزيارة دون تحذير مغادرة.
  // الرجوع لا يعيد النموذج: الانتقال يستبدل صفحة الإدخال
  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/visits/${saved.id}`, { replace: true, state: { saved: true, replayed: saved.replayed, from } })
  }, [saved, navigate, patient.id, from])

  const paths = errorPaths(formState.errors)
  const sectionErrors = paths.reduce<Record<SectionId, number>>(
    (counts, path) => ({ ...counts, [sectionOf(path)]: counts[sectionOf(path)] + 1 }),
    Object.fromEntries(SECTION_IDS.map((id) => [id, 0])) as Record<SectionId, number>,
  )
  const totalErrors = paths.length + generalErrors.length
  const nav: NavSection[] = SECTIONS.map((section) => ({
    id: anchor(section.id),
    number: section.number,
    title: section.title,
    errors: sectionErrors[section.id],
    required: section.id === 'visit',
  }))

  function choose(value: string) {
    const row = candidates?.find((candidate) => String(candidate.id) === value) ?? null
    setLinked(row)
    form.clearErrors('appointment')
  }

  function adopt() {
    if (!latest) return
    setLinked(latest)
    form.clearErrors('appointment')
  }

  function goTo(id: string) {
    const section = SECTIONS.find((item) => anchor(item.id) === id)
    if (section) flushSync(() => setOpen((current) => ({ ...current, [section.id]: true })))
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    document.getElementById(`${id}-heading`)?.focus({ preventScroll: true })
  }

  function revealErrors(errorList: string[]) {
    flushSync(() =>
      setOpen((current) => {
        const next = { ...current }
        for (const path of errorList) next[sectionOf(path)] = true
        return next
      }),
    )
    focusFirstInvalid(formRef.current)
  }

  function focusField(path: string) {
    const section = sectionOf(path)
    flushSync(() => setOpen((current) => ({ ...current, [section]: true })))
    const root = document.getElementById(anchor(section))
    try {
      setFocus(path as keyof VisitFormValues)
    } catch {
      // الحقول المركّبة لا مرجع واحداً لها
    }
    let target = document.activeElement instanceof HTMLElement && root?.contains(document.activeElement) ? document.activeElement : null
    if (!target) {
      target =
        root?.querySelector<HTMLElement>('input[aria-invalid="true"]:not([type="radio"]), select[aria-invalid="true"], textarea[aria-invalid="true"], [aria-invalid="true"] input') ?? null
      target?.focus({ preventScroll: true })
    }
    target?.scrollIntoView({ block: 'center' })
  }

  /** رفض نهائي يخص الموعد المرتبط: بيانات الطبيب تبقى، وتُجلب آخر حالة للموعد ليقرر */
  function appointmentConflict(reason: string | null) {
    void appointments.refetch()
    const message =
      reason === 'appointment_changed'
        ? 'تغيّر الموعد المرتبط من محطة أخرى بعد أن فُتح للزيارة. راجع آخر حالة له في القسم 01، ثم اعتمده أو احفظها زيارة مستقلة.'
        : reason === 'appointment_done'
          ? 'اكتمل الموعد المرتبط بزيارة أو تسريبة أخرى. اختر «زيارة مستقلة» إن كانت هذه زيارة منفصلة.'
          : 'أُلغي الموعد المرتبط أو سُجّل غياب المريض عنه من محطة أخرى. راجعه، أو احفظها «زيارة مستقلة».'
    setError('appointment', { type: 'server', message })
    setBanner({ kind: 'error', title: 'لم تُحفظ الزيارة، وبياناتك كما هي في النموذج.', message })
    revealErrors(['appointment'])
  }

  function send(current: VisitAttempt, retry: boolean) {
    if (submitting.current) return
    submitting.current = true
    setGeneralErrors([])
    mutation.mutate(current, {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: ({ record, replayed }) => {
        attempt.current = null
        void refreshAfterVisit(queryClient, patient.id)
        setBanner(null)
        setSaved({ id: record.id, replayed })
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (isUncertain(apiError)) {
          setBanner({ kind: 'uncertain', checking: false, again: retry })
          return
        }
        // جواب نهائي: المحاولة انتهت دون حفظ، والحفظ التالي محاولة جديدة بمفتاح جديد
        attempt.current = null
        if (apiError.kind === 'validation') {
          const errorList: string[] = []
          const general: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(key, current.body)
            const message = localizeServerMessage(messages[0] ?? '', key, path ? labelForPath(path, label) : null)
            if (path) {
              setError(path as keyof VisitFormValues, { type: 'server', message })
              errorList.push(path)
            } else general.push(key === 'idempotency_key' ? 'تعارضت محاولة الحفظ مع محاولة سابقة. أعد الحفظ.' : message)
          }
          setGeneralErrors(general)
          setBanner({ kind: 'error', title: 'لم تُحفظ الزيارة. راجع الحقول المعلّمة، وبقية البيانات كما هي في النموذج.' })
          revealErrors(errorList)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          setBanner(null)
          toast.error('انتهت الجلسة ولم تُحفظ الزيارة. سجّل الدخول ثم أعد إدخالها.')
          return
        }
        if (apiError.kind === 'forbidden') {
          setBanner({ kind: 'error', title: 'لم تُحفظ الزيارة: حسابك لا يملك صلاحية تسجيل الزيارات الطبية.' })
          return
        }
        if (apiError.kind === 'conflict' && apiError.reason === 'deleted') {
          setBanner({
            kind: 'error',
            title: 'تبيّن أن هذه المحاولة حفظت الزيارة، ثم حُذفت بعد ذلك، فلم تُحفظ من جديد.',
            message: 'بياناتك ما زالت في النموذج. احفظها مجدداً إن كانت مطلوبة.',
          })
          return
        }
        if (apiError.kind === 'conflict') {
          appointmentConflict(apiError.reason)
          return
        }
        if (apiError.status === 404) {
          setBanner({ kind: 'error', title: 'لم يعد ملف هذا المريض موجوداً (ربما حُذف)، فلم تُحفظ الزيارة.' })
          return
        }
        setBanner({ kind: 'error', title: `لم تُحفظ الزيارة. ${apiError.message}` })
      },
    })
  }

  function submit(values: VisitFormValues) {
    if (submitting.current || uncertain) return
    setBanner(null)
    const chosen = values.appointment !== '' && values.appointment !== INDEPENDENT
    if (chosen && (changed || !linked || String(linked.id) !== values.appointment)) {
      setError('appointment', { type: 'manual', message: 'تغيّر الموعد المختار: اعتمده كما هو الآن، أو اختر «زيارة مستقلة»، ثم احفظ.' })
      revealErrors(['appointment'])
      return
    }
    const link = chosen && linked ? { id: linked.id, revision: linked.revision } : null
    attempt.current = Object.freeze({ key: newAttemptKey(), patientId: patient.id, body: Object.freeze(toVisitPayload(values, link, codes)) })
    send(attempt.current, false)
  }

  /** بعد جواب غير مؤكد: الطلب نفسه بالمفتاح نفسه. إن كان قد حُفظ يعيده الخادم ولا يكرره */
  function confirmAttempt() {
    if (!attempt.current) return
    setBanner({ kind: 'uncertain', checking: true, again: false })
    send(attempt.current, true)
  }

  const describe = (row: Appointment) =>
    [
      formatDay(row.appointment_date),
      formatTime(row.appointment_time),
      label('appointment_type', row.appointment_type),
      row.visit_type ? label('visit_type', row.visit_type) : null,
      label('appointment_status', row.status),
    ]
      .filter(Boolean)
      .join(' · ')

  const upcomingList = (
    <div className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm">
      <p className="font-medium text-navy-800/80">مواعيد المريض القادمة</p>
      {rows === undefined ? (
        <p className="text-navy-800/55">{appointments.isError ? 'تعذّر تحميل المواعيد القادمة.' : 'جارٍ التحميل…'}</p>
      ) : upcoming.length === 0 ? (
        <p className="text-navy-800/55">لا مواعيد قادمة محجوزة.</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-navy-800/75">
          {upcoming.map((row) => (
            <li key={row.id}>{describe(row)}</li>
          ))}
        </ul>
      )}
    </div>
  )

  const choice = {
    candidates,
    error: appointments.isError && !rows ? appointments.error.message : null,
    onRetry: () => void appointments.refetch(),
    linked,
    changed,
    onChoose: choose,
    onAdopt: adopt,
  }

  const bodies: Record<SectionId, ReactNode> = {
    visit: (
      <>
        {startNotice && (
          <p role="alert" className="mb-4 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            {startNotice}
          </p>
        )}
        <VisitDetailsSection lookups={lookups} today={today} doctorDefault={doctorDefault} choice={choice} />
      </>
    ),
    since: <SinceLastSection lookups={lookups} />,
    treatment: (
      <TreatmentSection
        lookups={lookups}
        treatments={{ pending: treatments.isPending, error: treatments.isError ? treatments.error.message : null, onRetry: () => void treatments.refetch(), data: treatments.data }}
      />
    ),
    neuro: <NeuroSection lookups={lookups} lastEdss={lastEdss} />,
    symptoms: <SymptomsSection lookups={lookups} />,
    decision: <DecisionSection lookups={lookups} />,
    orders: <OrdersSection lookups={lookups} />,
    notes: <NotesSection upcoming={upcomingList} minNext={nextDay(visitDate)} />,
  }

  return (
    <FormProvider {...form}>
      <div className="lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-6">
        <aside className="mb-4 lg:mb-0">
          <SectionNav sections={nav} onGo={goTo} stickyClass="lg:top-14" />
        </aside>

        <form
          ref={formRef}
          noValidate
          aria-labelledby="new-visit-heading"
          onSubmit={(event) => void handleSubmit(submit, (errors) => revealErrors(errorPaths(errors)))(event)}
          className="min-w-0 space-y-3"
        >
          {banner?.kind === 'error' && (
            <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
              <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">{banner.title}</p>
                {banner.message && <p>{banner.message}</p>}
                {generalErrors.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </div>
            </div>
          )}

          {banner?.kind === 'uncertain' && (
            <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <div className="flex items-start gap-3">
                <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                <div className="space-y-1 leading-relaxed">
                  <p className="font-semibold">حفظ الزيارة غير مؤكد.</p>
                  <p>
                    انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد تكون الزيارة قد حُفظت واكتمل موعدها. النموذج مقفل حتى يتأكد الحفظ.
                    «التحقق وإكمال الحفظ» يرسل الزيارة نفسها: إن كانت قد حُفظت يعيدها الخادم ولا يكررها.
                  </p>
                  {banner.again && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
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
                      {labelForPath(path, label)}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          {/* أثناء الحفظ أو عدم التأكد: القيم مقفلة حتى لا يختلف المحفوظ عما يظهر */}
          <fieldset disabled={busy || uncertain || saved !== null} className="min-w-0 space-y-3">
            <legend className="sr-only">بيانات الزيارة</legend>
            {SECTIONS.map(({ id, number, title, description }) => (
              <Section
                key={id}
                id={anchor(id)}
                number={number}
                title={title}
                description={description}
                kind={id === 'visit' ? 'required' : 'optional'}
                open={open[id]}
                onToggle={id === 'visit' ? undefined : () => setOpen((current) => ({ ...current, [id]: !current[id] }))}
                errorCount={sectionErrors[id]}
              >
                {bodies[id]}
              </Section>
            ))}
          </fieldset>

          <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-t-xl lg:px-4">
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
              <p className="me-auto text-xs text-navy-800/60">
                {totalErrors > 0 ? (
                  <span className="text-sm font-medium text-crimson-600" aria-live="polite">
                    {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
                  </span>
                ) : (
                  'الحفظ ينشئ زيارة طبية، ويكمل الموعد المختار في القسم 01.'
                )}
              </p>
              <Link
                to={backTo.href}
                className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
              >
                إلغاء
              </Link>
              <button
                type="submit"
                disabled={busy || uncertain || saved !== null}
                className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
                {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ الزيارة'}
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
          dirty: 'بيانات الزيارة التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة. لا تُحفظ الزيارة مسودةً.',
          uncertain: 'قد تكون الزيارة حُفظت واكتمل موعدها. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة، وقد تتكرر إن أُدخلت يدوياً. «التحقق وإكمال الحفظ» يحسم الأمر دون تكرار.',
          pending: 'الزيارة قيد الإرسال الآن. انتظر حتى يصل رد الخادم، فالمغادرة في هذه اللحظة تترك الحفظ غير مؤكد.',
        }}
      />
    </FormProvider>
  )
}

/** أول يوم يقبله الموعد القادم: بعد تاريخ الزيارة */
function nextDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}
