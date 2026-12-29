import type { ReactNode } from 'react'
import { ArrowRight, BellRing, CalendarClock, CalendarDays, Gauge, History, Pencil, Pill, Printer, Stethoscope, UserRound } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, RetryButton, Skeleton } from '../../../components/ui/PageState'
import { ageFrom, formatCount, formatEdss, formatPartialDate } from '../../../lib/format'
import { usePermissions } from '../../auth/hooks'
import { useLookupLabel, useLookups } from '../../lookups/hooks'
import type { PatientRecord } from '../records/api'
import { currentDiagnosis, FOLLOW_UP_TONE, hospitalName } from '../records/display'
import { usePatientAlerts, usePatientSummary } from './hooks'
import { signedEdss } from './format'
import { ALERT_STYLE } from './styles'
import { Badge, NotRecorded } from './ui'

const headerAction =
  'inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-navy-800/15 bg-white px-3.5 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

const headerPrimary =
  'inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-navy-800 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

/** الرقم الوطني في الرأس مخفياً دائماً: آخر 3 للرقم الطويل فقط. الإظهار في «البيانات الشخصية» */
function MaskedNationalId({ value }: { value: string }) {
  const tail = value.length >= 7 ? value.slice(-3) : null
  return (
    <span>
      <bdi dir="ltr" aria-hidden="true" className="tabular-nums">
        {tail ? `•••${tail}` : '•••'}
      </bdi>
      <span className="sr-only">{tail ? `الرقم الوطني مخفي، ينتهي بـ ${tail}` : 'الرقم الوطني مخفي'}</span>
    </span>
  )
}

/** التشخيص الحالي ونمطه وحالة المتابعة كما يعرضها الرأس */
function useHeaderLabels(patient: PatientRecord) {
  const label = useLookupLabel()
  const diagnosis = currentDiagnosis(patient)
  return {
    diagnosisName: diagnosis ? (diagnosis.diagnosis === 'other' ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other')) : label('diagnosis', diagnosis.diagnosis)) : null,
    phenotype: diagnosis?.diagnosis === 'ms' && diagnosis.phenotype ? label('phenotype', diagnosis.phenotype) : null,
    followUp: patient.follow_up_status ? label('follow_up_status', patient.follow_up_status) : null,
  }
}

/** ارتفاع شريط الهوية المختصر (بكسل): يُزاح به شريط التبويبات حين يظهر */
export const COMPACT_IDENTITY_HEIGHT = 40

/**
 * هوية مختصرة في سطر واحد تظهر فوق التبويبات حين يخرج الرأس من الشاشة: الاسم والرمز والتشخيص والمتابعة.
 * لا رقم وطني. مخفية عن قارئ الشاشة لأنها تكرار للرأس (h1) الموجود في الصفحة.
 */
export function CompactIdentity({ patient }: { patient: PatientRecord }) {
  const { diagnosisName, followUp } = useHeaderLabels(patient)
  return (
    <div
      aria-hidden="true"
      data-testid="compact-identity"
      style={{ height: COMPACT_IDENTITY_HEIGHT }}
      className="flex min-w-0 items-center gap-2 overflow-hidden text-xs sm:gap-3 sm:text-sm"
    >
      <span className="min-w-0 truncate font-semibold text-navy-800">{patient.full_name}</span>
      <bdi className="shrink-0 font-semibold text-navy-800/70 tabular-nums">{patient.code}</bdi>
      {diagnosisName ? (
        <Badge tone="bg-myelin-500/10 text-myelin-600 min-w-0 max-w-[10rem] sm:max-w-none">
          <span className="min-w-0 truncate">{diagnosisName}</span>
        </Badge>
      ) : (
        <span className="shrink-0 text-navy-800/50">لم يُسجَّل تشخيص</span>
      )}
      {followUp && patient.follow_up_status && (
        <Badge tone={`${FOLLOW_UP_TONE[patient.follow_up_status] ?? FOLLOW_UP_TONE.transferred} shrink-0`}>{followUp}</Badge>
      )}
    </div>
  )
}

/**
 * رأس ملف المريض: الهوية دائماً، والصف السريري من الملخص والتنبيهات (كل منهما يُحمَّل ويفشل وحده).
 * يبقى ظاهراً عند التنقل بين التبويبات.
 */
export function PatientWorkspaceHeader({ patient }: { patient: PatientRecord }) {
  const label = useLookupLabel()
  const lookups = useLookups()
  const { can } = usePermissions()
  const age = ageFrom(patient.birth_year, patient.birth_month)
  const { diagnosisName, phenotype, followUp } = useHeaderLabels(patient)

  return (
    <Card className="mt-3 overflow-hidden" aria-labelledby="patient-name">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3 p-4 sm:p-5">
        <span className="hidden size-12 shrink-0 place-items-center rounded-2xl bg-myelin-500/10 text-myelin-600 sm:grid">
          <UserRound className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 id="patient-name" className="font-display text-xl font-semibold sm:text-2xl">
              {patient.full_name}
            </h1>
            {followUp && patient.follow_up_status && (
              <Badge tone={FOLLOW_UP_TONE[patient.follow_up_status] ?? FOLLOW_UP_TONE.transferred}>{followUp}</Badge>
            )}
          </div>
          <dl aria-label="هوية المريض" className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-navy-800/70">
            <Identity label="رمز المريض">
              <bdi className="font-semibold text-navy-800 tabular-nums">{patient.code}</bdi>
            </Identity>
            <Identity label="الرقم الوطني">
              <MaskedNationalId value={patient.national_id} />
            </Identity>
            <Identity label="الجنس والعمر">{[label('sex', patient.sex), age === null ? null : `${formatCount(age)} سنة`].filter(Boolean).join(' · ')}</Identity>
            <Identity label="المستشفى">{hospitalName(lookups.data, patient.hospital_id) ?? <NotRecorded />}</Identity>
            <Identity label="تاريخ التسجيل">{formatPartialDate(patient.registration_date, patient.registration_date_precision)}</Identity>
          </dl>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="sr-only">التشخيص الحالي:</span>
            {diagnosisName ? <Badge tone="bg-myelin-500/10 text-myelin-600">{diagnosisName}</Badge> : <NotRecorded>لم يُسجَّل تشخيص</NotRecorded>}
            {phenotype && (
              <Badge tone="bg-navy-800/[0.07] text-navy-800">
                <bdi>{phenotype}</bdi>
              </Badge>
            )}
          </p>
        </div>
        <nav aria-label="إجراءات الملف" className="flex flex-wrap gap-2">
          <Link to="/patients" className={headerAction}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى المرضى
          </Link>
          {can('patients.view') && can('clinical.manage') && (
            <Link to={`/patients/${patient.id}/visits/new`} state={{ from: 'workspace' }} className={headerPrimary}>
              <Stethoscope className="size-4" aria-hidden="true" />
              زيارة جديدة
            </Link>
          )}
          {can('patients.manage') && (
            <Link to={`/patients/${patient.id}/edit`} className={headerAction}>
              <Pencil className="size-4" aria-hidden="true" />
              تعديل البيانات
            </Link>
          )}
          {can('data.export') && (
            <Link to={`/patients/${patient.id}/print`} className={headerAction}>
              <Printer className="size-4" aria-hidden="true" />
              تصدير البطاقة
            </Link>
          )}
        </nav>
      </div>
      <ClinicalStrip patientId={patient.id} />
    </Card>
  )
}

function Identity({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <dt className="sr-only">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** الصف السريري المختصر: EDSS والعلاج والزيارة والموعد والتنبيهات */
function ClinicalStrip({ patientId }: { patientId: number }) {
  const summary = usePatientSummary(patientId)
  const alerts = usePatientAlerts(patientId)

  if (summary.isError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-navy-800/[0.06] bg-mist-50/70 px-4 py-3 text-sm sm:px-5">
        <p role="alert" className="text-navy-800/75">
          تعذّر تحميل الملخص السريري. {summary.error.message}
        </p>
        <RetryButton onRetry={() => void summary.refetch()} />
      </div>
    )
  }

  const data = summary.data
  const edss = data?.edss
  const openAlerts = alerts.data ?? []
  const worst = (['critical', 'warning', 'info'] as const).find((level) => openAlerts.some((alert) => alert.level === level))

  return (
    <dl
      aria-label="الملخص السريري"
      aria-busy={summary.isPending}
      className="-mb-px flex flex-wrap border-t border-navy-800/[0.06]"
    >
      <Cell icon={Gauge} label="EDSS الحالي" pending={!data}>
        {edss?.current ? (
          <>
            <bdi dir="ltr" className="font-display text-lg font-semibold tabular-nums">
              {formatEdss(edss.current.edss)}
            </bdi>
            <span className="block text-xs text-navy-800/55">{formatPartialDate(edss.current.date)}</span>
          </>
        ) : (
          <NotRecorded />
        )}
      </Cell>
      <Cell icon={History} label="EDSS السابق" pending={!data}>
        {edss?.previous ? (
          <>
            <bdi dir="ltr" className="font-display text-lg font-semibold tabular-nums">
              {formatEdss(edss.previous.edss)}
            </bdi>
            <span className="block text-xs text-navy-800/55">{formatPartialDate(edss.previous.date)}</span>
          </>
        ) : (
          <NotRecorded>لا تقييم سابق</NotRecorded>
        )}
      </Cell>
      <Cell icon={Gauge} label="التغيّر في EDSS" pending={!data}>
        {edss?.change !== null && edss?.change !== undefined ? (
          <>
            <bdi dir="ltr" className="font-display text-lg font-semibold tabular-nums">
              {signedEdss(edss.change)}
            </bdi>
            <span className="block text-xs text-navy-800/55">عن التقييم السابق</span>
          </>
        ) : (
          <NotRecorded>يلزم تقييمان</NotRecorded>
        )}
      </Cell>
      <Cell icon={Pill} label="العلاج الحالي (DMT)" pending={!data}>
        {data && data.treatment.current.length > 0 ? (
          <bdi dir="ltr" className="font-medium">
            {data.treatment.current.map((treatment) => treatment.medication).join(' + ')}
          </bdi>
        ) : (
          <NotRecorded>لا علاج حالي مسجّل</NotRecorded>
        )}
      </Cell>
      <Cell icon={CalendarDays} label="آخر زيارة" pending={!data}>
        {data?.last_visit ? formatPartialDate(data.last_visit.date) : <NotRecorded>لا زيارات مسجّلة</NotRecorded>}
      </Cell>
      <Cell icon={CalendarClock} label="موعد المتابعة القادم" pending={!data}>
        {data?.next_follow_up ? (
          <>
            {formatPartialDate(data.next_follow_up.date)}
            {data.next_follow_up.time && (
              <span className="text-xs text-navy-800/60">
                {' · '}
                <bdi dir="ltr" className="tabular-nums">
                  {data.next_follow_up.time}
                </bdi>
              </span>
            )}
          </>
        ) : (
          <NotRecorded>لا موعد مجدول</NotRecorded>
        )}
      </Cell>
      <Cell icon={worst ? ALERT_STYLE[worst].icon : BellRing} label="التنبيهات المفتوحة" pending={alerts.isPending}>
        {alerts.isError ? (
          <span className="text-crimson-600">تعذّر التحميل</span>
        ) : openAlerts.length > 0 && worst ? (
          <Badge tone={ALERT_STYLE[worst].tone}>
            <span className="tabular-nums">{formatCount(openAlerts.length)}</span> مفتوحة
          </Badge>
        ) : (
          <NotRecorded>لا تنبيهات مفتوحة</NotRecorded>
        )}
      </Cell>
    </dl>
  )
}

function Cell({ icon: Icon, label, pending, children }: { icon: typeof Gauge; label: string; pending: boolean; children: ReactNode }) {
  return (
    <div className="-me-px min-w-0 flex-1 basis-[9.5rem] border-e border-b border-navy-800/[0.06] px-4 py-2.5 sm:px-5">
      <dt className="flex items-center gap-1.5 text-xs font-medium text-navy-800/60">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {label}
      </dt>
      <dd className="mt-0.5 text-sm text-navy-800">{pending ? <Skeleton className="mt-1 h-5 w-16" /> : children}</dd>
    </div>
  )
}
