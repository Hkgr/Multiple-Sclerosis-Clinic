import type { ReactNode } from 'react'
import { ChevronLeft, CircleCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatCount, formatEdss, formatPartialDate } from '../../../../lib/format'
import { useLookupLabel } from '../../../lookups/hooks'
import { Fact, Facts, Panel } from '../../records/PatientSheet'
import type { PatientSummary } from '../api'
import { EdssChart } from '../EdssChart'
import { EdssTable } from '../EdssTable'
import { signedEdss } from '../format'
import { usePatientAlerts, usePatientSummary, useWorkspacePatient } from '../hooks'
import { ALERT_STYLE } from '../styles'
import { NotRecorded, SectionState, Shown } from '../ui'

/**
 * نظرة عامة: القسم 0 من السجل الورقي. طلبان فقط (الملخص، والتنبيهات المفتوحة)،
 * والملخص نفسه يغذّي الرأس، فلا طلبات إضافية لبقية الوحدات.
 * القيم كما سُجّلت: لا حدود طبية ولا تفسير ولا قرار تلقائي.
 */
export default function OverviewTab() {
  const patient = useWorkspacePatient()
  const summary = usePatientSummary(patient.id)

  return (
    <div className="space-y-4">
      <AlertsPanel patientId={patient.id} />
      <SectionState pending={summary.isPending} error={summary.error} onRetry={() => void summary.refetch()} label="الملخص السريري" rows={6}>
        {() => (summary.data ? <Overview patientId={patient.id} summary={summary.data} /> : null)}
      </SectionState>
    </div>
  )
}

function Overview({ patientId, summary }: { patientId: number; summary: PatientSummary }) {
  const label = useLookupLabel()
  const { diagnosis, edss, relapses, treatment, mri, labs, last_visit: visit } = summary

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3 [&>*]:min-w-0">
      <Panel title="الحالة السريرية الحالية">
        <Facts>
          <Fact label="التشخيص">
            {diagnosis ? (diagnosis.diagnosis === 'other' ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other')) : label('diagnosis', diagnosis.diagnosis)) : null}
          </Fact>
          {diagnosis?.diagnosis === 'ms' && <Fact label="نمط المرض">{label('phenotype', diagnosis.phenotype)}</Fact>}
          <Fact label="نشاط المرض">{label('disease_activity', diagnosis?.disease_activity)}</Fact>
          <Fact label="تاريخ التشخيص">{formatPartialDate(diagnosis?.diagnosis_date, diagnosis?.diagnosis_date_precision)}</Fact>
          <Fact label="حالة المتابعة">{label('follow_up_status', summary.follow_up_status)}</Fact>
          <Fact label="آخر زيارة سريرية">{visit ? formatPartialDate(visit.date) : <NotRecorded>لا زيارات مسجّلة</NotRecorded>}</Fact>
          <Fact label="آخر حالة مرضية مسجّلة" wide>
            {visit?.disease_status ? `${label('disease_status', visit.disease_status)} (زيارة ${formatPartialDate(visit.date)})` : null}
          </Fact>
        </Facts>
      </Panel>

      <Panel
        title="مؤشر الإعاقة EDSS"
        className="lg:col-span-2"
        actions={
          <Link to={`/patients/${patientId}/assessments`} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500">
            كل التقييمات
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Link>
        }
      >
        <dl className="grid grid-cols-3 gap-3">
          <Stat label="الحالي" value={edss.current ? formatEdss(edss.current.edss) : null} note={edss.current ? formatPartialDate(edss.current.date) : 'لم يُسجَّل'} />
          <Stat label="السابق" value={edss.previous ? formatEdss(edss.previous.edss) : null} note={edss.previous ? formatPartialDate(edss.previous.date) : 'لا تقييم سابق'} />
          <Stat label="التغيّر" value={edss.change === null || edss.change === undefined ? null : signedEdss(edss.change)} note={edss.change === null || edss.change === undefined ? 'يلزم تقييمان' : 'الفرق المسجّل'} />
        </dl>
        <div className="mt-4">
          {edss.history.length > 0 ? (
            <>
              <EdssChart points={edss.history} />
              <EdssTable points={edss.history} />
            </>
          ) : (
            <p className="rounded-xl bg-mist-50 px-4 py-6 text-center text-sm text-navy-800/60">لا توجد قيم EDSS مسجّلة لهذا المريض بعد.</p>
          )}
        </div>
      </Panel>

      <Panel
        title="الانتكاسات"
        actions={
          <Link to={`/patients/${patientId}/relapses`} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500">
            سجل الانتكاسات
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Link>
        }
      >
        <Facts>
          <Fact label="آخر انتكاسة مسجّلة">{relapses.last_onset_date ? formatPartialDate(relapses.last_onset_date) : <NotRecorded>لا انتكاسات مسجّلة في النظام</NotRecorded>}</Fact>
          <Fact label="المسجّلة خلال 12 شهراً">{`${formatCount(relapses.recorded_last_12m)} مسجّلة`}</Fact>
        </Facts>
        <p className="mt-3 text-xs leading-relaxed text-navy-800/55">لا تُحتسب الانتكاسة الكاذبة. غياب السجلات لا يعني أن المريض بلا انتكاسات.</p>
        <div className="mt-4 border-t border-navy-800/[0.06] pt-4">
          <h3 className="text-xs font-semibold text-navy-800/70">من التاريخ المرضي عند التسجيل (منفصلة عمّا سبق)</h3>
          <Facts>
            <Fact label="قبل التسجيل">{relapses.before_registration === null || relapses.before_registration === undefined ? null : formatCount(relapses.before_registration)}</Fact>
            <Fact label="منها في آخر 12 شهراً قبله">
              {relapses.in_12m_before_registration === null || relapses.in_12m_before_registration === undefined ? null : formatCount(relapses.in_12m_before_registration)}
            </Fact>
          </Facts>
        </div>
      </Panel>

      <Panel title="العلاج الحالي">
        {treatment.current.length > 0 ? (
          <ul className="space-y-2.5">
            {treatment.current.map((row) => (
              <li key={row.id} className="text-sm">
                <bdi dir="ltr" className="font-semibold">
                  {row.medication}
                </bdi>
                <span className="block text-xs text-navy-800/60">
                  {[row.dose_regimen, row.start_date ? `منذ ${formatPartialDate(row.start_date)}` : null].filter(Boolean).join(' · ') || 'دون جرعة أو تاريخ بدء مسجّل'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">
            <NotRecorded>لا علاج معدِّل للمرض مسجّل حالياً.</NotRecorded>
          </p>
        )}
        <div className="mt-4 border-t border-navy-800/[0.06] pt-4">
          <Facts>
            <Fact label="آخر تسريبة">{treatment.last_infusion_date ? formatPartialDate(treatment.last_infusion_date) : <NotRecorded>لا تسريبات مسجّلة</NotRecorded>}</Fact>
          </Facts>
        </div>
      </Panel>

      <Panel title="الرنين المغناطيسي">
        <Facts>
          <Fact label="آخر رنين">{mri.last_scan_date ? formatPartialDate(mri.last_scan_date) : <NotRecorded>لا رنين مسجّل</NotRecorded>}</Fact>
          <Fact label="النشاط الشعاعي">{label('radiological_activity', mri.radiological_activity)}</Fact>
        </Facts>
      </Panel>

      <Panel
        title="آخر التحاليل"
        actions={
          <Link to={`/patients/${patientId}/labs`} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500">
            كل التحاليل
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Link>
        }
      >
        <table className="w-full text-sm">
          <caption className="sr-only">آخر قيمة لكل تحليل وتاريخها</caption>
          <thead>
            <tr className="text-xs text-navy-800/60">
              <th scope="col" className="pb-2 text-start font-medium">التحليل</th>
              <th scope="col" className="pb-2 text-start font-medium">القيمة</th>
              <th scope="col" className="pb-2 text-start font-medium">التاريخ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-800/[0.06]">
            {labs.map((lab) => (
              <tr key={lab.code}>
                <th scope="row" className="py-2 text-start font-semibold">
                  <bdi dir="ltr">{lab.code}</bdi>
                </th>
                <td className="py-2">
                  {lab.value !== null && lab.value !== undefined ? (
                    <bdi dir="ltr" className="tabular-nums">
                      {lab.value}
                      {lab.unit && <span className="ms-1 text-xs text-navy-800/55">{lab.unit}</span>}
                    </bdi>
                  ) : lab.qualitative_result ? (
                    label('test_result', lab.qualitative_result)
                  ) : (
                    <NotRecorded />
                  )}
                </td>
                <td className="py-2 text-navy-800/70">{lab.date ? formatPartialDate(lab.date) : <NotRecorded>—</NotRecorded>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title="خطة المتابعة" className="lg:col-span-2">
        {!visit && <p className="mb-3 text-xs text-navy-800/55">لا زيارات مسجّلة بعد: القرار والفحوص والإحالات تأتي من آخر زيارة.</p>}
        <Facts>
          <Fact label="آخر قرار علاجي">
            {visit?.treatment_decision ? [label('treatment_decision', visit.treatment_decision), visit.treatment_decision_other].filter(Boolean).join(': ') : null}
          </Fact>
          <Fact label="موعد المتابعة القادم">
            {summary.next_follow_up ? (
              <>
                {formatPartialDate(summary.next_follow_up.date)}
                {summary.next_follow_up.time && (
                  <>
                    {' · الساعة '}
                    <bdi dir="ltr" className="tabular-nums">
                      {summary.next_follow_up.time}
                    </bdi>
                  </>
                )}
              </>
            ) : (
              <NotRecorded>لا موعد مجدول</NotRecorded>
            )}
          </Fact>
          <Fact label="الفحوص المطلوبة">{visit ? <Coded items={visit.requested_tests} category="order_type" empty="لا فحوص مطلوبة في آخر زيارة" /> : null}</Fact>
          <Fact label="الإحالات">{visit ? <Coded items={visit.requested_referrals} category="referral_specialty" empty="لا إحالات في آخر زيارة" /> : null}</Fact>
          <Fact label="آخر تثقيف صحي">{summary.last_education_date ? formatPartialDate(summary.last_education_date) : null}</Fact>
          <Fact label="آخر ملاحظات سريرية" wide>
            {visit?.clinical_notes ? <span className="whitespace-pre-line">{visit.clinical_notes}</span> : null}
          </Fact>
        </Facts>
      </Panel>
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string | null; note: string | null }) {
  return (
    <div className="rounded-xl bg-mist-50 px-3 py-2.5">
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5">
        <span className="block font-display text-2xl font-semibold">
          <Shown value={value} ltr empty="—" />
        </span>
        <span className="block text-xs text-navy-800/55">{note}</span>
      </dd>
    </div>
  )
}

function Coded({ items, category, empty }: { items: { code: string; details?: string | null }[]; category: string; empty: string }) {
  const label = useLookupLabel()
  if (items.length === 0) return <NotRecorded>{empty}</NotRecorded>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <li key={item.code} className="rounded-lg bg-mist-100 px-2 py-1 text-xs">
          {label(category, item.code)}
          {item.details && (
            <>
              {': '}
              <bdi>{item.details}</bdi>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** تنبيهات المريض المفتوحة كما يولّدها الخادم، الأشد أولاً. لا قواعد ولا حدود في الواجهة */
function AlertsPanel({ patientId }: { patientId: number }) {
  const alerts = usePatientAlerts(patientId)
  const label = useLookupLabel()
  const order = { critical: 0, warning: 1, info: 2 } as const

  return (
    <Panel title="تنبيهات السلامة">
      <SectionState pending={alerts.isPending} error={alerts.error} onRetry={() => void alerts.refetch()} label="التنبيهات" rows={1}>
        {() =>
          alerts.data && alerts.data.length > 0 ? (
            <ul className="grid gap-2 lg:grid-cols-2">
              {[...alerts.data]
                .sort((a, b) => order[a.level] - order[b.level])
                .map((alert) => {
                  const { icon: Icon, tone, ring } = ALERT_STYLE[alert.level]
                  return (
                    <li key={alert.id} className={`flex items-start gap-2.5 rounded-xl p-3 text-sm ring-1 ${tone} ${ring}`}>
                      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="font-semibold">
                          {label('alert_level', alert.level)} · {label('alert_rule', alert.rule)}
                        </p>
                        <p className="mt-0.5 leading-relaxed text-navy-800/80">{alert.message}</p>
                      </div>
                    </li>
                  )
                })}
            </ul>
          ) : (
            <Empty>
              <CircleCheck className="size-4 text-myelin-500" aria-hidden="true" />
              لا تنبيهات مفتوحة لهذا المريض.
            </Empty>
          )
        }
      </SectionState>
    </Panel>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="flex items-center gap-2 text-sm text-navy-800/65">{children}</p>
}
