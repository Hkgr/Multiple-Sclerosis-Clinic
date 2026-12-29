import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Lock, TriangleAlert } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { Card, InlineError, RetryButton, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { usePatientAppointments } from '../appointments/hooks'
import { formatDay } from '../appointments/dates'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotFound } from '../patients/records/PatientIdentity'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity } from '../patients/workspace/PatientWorkspaceHeader'
import { usePatientSummary } from '../patients/workspace/hooks'
import { fetchTreatments, fetchVisit, visitKeys } from './api'
import { VisitPatientHeader } from './components/VisitPatientHeader'
import { VisitEditForm } from './VisitEditForm'

/**
 * /patients/:patientId/visits/:visitId/edit: تعديل زيارة محفوظة بنموذج الزيارة نفسه.
 * الزيارة تُجلب من الخادم وتُجمَّد نسختها (وبصمتها) لحظة فتح النموذج: التحديث في الخلفية لا يستبدل ما يُعدَّل.
 */
export default function VisitEditPage() {
  usePageTitle('تعديل زيارة طبية')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const visitId = parseId(params.visitId)
  const label = useLookupLabel()
  const patient = usePatient(patientId)
  const lookups = useLookups()
  const visit = useQuery({
    queryKey: visitKeys.one(patientId ?? 0, visitId ?? 0),
    queryFn: () => fetchVisit(patientId ?? 0, visitId ?? 0),
    enabled: patientId !== null && visitId !== null,
    retry: false,
  })
  const appointments = usePatientAppointments(patientId ?? 0)
  const summary = usePatientSummary(patientId ?? 0)
  const treatments = useQuery({ queryKey: visitKeys.treatments(patientId ?? 0), queryFn: () => fetchTreatments(patientId ?? 0), enabled: patientId !== null })
  const queryClient = useQueryClient()
  // رفض قراءة من طلب مباشر (مراجعة التعارض، التحقق من حفظ غير مؤكد): نهائي في هذه الصفحة، والبيانات المخزنة تُزال
  const [readDenied, setReadDenied] = useState(false)
  const summaryHref = patientId && visitId ? `/patients/${patientId}/visits/${visitId}` : '/patients'

  const status = (error: unknown) => (error ? toApiError(error).status : null)
  const gone = patientId === null || visitId === null || status(patient.error) === 404 || (visit.isError && !visit.data && status(visit.error) === 404)
  // 403 نهائي ولو بقيت نسخة في الذاكرة المؤقتة: تُخفى البيانات والنموذج
  const forbidden = readDenied || status(patient.error) === 403 || status(visit.error) === 403
  const loading = patient.isPending || lookups.isPending || visit.isPending || (appointments.isPending && !appointments.isError)
  const stale = [
    patient.isError && patient.data !== undefined ? 'بيانات المريض' : null,
    lookups.isError && lookups.data !== undefined ? 'القوائم' : null,
    visit.isError && visit.data !== undefined && status(visit.error) !== 404 ? 'الزيارة' : null,
  ].filter((name) => name !== null)
  const retryStale = () => {
    if (patient.isError) void patient.refetch()
    if (lookups.isError) void lookups.refetch()
    if (visit.isError) void visit.refetch()
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={summaryHref} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          العودة إلى ملخص الزيارة
        </Link>
        <h1 id="edit-visit-heading" className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          تعديل زيارة طبية
        </h1>
        {visit.data && !forbidden && (
          <p className="mt-1 text-sm text-navy-800/70">
            زيارة {formatDay(visit.data.visit_date)} · {label('visit_type', visit.data.visit_type) ?? visit.data.visit_type}
          </p>
        )}
      </header>

      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على هذه الزيارة</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">رفض الخادم عرضها، فأُخفي النموذج ولم يُحفظ شيء. إن كنت تحتاج إليها في عملك، تواصل مع مدير النظام.</p>
        </Card>
      ) : gone ? (
        visit.isError ? (
          <Card className="px-6 py-12 text-center">
            <p className="font-semibold">لم يُعثر على هذه الزيارة.</p>
            <p className="mt-1 text-sm text-navy-800/65">ربما حُذفت، أو أن الرابط غير صحيح.</p>
          </Card>
        ) : (
          <NotFound />
        )
      ) : patient.isError && !patient.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
        </Card>
      ) : visit.isError && !visit.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل الزيارة. ${visit.error.message}`} onRetry={() => void visit.refetch()} />
        </Card>
      ) : lookups.isError && !lookups.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل القوائم اللازمة للنموذج. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : appointments.isError && !appointments.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل مواعيد المريض. ${appointments.error.message}`} onRetry={() => void appointments.refetch()} />
        </Card>
      ) : loading || !patient.data || !lookups.data || !visit.data ? (
        <div role="status" aria-label="جارٍ تحميل الزيارة" className="space-y-4">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {stale.length > 0 && (
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1 leading-relaxed">
                تعذّر تحديث {stale.join(' و')} من الخادم. ما عدّلته في النموذج باقٍ كما هو، والنسخة الأصلية التي فُتح عليها النموذج لم تتغير. الحفظ يتحقق من كل شيء على الخادم.
              </p>
              <RetryButton onRetry={retryStale}>إعادة تحميل البيانات</RetryButton>
            </div>
          )}
          <div
            className="sticky top-0 z-20 -mx-4 mb-3 border-b border-navy-800/[0.06] bg-mist-50/95 px-4 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
            style={{ minHeight: COMPACT_IDENTITY_HEIGHT }}
          >
            <CompactIdentity patient={patient.data} />
          </div>
          <VisitPatientHeader patient={patient.data} />
          <div className="mt-4">
            <VisitEditForm
              key={`${patient.data.id}-${visit.data.id}`}
              patient={patient.data}
              lookups={lookups.data}
              initial={visit.data}
              latest={visit.data}
              today={clinicToday()}
              appointments={appointments}
              treatments={treatments}
              edssHistory={summary.data?.edss.history}
              onReadDenied={() => {
                setReadDenied(true)
                if (patientId !== null) queryClient.removeQueries({ queryKey: ['patients', patientId, 'visits'] })
              }}
            />
          </div>
        </>
      )}
    </div>
  )
}
