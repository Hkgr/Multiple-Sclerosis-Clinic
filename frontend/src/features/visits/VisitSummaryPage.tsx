import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CircleCheck, ClipboardList } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatEdss, formatTime } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { ASSESSMENT_LABELS, FS_SCORES, POWER_SCORES } from '../patients/registration/assessmentValues'
import { backLink, hospitalName, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotRecorded } from '../patients/workspace/ui'
import { fetchTreatments, fetchVisit, visitKeys, type Visit } from './api'

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

const SCORE_LABELS = ['غائب', 'خفيف', 'متوسط', 'شديد']

/**
 * ملخص الزيارة المحفوظة، للقراءة فقط، من GET /patients/{p}/visits/{v}.
 * فشل التحميل يعيد التحميل فقط: الزيارة محفوظة، ولا شيء هنا يحفظها مرة أخرى.
 */
export default function VisitSummaryPage() {
  usePageTitle('ملخص الزيارة الطبية')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const visitId = parseId(params.visitId)
  const location = useLocation()
  const state = (location.state ?? {}) as { saved?: unknown; replayed?: unknown }
  const justSaved = state.saved === true
  const patient = usePatient(patientId)
  const visit = useQuery({
    queryKey: visitKeys.one(patientId ?? 0, visitId ?? 0),
    queryFn: () => fetchVisit(patientId ?? 0, visitId ?? 0),
    enabled: patientId !== null && visitId !== null,
    // فشل التحميل يظهر مع زر إعادة التحميل: لا إعادات خفية
    retry: false,
  })

  const notFound = patientId === null || visitId === null || (visit.isError && toApiError(visit.error).status === 404)

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        {patientId !== null && (
          <Link to={`/patients/${patientId}`} className={backLink}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى ملف المريض
          </Link>
        )}
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">ملخص الزيارة الطبية</h1>
        {patient.data && (
          <p className="mt-1 text-sm text-navy-800/70">
            {patient.data.full_name} · <bdi className="font-semibold tabular-nums">{patient.data.code}</bdi>
          </p>
        )}
      </header>

      {justSaved && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-myelin-500/[0.07] p-4 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          <CircleCheck className="mt-0.5 size-5 shrink-0 text-myelin-600" aria-hidden="true" />
          <p className="font-semibold">
            {state.replayed === true ? 'تبيّن أن الزيارة حُفظت في المحاولة السابقة، فلم تُحفظ مرة ثانية.' : 'حُفظت الزيارة الطبية.'}
          </p>
        </div>
      )}

      {notFound ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">لم يُعثر على هذه الزيارة.</p>
          <p className="mt-1 text-sm text-navy-800/65">ربما حُذفت، أو أن الرابط غير صحيح.</p>
        </Card>
      ) : visit.isError ? (
        <Card>
          <InlineError
            message={
              justSaved
                ? `الزيارة محفوظة (رقمها ${visitId})، وتعذّر عرض ملخصها. «إعادة المحاولة» تعيد عرض الملخص فقط ولا تحفظ الزيارة مرة أخرى. ${visit.error.message}`
                : `تعذّر تحميل ملخص الزيارة. ${visit.error.message}`
            }
            onRetry={() => void visit.refetch()}
          />
        </Card>
      ) : visit.isPending ? (
        <div role="status" aria-label="جارٍ تحميل ملخص الزيارة" className="space-y-3">
          <Skeleton className="h-32 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      ) : (
        <VisitSummary visit={visit.data} patientId={patientId ?? 0} />
      )}

      <nav aria-label="بعد الزيارة" className="flex flex-wrap gap-2 pt-2">
        {patientId !== null && (
          <Link to={`/patients/${patientId}`} className={action}>
            العودة إلى ملف المريض
          </Link>
        )}
        <Link to="/reception" className={action}>
          العودة إلى الاستقبال
        </Link>
      </nav>
    </div>
  )
}

function VisitSummary({ visit, patientId }: { visit: Visit; patientId: number }) {
  const label = useLookupLabel()
  const lookups = useLookups()
  const { can } = usePermissions()
  const treatments = useQuery({ queryKey: visitKeys.treatments(patientId), queryFn: () => fetchTreatments(patientId), enabled: can('patients.view') && visit.treatment_id !== null && visit.treatment_id !== undefined })
  const treatment = treatments.data?.find((row) => row.id === visit.treatment_id)
  const code = (category: string, value: string | null | undefined) => (value ? label(category, value) : null)
  const assessment = visit.assessment
  const number = (value: number | null | undefined, format: (value: number) => string = String) => (value === null || value === undefined ? null : format(value))

  return (
    <div className="space-y-3">
      <Block number="01" title="بيانات الزيارة">
        <Item label="تاريخ الزيارة">{formatDay(visit.visit_date)}</Item>
        <Item label="نوع الزيارة">{code('visit_type', visit.visit_type)}</Item>
        <Item label="المستشفى">{hospitalName(lookups.data, visit.hospital_id)}</Item>
        <Item label="الطبيب">{visit.doctor_name}</Item>
        <Item label="الموعد" wide>
          {visit.appointment ? (
            <>
              اكتمل موعد {formatDay(visit.appointment.appointment_date)}
              {visit.appointment.appointment_time ? ` · ${formatTime(visit.appointment.appointment_time)}` : ''} بهذه الزيارة (الحالة: {code('appointment_status', visit.appointment.status)})
            </>
          ) : (
            'زيارة مستقلة: لم تُكمل أي موعد.'
          )}
        </Item>
      </Block>

      <Block number="02" title="الحالة منذ الزيارة السابقة">
        {visit.answers.length === 0 ? (
          <Empty>لم تُسجَّل إجابات.</Empty>
        ) : (
          visit.answers.map((answer) => (
            <Item key={answer.question} label={code('visit_question', answer.question) ?? answer.question} wide>
              {code('yes_no_unknown', answer.answer)}
              {answer.notes && <span className="block text-navy-800/65">{answer.notes}</span>}
            </Item>
          ))
        )}
      </Block>

      <Block number="03" title="العلاج والحالة العامة">
        <Item label="العلاج وقت الزيارة">{visit.treatment_id ? (treatment?.medication_name ?? (treatments.isPending ? '…' : `علاج رقم ${visit.treatment_id}`)) : null}</Item>
        <Item label="الالتزام بالعلاج">{code('visit_adherence', visit.adherence)}</Item>
        <Item label="الوزن">{number(visit.weight_kg, (value) => `${value} كغ`)}</Item>
        <Item label="العمل">{code('employment_status', visit.employment_status)}</Item>
        <Item label="التدخين">{code('smoking_status', visit.smoking_status)}</Item>
      </Block>

      <Block number="04" title="التقييم العصبي وEDSS">
        {!assessment ? (
          <Empty>لم يُسجَّل تقييم عصبي في هذه الزيارة.</Empty>
        ) : (
          <>
            <Item label="EDSS">{number(assessment.edss, formatEdss)}</Item>
            {FS_SCORES.map((score) => (
              <Item key={score.name} label={`FS ${score.label}`}>
                {number(assessment[score.name])}
              </Item>
            ))}
            <Item label={ASSESSMENT_LABELS.walking_distance_m}>{number(assessment.walking_distance_m, (value) => `${value} م`)}</Item>
            <Item label={ASSESSMENT_LABELS.walking_aid}>{code('walking_aid', assessment.walking_aid)}</Item>
            <Item label="T25FW" wide>
              {assessment.t25fw_unable
                ? 'غير قادر على الإجراء'
                : [
                    number(assessment.t25fw_steps, (value) => `${value} خطوة`),
                    number(assessment.t25fw_trial1_sec, (value) => `المحاولة 1: ${value} ث`),
                    number(assessment.t25fw_trial2_sec, (value) => `المحاولة 2: ${value} ث`),
                  ]
                    .filter(Boolean)
                    .join(' · ') || null}
            </Item>
            <Item label="SDMT">{number(assessment.sdmt_correct)}</Item>
            <Item label="PHQ-9">{code('phq9_severity', assessment.phq9_severity)}</Item>
            {POWER_SCORES.map((score) => (
              <Item key={score.name} label={`القوة: ${score.label}`}>
                {number(assessment[score.name], (value) => `${value} / 5`)}
              </Item>
            ))}
            <Item label={ASSESSMENT_LABELS.visual_acuity_right}>{number(assessment.visual_acuity_right)}</Item>
            <Item label={ASSESSMENT_LABELS.visual_acuity_left}>{number(assessment.visual_acuity_left)}</Item>
            <Item label="RAPD">{assessment.rapd === true ? 'نعم' : assessment.rapd === false ? 'لا' : null}</Item>
            <Item label={ASSESSMENT_LABELS.color_vision_right}>{code('color_vision', assessment.color_vision_right)}</Item>
            <Item label={ASSESSMENT_LABELS.color_vision_left}>{code('color_vision', assessment.color_vision_left)}</Item>
            {assessment.notes && (
              <Item label="ملاحظات التقييم" wide>
                <span className="whitespace-pre-line">{assessment.notes}</span>
              </Item>
            )}
          </>
        )}
      </Block>

      <Block number="05" title="تقييم الأعراض والوظائف">
        {visit.symptoms.length === 0 ? (
          <Empty>لم تُسجَّل درجات أعراض.</Empty>
        ) : (
          visit.symptoms.map((symptom) => (
            <Item key={symptom.symptom} label={code('symptom', symptom.symptom) ?? symptom.symptom}>
              <bdi dir="ltr" className="tabular-nums">
                {symptom.score}
              </bdi>{' '}
              {SCORE_LABELS[symptom.score]}
            </Item>
          ))
        )}
        <Item label="العرض الأكثر إزعاجاً" wide>
          {visit.most_bothersome_symptom}
        </Item>
      </Block>

      <Block number="06" title="حالة المرض والقرار العلاجي">
        <Item label="حالة المرض">{code('disease_status', visit.disease_status)}</Item>
        <Item label="القرار العلاجي" wide>
          {visit.treatment_decision === 'other' ? `${code('treatment_decision', 'other')}: ${visit.treatment_decision_other ?? ''}` : code('treatment_decision', visit.treatment_decision)}
        </Item>
      </Block>

      <Block number="07" title="الفحوص والإحالات المطلوبة">
        <Item label="الفحوص" wide>
          {visit.orders.length ? visit.orders.map((order) => [code('order_type', order.order_type), order.details].filter(Boolean).join(': ')).join(' · ') : null}
        </Item>
        <Item label="الإحالات" wide>
          {visit.referrals.length ? visit.referrals.map((referral) => [code('referral_specialty', referral.specialty), referral.details].filter(Boolean).join(': ')).join(' · ') : null}
        </Item>
      </Block>

      <Block number="08" title="الملاحظات وموعد المتابعة">
        <Item label="الملاحظات السريرية" wide>
          {visit.clinical_notes ? <span className="whitespace-pre-line">{visit.clinical_notes}</span> : null}
        </Item>
        <Item label="موعد المتابعة القادم" wide>
          {visit.next_appointment
            ? `${formatDay(visit.next_appointment.appointment_date)}${visit.next_appointment.appointment_time ? ` · ${formatTime(visit.next_appointment.appointment_time)}` : ''} (${code('appointment_status', visit.next_appointment.status)})`
            : null}
        </Item>
      </Block>
    </div>
  )
}

function Block({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return (
    <Card className="p-4 sm:p-5" aria-label={title}>
      <h2 className="flex items-center gap-2 font-display text-base font-semibold">
        <ClipboardList className="size-4 text-myelin-600" aria-hidden="true" />
        <span className="text-sm text-myelin-600 tabular-nums">{number}</span>
        {title}
      </h2>
      <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </Card>
  )
}

/** القيمة كما حُفظت. الغائب يظهر «لم يُسجَّل»، ولا يظهر صفراً أبداً */
function Item({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div className={wide ? 'sm:col-span-2 lg:col-span-3' : undefined}>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-navy-800">{empty ? <NotRecorded /> : children}</dd>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="sm:col-span-2 lg:col-span-3">
      <dt className="sr-only">النتيجة</dt>
      <dd className="text-navy-800/60">{children}</dd>
    </div>
  )
}
