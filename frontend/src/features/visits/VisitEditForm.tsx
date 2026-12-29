import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { CalendarCheck2, CircleAlert, Info, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { useForm, useWatch } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { RadioChips, SelectField, TextField, type Option } from '../../components/form/fields'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { toApiError } from '../../lib/apiError'
import { formatEdss, formatTime } from '../../lib/format'
import { localizeServerMessage } from '../../lib/serverMessages'
import { useWorkGuard } from '../../lib/useWorkGuard'
import { isActive, type Appointment } from '../appointments/api'
import { formatDay } from '../appointments/dates'
import type { Lookups } from '../lookups/api'
import { lookupOptions, useLookupLabel } from '../lookups/hooks'
import { isUncertain } from '../patients/api'
import { ASSESSMENT_LABELS, hasAssessmentContent } from '../patients/registration/assessmentValues'
import type { UpdateBody } from '../patients/registration/patientValues'
import type { PatientRecord } from '../patients/records/api'
import type { EdssPoint } from '../patients/workspace/api'
import { fetchVisit, refreshAfterVisit, updateVisit, visitKeys, type PatientTreatment, type Visit } from './api'
import { useVisitSections } from './components/useVisitSections'
import { VisitFormFrame } from './components/VisitFormFrame'
import { DecisionSection, NeuroSection, NotesSection, OrdersSection, SinceLastSection, SymptomsSection, TreatmentSection } from './components/VisitSections'
import { applyMerge, planMerge, sameValue, type Choice, type MergePlan } from './visitMerge'
import {
  formFromUnits,
  formPathForServerKey,
  labelForPath,
  labelForUnit,
  nextModeOf,
  toVisitUpdatePayload,
  visitFormSchema,
  visitToForm,
  visitUnits,
  type SectionId,
  type VisitFormValues,
  type VisitRules,
} from './visitValues'

type Banner =
  | { kind: 'error'; title: string; message?: string; final?: boolean }
  /** أُرسل التعديل ولم يصل جواب مؤكد: لا نجاح ولا فشل قبل GET، ولا إعادة إرسال تلقائية */
  | { kind: 'uncertain'; checking: boolean; failed: boolean }
  /** تغيّرت الزيارة على الخادم (409 visit_changed): تُجلب أحدث نسخة دون إغلاق النموذج */
  | { kind: 'fetching-latest'; failed: boolean }

type Conflict = { latest: Visit; latestValues: VisitFormValues; mine: VisitFormValues; plan: MergePlan; units: { mine: Record<string, unknown>; theirs: Record<string, unknown> } }

type Props = {
  patient: PatientRecord
  lookups: Lookups
  /** الزيارة كما فُتح عليها النموذج: تُجمَّد هنا، فلا يستبدلها تحديث الخلفية */
  initial: Visit
  latest: Visit | undefined
  today: string
  appointments: UseQueryResult<Appointment[]>
  treatments: UseQueryResult<PatientTreatment[]>
  edssHistory: EdssPoint[] | undefined
  /** رفض الخادم قراءة الزيارة (403) في طلب مباشر: الصفحة تُخفي البيانات والنموذج، فلا حفظ ولا إعادة إرسال */
  onReadDenied: () => void
}

/** قيمة محفوظة لم تعد في القوائم (موقوفة): تبقى خياراً ظاهراً باسمها، فلا تضيع ولا تُستبدل بصمت */
function withSavedLookups(lookups: Lookups, visit: Visit): Lookups {
  const saved: [string, (string | null | undefined)[]][] = [
    ['visit_type', [visit.visit_type]],
    ['visit_adherence', [visit.adherence]],
    ['employment_status', [visit.employment_status]],
    ['smoking_status', [visit.smoking_status]],
    ['disease_status', [visit.disease_status]],
    ['treatment_decision', [visit.treatment_decision]],
    ['visit_question', visit.answers.map((row) => row.question)],
    ['yes_no_unknown', visit.answers.map((row) => row.answer)],
    ['symptom', visit.symptoms.map((row) => row.symptom)],
    ['order_type', visit.orders.map((row) => row.order_type)],
    ['referral_specialty', visit.referrals.map((row) => row.specialty)],
    ['walking_aid', [visit.assessment?.walking_aid]],
    ['phq9_severity', [visit.assessment?.phq9_severity]],
    ['color_vision', [visit.assessment?.color_vision_right, visit.assessment?.color_vision_left]],
  ]
  const options = { ...lookups.options }
  for (const [category, codes] of saved) {
    const list = options[category] ?? []
    const missing = [...new Set(codes.filter((code): code is string => Boolean(code) && !list.some((option) => option.code === code)))]
    if (missing.length) options[category] = [...list, ...missing.map((code) => ({ code, label_ar: `${code} (غير متاح حالياً)`, label_en: code }))]
  }
  const doctors =
    visit.doctor_id != null && !lookups.doctors.some((doctor) => doctor.id === visit.doctor_id)
      ? [...lookups.doctors, { id: visit.doctor_id, name: `${visit.doctor_name ?? `مستخدم ${visit.doctor_id}`} (غير نشط حالياً)` }]
      : lookups.doctors
  const hospitals = lookups.hospitals.some((hospital) => hospital.id === visit.hospital_id)
    ? lookups.hospitals
    : [...lookups.hospitals, { id: visit.hospital_id, code: String(visit.hospital_id), name_ar: `مستشفى ${visit.hospital_id} (غير متاح حالياً)`, name_en: '' }]
  return { ...lookups, options, doctors, hospitals }
}

export function VisitEditForm({ patient, lookups: activeLookups, initial, latest, today, appointments, treatments, edssHistory, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const submitting = useRef(false)
  const sent = useRef<Readonly<UpdateBody> | null>(null)
  const codes = useMemo(
    () => ({
      questions: lookupOptions(activeLookups, 'visit_question').map((option) => option.code),
      symptoms: lookupOptions(activeLookups, 'symptom').map((option) => option.code),
      orders: lookupOptions(activeLookups, 'order_type').map((option) => option.code),
      referrals: lookupOptions(activeLookups, 'referral_specialty').map((option) => option.code),
    }),
    [activeLookups],
  )
  // الأساس: النسخة التي يُعدَّل عليها (بصمتها تُرسل). لا يتغير إلا باعتماد نسخة أحدث صراحة
  const [base, setBase] = useState(() => ({ visit: initial, values: visitToForm(initial, codes) }))
  const lookups = useMemo(() => withSavedLookups(activeLookups, base.visit), [activeLookups, base.visit])
  const mode = nextModeOf(base.visit.next_appointment)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [adoptAsk, setAdoptAsk] = useState(false)
  const [confirm, setConfirm] = useState<{ values: VisitFormValues; reasons: string[] } | null>(null)
  const [saved, setSaved] = useState(false)

  const rulesRef = useRef<VisitRules>({ today, candidates: [], takenDates: new Set(), linking: false })
  const form = useForm<VisitFormValues>({
    defaultValues: base.values,
    resolver: (values, context, options) => zodResolver(visitFormSchema(rulesRef.current))(values, context, options),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { formState, setError } = form
  const { formRef, sections } = useVisitSections(form)
  const visitDate = useWatch({ control: form.control, name: 'visit_date' })

  // أيام فيها موعد متابعة نشط آخر: لا يُكرَّر فيها الموعد القادم. موعد هذه الزيارة القادم نفسه مستثنى (يُنقل ولا يُكرَّر)
  const rows = appointments.data
  const ownNext = base.visit.next_appointment?.id ?? null
  const upcoming = (rows ?? []).filter((row) => row.appointment_date > today && isActive(row.status)).sort((a, b) => a.appointment_date.localeCompare(b.appointment_date))
  const takenKey = upcoming
    .filter((row) => row.appointment_type === 'follow_up' && row.id !== ownNext)
    .map((row) => row.appointment_date)
    .join(',')
  useEffect(() => {
    rulesRef.current = { today, candidates: [], takenDates: new Set(takenKey.split(',').filter(Boolean)), linking: false }
  }, [today, takenKey])

  const mutation = useMutation({ mutationFn: (body: Readonly<UpdateBody>) => updateVisit(patient.id, base.visit.id, body), retry: false })
  const uncertain = banner?.kind === 'uncertain'
  const finalError = banner?.kind === 'error' && banner.final === true
  const busy = mutation.isPending || (uncertain && banner.checking) || banner?.kind === 'fetching-latest'
  const { dialog } = useWorkGuard({ page: mutation.isPending ? 'pending' : uncertain ? 'uncertain' : (formState.isDirty || conflict) && !saved ? 'dirty' : 'clean' })
  const remoteChanged = latest !== undefined && latest.revision !== base.visit.revision && conflict === null

  useEffect(() => {
    if (saved) void navigate(`/patients/${patient.id}/visits/${base.visit.id}`, { replace: true, state: { saved: true, edited: true } })
  }, [saved, navigate, patient.id, base.visit.id])

  function succeed(updated: Visit) {
    sent.current = null
    queryClient.setQueryData(visitKeys.one(patient.id, updated.id), updated)
    void refreshAfterVisit(queryClient, patient.id)
    setBanner(null)
    setSaved(true)
  }

  /** 409 visit_changed: النموذج يبقى، وتُجلب أحدث نسخة لعرض ما تغيّر والاختيار */
  async function loadLatest(mine: VisitFormValues) {
    setBanner({ kind: 'fetching-latest', failed: false })
    try {
      const fresh = await fetchVisit(patient.id, base.visit.id)
      const latestValues = visitToForm(fresh, codes)
      const units = { mine: visitUnits(mine), theirs: visitUnits(latestValues) }
      setConflict({ latest: fresh, latestValues, mine, plan: planMerge(visitUnits(base.values), units.mine, units.theirs), units })
      setChoices({})
      setBanner(null)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الزيارة من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
      else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      }
      else setBanner({ kind: 'fetching-latest', failed: true })
    }
  }

  function send(values: VisitFormValues) {
    if (submitting.current) return
    submitting.current = true
    setGeneralErrors([])
    setBanner(null)
    const body = Object.freeze(toVisitUpdatePayload(values, codes, base.visit.revision, { mode, current: base.visit.next_appointment }))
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
        if (apiError.kind === 'validation') {
          const errorList: string[] = []
          const general: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(key, body)
            const message = localizeServerMessage(messages[0] ?? '', key, path ? labelForPath(path, label) : null)
            if (path) {
              setError(path as keyof VisitFormValues, { type: 'server', message })
              errorList.push(path)
            } else general.push(message)
          }
          setGeneralErrors(general)
          setBanner({ kind: 'error', title: 'لم تُحفظ التعديلات. راجع الحقول المعلّمة، وبقية البيانات كما هي في النموذج.' })
          sections.reveal(errorList)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          toast.error('انتهت الجلسة ولم تُحفظ التعديلات. سجّل الدخول ثم أعد فتح الزيارة.')
          return
        }
        if (apiError.kind === 'forbidden') {
          // رفض الكتابة وحدها: القيم تبقى ظاهرة لمن يحق له قراءتها. تُعاد قراءة الزيارة، فإن رُفضت القراءة أيضاً أُخفيت الصفحة
          setBanner({ kind: 'error', final: true, title: 'لم تُحفظ التعديلات: حسابك لا يملك صلاحية تعديل الزيارات الطبية.' })
          void queryClient.invalidateQueries({ queryKey: visitKeys.one(patient.id, base.visit.id) })
          return
        }
        if (apiError.status === 404) {
          setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الزيارة من مكان آخر، فلم تُحفظ تعديلاتك.', message: 'ما أدخلته ما زال ظاهراً للمراجعة فقط.' })
          return
        }
        if (apiError.kind === 'conflict' && apiError.reason === 'visit_changed') {
          void loadLatest(values)
          return
        }
        if (apiError.kind === 'conflict' && apiError.reason === 'appointment_linked') {
          const message = 'الزيارة مرتبطة بالموعد الذي أكملته، فلا يتغير تاريخها. أعد التاريخ كما كان، أو احذف الزيارة وسجّلها من جديد إن كان التاريخ خاطئاً.'
          setError('visit_date', { type: 'server', message })
          setBanner({ kind: 'error', title: 'لم تُحفظ التعديلات، وبياناتك كما هي في النموذج.', message })
          sections.reveal(['visit_date'])
          return
        }
        setBanner({ kind: 'error', title: `لم تُحفظ التعديلات. ${apiError.message}` })
      },
    })
  }

  function submit(values: VisitFormValues) {
    if (submitting.current || uncertain || conflict || finalError || !formState.isDirty) return
    const reasons: string[] = []
    if (hasAssessmentContent(base.values.assessment) && !hasAssessmentContent(values.assessment))
      reasons.push('سيُحذف التقييم العصبي المسجّل في هذه الزيارة كاملاً (EDSS وFS وكل قياساته).')
    if (mode === 'editable' && base.visit.next_appointment && values.next_date.trim() === '')
      reasons.push(`سيُلغى موعد المتابعة القادم ${formatDay(base.visit.next_appointment.appointment_date)} الذي حددته هذه الزيارة.`)
    if (reasons.length) {
      setConfirm({ values, reasons })
      return
    }
    send(values)
  }

  /** بعد نتيجة غير مؤكدة: GET فقط. نُقارن ما حُفظ بما أُرسل؛ تغيير من مستخدم آخر ليس دليلاً على نجاح التعديل */
  async function verify() {
    const body = sent.current
    if (!body) return
    setBanner({ kind: 'uncertain', checking: true, failed: false })
    try {
      const fresh = await fetchVisit(patient.id, base.visit.id)
      if (fresh.revision === base.visit.revision) {
        sent.current = null
        setBanner({ kind: 'error', title: 'تبيّن بعد التحقق أن التعديلات لم تُحفظ. بياناتك كما هي في النموذج، ويمكنك الحفظ مجدداً.' })
        return
      }
      const stored = toVisitUpdatePayload(visitToForm(fresh, codes), codes, '', { mode: nextModeOf(fresh.next_appointment), current: fresh.next_appointment })
      // البصمة تختلف حتماً بعد أي كتابة: المقارنة على المحتوى وحده
      if (sameValue({ ...body, revision: null }, { ...stored, revision: null })) {
        succeed(fresh)
        return
      }
      // الزيارة تغيّرت ولا تطابق ما أُرسل: تُراجع كتعارض، دون إعلان نجاح
      sent.current = null
      const latestValues = visitToForm(fresh, codes)
      const current = form.getValues()
      const units = { mine: visitUnits(current), theirs: visitUnits(latestValues) }
      setConflict({ latest: fresh, latestValues, mine: current, plan: planMerge(visitUnits(base.values), units.mine, units.theirs), units })
      setChoices({})
      setBanner(null)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        sent.current = null
        setBanner({ kind: 'error', final: true, title: 'حُذفت هذه الزيارة من مكان آخر، فلم تُحفظ تعديلاتك.' })
      } else if (apiError.status === 403) {
        sent.current = null
        onReadDenied()
      } else setBanner({ kind: 'uncertain', checking: false, failed: true })
    }
  }

  /** «اعتماد النسخة الأحدث»: يُستبدل النموذج كله بالمحفوظ الآن (بعد تأكيد) */
  function adoptLatest() {
    if (!conflict) return
    setBase({ visit: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    setConflict(null)
    setAdoptAsk(false)
    toast.info('عُرضت النسخة المحفوظة الآن. لم يُحفظ شيء.')
  }

  /** «إبقاء تعديلاتي على النسخة الأحدث»: ما لم تلمسه يؤخذ من الأحدث، وما عدّلته يبقى، والمتعارض كما اخترت. لا حفظ تلقائي */
  function keepMine() {
    if (!conflict) return
    const merged = applyMerge(conflict.units.mine, conflict.units.theirs, conflict.plan, choices)
    if (!merged) return
    const values = formFromUnits(merged, { mine: conflict.mine, theirs: conflict.latestValues }, (key) =>
      conflict.plan.fromMine.includes(key) ? 'mine' : conflict.plan.conflicts.includes(key) ? (choices[key] ?? 'theirs') : 'theirs',
    )
    setBase({ visit: conflict.latest, values: conflict.latestValues })
    form.reset(conflict.latestValues)
    form.reset(values, { keepDefaultValues: true })
    setConflict(null)
    toast.info('دُمجت تعديلاتك مع النسخة الأحدث. راجعها ثم احفظ.')
  }

  const linked = base.visit.appointment
  const next = base.visit.next_appointment
  const describe = (row: { appointment_date: string; appointment_time?: string | null; status: string }) =>
    [formatDay(row.appointment_date), formatTime(row.appointment_time ?? null), label('appointment_status', row.status)].filter(Boolean).join(' · ')
  const lastEdss = (edssHistory ?? [])
    .filter((point) => point.assessment_id !== base.visit.assessment?.id && point.date <= base.visit.visit_date)
    .sort((a, b) => b.date.localeCompare(a.date))[0]

  const hospitals: Option[] = lookups.hospitals.map((hospital) => ({ value: String(hospital.id), label: hospital.name_ar }))
  const doctors: Option[] = lookups.doctors.map((doctor) => ({ value: String(doctor.id), label: doctor.name }))
  const types: Option[] = lookupOptions(lookups, 'visit_type').map((option) => ({ value: option.code, label: option.label_ar }))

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
            <li key={row.id}>
              {describe(row)} · {label('appointment_type', row.appointment_type)}
              {row.id === ownNext ? ' (حددته هذه الزيارة)' : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  const nextReadOnly =
    mode === 'editable' || !next ? undefined : (
      <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/80 ring-1 ring-navy-800/[0.06]">
        {describe(next)}
        <span className="mt-0.5 block text-xs text-navy-800/60">
          {mode === 'attending'
            ? 'المريض حاضر لهذا الموعد الآن، فلا يُنقل ولا يُلغى من هنا، ويبقى كما هو عند الحفظ.'
            : 'هذا الموعد انتهى (تم أو لم يحضره)، فيبقى سجلاً كما هو. لحجز موعد جديد استخدم تبويب المواعيد في ملف المريض.'}
        </span>
      </p>
    )

  const bodies: Record<SectionId, ReactNode> = {
    visit: (
      <div className="space-y-5">
        <div className="rounded-xl bg-mist-50/80 p-3 text-sm ring-1 ring-navy-800/[0.06]">
          <p className="flex items-center gap-2 font-semibold text-navy-800">
            <CalendarCheck2 className="size-4 text-myelin-600" aria-hidden="true" />
            {linked ? 'الموعد الذي أكملته هذه الزيارة' : 'زيارة مستقلة'}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-navy-800/65">
            {linked
              ? `${describe(linked)}. الربط بالموعد يُحدَّد عند تسجيل الزيارة ولا يتغير هنا، ولذلك لا يتغير تاريخ الزيارة: تاريخها هو تاريخ الموعد الذي أكملته.`
              : 'لم تُكمل هذه الزيارة أي موعد، وتبقى مستقلة عند الحفظ: التعديل لا يربطها بموعد.'}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField name="hospital_id" label="المستشفى" options={hospitals} required placeholder="اختر المستشفى" />
          {linked ? (
            <div>
              <p className="mb-1.5 text-sm font-medium text-navy-800/85">تاريخ الزيارة</p>
              <p className="flex min-h-11 items-center rounded-xl bg-mist-50 px-3 text-sm text-navy-800" aria-describedby="visit-date-locked">
                {formatDay(base.visit.visit_date)}
              </p>
              <p id="visit-date-locked" className="mt-1 text-xs text-navy-800/55">
                مقفل: مرتبط بالموعد الذي أكملته.
              </p>
            </div>
          ) : (
            <TextField name="visit_date" label="تاريخ الزيارة" type="date" required min="1950-01-02" max={today} />
          )}
          <SelectField className="sm:col-span-2" name="doctor_id" label="الطبيب" options={doctors} placeholder="غير محدد" hint="الطبيب المسجّل للزيارة. لا يتغير إلى حسابك عند الحفظ." />
          <RadioChips className="col-span-full" name="visit_type" legend="نوع الزيارة" options={types} required />
        </div>
      </div>
    ),
    since: <SinceLastSection lookups={lookups} />,
    treatment: (
      <TreatmentSection
        lookups={lookups}
        treatments={{ pending: treatments.isPending, error: treatments.isError ? treatments.error.message : null, onRetry: () => void treatments.refetch(), data: treatments.data }}
        saved={base.visit.treatment_id ? { id: base.visit.treatment_id, name: base.visit.treatment_name ?? null } : null}
      />
    ),
    neuro: <NeuroSection lookups={lookups} lastEdss={lastEdss ?? null} />,
    symptoms: <SymptomsSection lookups={lookups} />,
    decision: <DecisionSection lookups={lookups} />,
    orders: <OrdersSection lookups={lookups} />,
    notes: (
      <NotesSection
        upcoming={upcomingList}
        minNext={nextDay(visitDate)}
        next={nextReadOnly}
        nextHint={
          mode !== 'editable'
            ? 'الحفظ لا يغيّر هذا الموعد.'
            : next
              ? 'تغيير التاريخ أو الوقت ينقل هذا الموعد نفسه ولا يحجز موعداً ثانياً. إفراغ التاريخ يلغيه بعد تأكيد.'
              : 'يُحجز موعد جديد مع الحفظ إن أدخلت تاريخاً، ولا يُغيَّر أي موعد محجوز للمريض.'
        }
      />
    ),
  }

  const locked = busy || uncertain || saved || conflict !== null || finalError
  const unresolved = conflict ? conflict.plan.conflicts.filter((key) => choices[key] === undefined).length : 0

  const bannerNode = (
    <>
      {remoteChanged && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-navy-600/[0.07] p-4 text-sm text-navy-700 ring-1 ring-navy-600/20">
          <Info className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <p>تغيّرت هذه الزيارة على الخادم بعد أن فتحت النموذج. تعديلاتك باقية، وعند الحفظ ستُعرض التغييرات لتختار ما يبقى قبل أي كتابة.</p>
        </div>
      )}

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

      {banner?.kind === 'fetching-latest' && (
        <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <p className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <span>
              {banner.failed
                ? 'لم تُحفظ التعديلات: تغيّرت الزيارة من مكان آخر، وتعذّر جلب أحدث نسخة لعرض ما تغيّر. تعديلاتك كما هي.'
                : 'لم تُحفظ التعديلات: تغيّرت الزيارة من مكان آخر. جارٍ جلب أحدث نسخة…'}
            </span>
          </p>
          {banner.failed && (
            <button type="button" className={darkButton} onClick={() => void loadLatest(form.getValues())}>
              <RotateCcw className="size-4" aria-hidden="true" />
              جلب أحدث نسخة
            </button>
          )}
        </div>
      )}

      {banner?.kind === 'uncertain' && (
        <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-semibold">حفظ التعديلات غير مؤكد.</p>
              <p>انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال. النموذج مقفل حتى يتأكد الأمر. «التحقق من النتيجة» يقرأ الزيارة من الخادم ولا يعيد إرسال التعديل.</p>
              {banner.failed && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
            </div>
          </div>
          <button type="button" onClick={() => void verify()} disabled={banner.checking} className={darkButton}>
            {banner.checking ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
            {banner.checking ? 'جارٍ التحقق…' : 'التحقق من النتيجة'}
          </button>
        </div>
      )}

      {conflict && (
        <section aria-labelledby="conflict-title" aria-live="assertive" className="space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-gold-500/50">
          <h2 id="conflict-title" className="flex items-center gap-2 font-semibold text-[#6b480c]">
            <TriangleAlert className="size-5" aria-hidden="true" />
            تغيّرت الزيارة من مكان آخر بعد أن فتحتها. لم يُحفظ شيء، وتعديلاتك كما هي.
          </h2>
          {conflict.plan.fromTheirs.length > 0 && (
            <div>
              <p className="font-medium text-navy-800">تغيّر في النسخة الأحدث ولم تعدّله أنت (يؤخذ كما هو الآن):</p>
              <ul className="mt-1 list-disc space-y-0.5 ps-5 text-navy-800/75">
                {conflict.plan.fromTheirs.map((key) => (
                  <li key={key}>
                    {labelForUnit(key, label)}: {describeUnit(key, conflict.units.theirs[key], label)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.fromMine.length > 0 && (
            <div>
              <p className="font-medium text-navy-800">عدّلته أنت ولم يتغير في النسخة الأحدث (يبقى تعديلك):</p>
              <ul className="mt-1 list-disc space-y-0.5 ps-5 text-navy-800/75">
                {conflict.plan.fromMine.map((key) => (
                  <li key={key}>{labelForUnit(key, label)}</li>
                ))}
              </ul>
            </div>
          )}
          {conflict.plan.conflicts.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="font-medium text-navy-800">عدّله الطرفان بقيمتين مختلفتين: اختر ما يبقى لكل منها</legend>
              {conflict.plan.conflicts.map((key) => (
                <div key={key} role="radiogroup" aria-label={labelForUnit(key, label)} className="rounded-xl bg-mist-50 p-3">
                  <p className="font-medium text-navy-800">{labelForUnit(key, label)}</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {(['mine', 'theirs'] as const).map((side) => (
                      <label key={side} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-navy-800/10 has-checked:ring-myelin-500">
                        <input
                          type="radio"
                          name={`conflict-${key}`}
                          checked={choices[key] === side}
                          onChange={() => setChoices((current) => ({ ...current, [key]: side }))}
                          className="mt-1 size-4 accent-myelin-500"
                        />
                        <span>
                          <span className="block text-xs font-semibold text-navy-800/70">{side === 'mine' ? 'تعديلك' : 'النسخة الأحدث'}</span>
                          <span className="block text-navy-800">{describeUnit(key, conflict.units[side][key], label)}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={darkButton} disabled={unresolved > 0} onClick={keepMine}>
              إبقاء تعديلاتي على النسخة الأحدث
            </button>
            <button type="button" className={lightButton} onClick={() => setAdoptAsk(true)}>
              اعتماد النسخة الأحدث
            </button>
            {unresolved > 0 && <p className="self-center text-xs text-navy-800/60">بقي {unresolved} اختيار قبل الإبقاء على تعديلاتك.</p>}
          </div>
          <p className="text-xs text-navy-800/55">لا يُحفظ شيء تلقائياً: بعد الاختيار تراجع النموذج ثم تضغط «حفظ التعديلات».</p>
        </section>
      )}
    </>
  )

  return (
    <>
      <VisitFormFrame
        form={form}
        sections={sections}
        formRef={formRef}
        headingId="edit-visit-heading"
        visitDescription="المستشفى والتاريخ والنوع والطبيب. الموعد المرتبط لا يتغير عند التعديل."
        bodies={bodies}
        banner={bannerNode}
        generalErrors={generalErrors}
        locked={locked}
        submit={{
          label: 'حفظ التعديلات',
          pendingLabel: 'جارٍ الحفظ…',
          pending: mutation.isPending,
          disabled: locked || !formState.isDirty,
          hint: formState.isDirty ? 'الحفظ يستبدل الزيارة بما في النموذج كاملاً.' : 'لا تعديلات بعد.',
        }}
        cancel={{ href: `/patients/${patient.id}/visits/${base.visit.id}`, label: 'إلغاء' }}
        onValid={submit}
        guard={{
          open: dialog.open,
          work: dialog.work,
          stay: dialog.stay,
          leave: dialog.leave,
          messages: {
            dirty: 'تعديلاتك على الزيارة لم تُحفظ بعد، وستُفقد عند المغادرة.',
            uncertain: 'قد تكون التعديلات حُفظت. إن غادرت الآن فلن يمكن التأكد من هذه الصفحة. «التحقق من النتيجة» يحسم الأمر دون إعادة الإرسال.',
            pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
          },
        }}
      />
      <ConfirmDialog
        open={confirm !== null}
        title="تأكيد قبل الحفظ"
        confirmLabel="الحفظ مع ذلك"
        onConfirm={() => {
          const values = confirm?.values
          setConfirm(null)
          if (values) send(values)
        }}
        onCancel={() => setConfirm(null)}
      >
        <ul className="list-disc space-y-1 ps-5">
          {confirm?.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog open={adoptAsk} title="اعتماد النسخة الأحدث؟" confirmLabel="اعتماد النسخة الأحدث" onConfirm={adoptLatest} onCancel={() => setAdoptAsk(false)}>
        <p>سيُستبدل كل ما في النموذج بالزيارة كما هي محفوظة الآن، وتُفقد تعديلاتك التي لم تُحفظ.</p>
      </ConfirmDialog>
    </>
  )
}

const darkButton =
  'inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60'
const lightButton =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 font-medium text-navy-800 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

/** نص قصير لقيمة وحدة في مراجعة التعارض. المجموعات المركّبة (التقييم) تُعرض بحقولها المسجّلة */
function describeUnit(key: string, value: unknown, label: (category: string, code: string) => string | null): string {
  if (value === null || value === undefined || value === '') return 'غير مسجّل'
  const [head] = key.split('.')
  if (typeof value === 'string') {
    const category: Record<string, string> = {
      visit_type: 'visit_type',
      adherence: 'visit_adherence',
      employment_status: 'employment_status',
      smoking_status: 'smoking_status',
      disease_status: 'disease_status',
    }
    if (head === 'visit_date') return formatDay(value)
    if (head === 'symptoms') return value
    return category[head] ? (label(category[head], value) ?? value) : value
  }
  if (typeof value !== 'object') return String(value)
  const record = value as Record<string, unknown>
  if (head === 'treatment_decision') {
    const decision = typeof record.decision === 'string' && record.decision ? (label('treatment_decision', record.decision) ?? record.decision) : 'غير مسجّل'
    return record.other ? `${decision}: ${String(record.other)}` : decision
  }
  if (head === 'answers') return [label('yes_no_unknown', String(record.answer)) ?? String(record.answer), record.notes ? String(record.notes) : null].filter(Boolean).join(' — ')
  if (head === 'orders' || head === 'referrals') return record.details ? `مطلوب: ${String(record.details)}` : 'مطلوب'
  if (head === 'next') return [formatDay(String(record.date)), record.time ? String(record.time) : null].filter(Boolean).join(' · ')
  if (head === 'assessment') {
    const parts = Object.entries(record)
      .filter(([field, item]) => item !== null && item !== '' && item !== false && !['context', 'assessment_date', 'assessed_by'].includes(field))
      .map(([field, item]) => `${ASSESSMENT_LABELS[field] ?? field}: ${field === 'edss' && typeof item === 'number' ? formatEdss(item) : String(item)}`)
    return parts.length ? parts.join('، ') : 'بلا قيم'
  }
  return JSON.stringify(value)
}

function nextDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}
