import type { ReactNode } from 'react'
import { Card, RetryButton, Skeleton } from '../../../components/ui/PageState'
import { ageFrom, formatCount, formatEdss, formatPartialDate } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import type { PatientRecord } from '../../patients/records/api'
import { currentDiagnosis } from '../../patients/records/display'
import { signedEdss } from '../../patients/workspace/format'
import { usePatientAlerts, usePatientSummary } from '../../patients/workspace/hooks'
import { Badge, NotRecorded } from '../../patients/workspace/ui'

/**
 * هوية المريض وما سُجّل له سابقاً، للمراجعة قبل الزيارة. كل ما هنا من السجل ولا يُنسخ إلى نموذج اليوم.
 * الملخص والتنبيهات يُحمَّلان ويفشلان وحدهما، ولا يمنعان إدخال الزيارة.
 */
export function VisitPatientHeader({ patient }: { patient: PatientRecord }) {
  const label = useLookupLabel()
  const summary = usePatientSummary(patient.id)
  const alerts = usePatientAlerts(patient.id)
  const diagnosis = currentDiagnosis(patient)
  const age = ageFrom(patient.birth_year, patient.birth_month)
  const data = summary.data
  const edss = data?.edss
  const activity = data?.diagnosis?.disease_activity

  return (
    <Card className="overflow-hidden" aria-labelledby="visit-patient-name">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 pt-4 sm:px-5">
        <h2 id="visit-patient-name" className="font-display text-lg font-semibold">
          {patient.full_name}
        </h2>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-navy-800/70">
          <bdi className="font-semibold text-navy-800 tabular-nums">{patient.code}</bdi>
          <span>{[label('sex', patient.sex), age === null ? null : `${formatCount(age)} سنة`].filter(Boolean).join(' · ')}</span>
          {diagnosis ? (
            <Badge tone="bg-myelin-500/10 text-myelin-600">
              {diagnosis.diagnosis === 'other' ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other')) : label('diagnosis', diagnosis.diagnosis)}
              {diagnosis.diagnosis === 'ms' && diagnosis.phenotype && (
                <>
                  {' · '}
                  <bdi>{label('phenotype', diagnosis.phenotype)}</bdi>
                </>
              )}
            </Badge>
          ) : (
            <NotRecorded>لم يُسجَّل تشخيص</NotRecorded>
          )}
          {activity && <Badge>نشاط المرض: {label('disease_activity', activity)}</Badge>}
        </p>
      </div>
      <p className="px-4 pt-2 text-xs text-navy-800/55 sm:px-5">من السجل السابق للمراجعة فقط، ولا يُنسخ إلى زيارة اليوم.</p>

      {summary.isError ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-navy-800/[0.06] bg-mist-50/70 px-4 py-3 text-sm sm:px-5">
          <p role="alert" className="text-navy-800/75">
            تعذّر تحميل السجل السابق. يمكنك متابعة إدخال الزيارة. {summary.error.message}
          </p>
          <RetryButton onRetry={() => void summary.refetch()} />
        </div>
      ) : (
        <dl aria-label="السجل السابق للمريض" aria-busy={summary.isPending} className="-mb-px mt-3 flex flex-wrap border-t border-navy-800/[0.06]">
          <Cell label="آخر EDSS مسجّل" pending={!data}>
            {edss?.current ? <EdssValue value={edss.current.edss} date={edss.current.date} /> : <NotRecorded />}
          </Cell>
          <Cell label="EDSS السابق" pending={!data}>
            {edss?.previous ? <EdssValue value={edss.previous.edss} date={edss.previous.date} /> : <NotRecorded>لا تقييم سابق</NotRecorded>}
          </Cell>
          <Cell label="الفرق بينهما" pending={!data}>
            {edss?.current && edss.previous && edss.change !== null && edss.change !== undefined ? (
              <bdi dir="ltr" className="font-display font-semibold tabular-nums">
                {signedEdss(edss.change)}
              </bdi>
            ) : (
              <NotRecorded>يلزم تقييمان</NotRecorded>
            )}
          </Cell>
          <Cell label="العلاج الحالي (DMT)" pending={!data}>
            {data && data.treatment.current.length > 0 ? (
              <bdi dir="ltr" className="font-medium">
                {data.treatment.current.map((treatment) => treatment.medication).join(' + ')}
              </bdi>
            ) : (
              <NotRecorded>لا علاج حالي مسجّل</NotRecorded>
            )}
          </Cell>
          <Cell label="آخر زيارة" pending={!data}>
            {data?.last_visit ? formatPartialDate(data.last_visit.date) : <NotRecorded>لا زيارات مسجّلة</NotRecorded>}
          </Cell>
          <Cell label="التنبيهات المفتوحة" pending={alerts.isPending}>
            {alerts.isError ? (
              <span className="text-crimson-600">تعذّر التحميل</span>
            ) : (alerts.data ?? []).length > 0 ? (
              <span>
                <span className="tabular-nums">{formatCount(alerts.data?.length ?? 0)}</span> مفتوحة
              </span>
            ) : (
              <NotRecorded>لا تنبيهات مفتوحة</NotRecorded>
            )}
          </Cell>
        </dl>
      )}
    </Card>
  )
}

function EdssValue({ value, date }: { value: number; date: string }) {
  return (
    <>
      <bdi dir="ltr" className="font-display font-semibold tabular-nums">
        {formatEdss(value)}
      </bdi>
      <span className="ms-1.5 text-xs text-navy-800/55">{formatPartialDate(date)}</span>
    </>
  )
}

function Cell({ label, pending, children }: { label: string; pending: boolean; children: ReactNode }) {
  return (
    <div className="-me-px min-w-0 flex-1 basis-[9.5rem] border-e border-b border-navy-800/[0.06] px-4 py-2 sm:px-5">
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-sm text-navy-800">{pending ? <Skeleton className="mt-1 h-5 w-16" /> : children}</dd>
    </div>
  )
}
