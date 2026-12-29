import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Lock, TriangleAlert } from 'lucide-react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { Card, InlineError, RetryButton, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { usePatientAppointments } from '../appointments/hooks'
import { useCurrentUser } from '../auth/hooks'
import { useLookups } from '../lookups/hooks'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { NotFound } from '../patients/records/PatientIdentity'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity } from '../patients/workspace/PatientWorkspaceHeader'
import { usePatientSummary } from '../patients/workspace/hooks'
import { fetchTreatments, visitKeys } from './api'
import { VisitPatientHeader } from './components/VisitPatientHeader'
import { VisitForm } from './VisitForm'

/** ما يمرّره الاستقبال مع الرابط (حالة التنقل لا العنوان): الموعد كما عُرض، دون أي بيانات للمريض. يُتحقق منه كأي مدخل */
const startStateSchema = z.object({
  from: z.enum(['reception', 'workspace']).optional(),
  appointment: z
    .object({
      id: z.number(),
      revision: z.string().min(1),
      appointment_date: z.string(),
      appointment_time: z.string().nullable(),
      appointment_type: z.string(),
      visit_type: z.string().nullish(),
      status: z.string(),
    })
    .optional(),
})

/**
 * /patients/:patientId/visits/new[?appointment=ID]: المسار يحمل المعرّفات الداخلية فقط.
 * التحديث يعيد بناء الصفحة من الخادم (المريض ومواعيده)، والقيم المدخلة في ذاكرة الصفحة فقط.
 */
export default function NewVisitPage() {
  usePageTitle('تسجيل زيارة طبية')
  const id = parseId(useParams().patientId)
  const [search] = useSearchParams()
  const location = useLocation()
  const rawAppointment = search.get('appointment')
  const appointmentId = rawAppointment === null ? null : parseId(rawAppointment)
  const state = startStateSchema.safeParse(location.state ?? {})
  const startState = state.success ? state.data : {}
  const shown = startState.appointment && startState.appointment.id === appointmentId ? startState.appointment : null
  const from = startState.from ?? (appointmentId !== null ? 'reception' : 'workspace')

  const patient = usePatient(id)
  const lookups = useLookups()
  const appointments = usePatientAppointments(id ?? 0)
  const summary = usePatientSummary(id ?? 0)
  const treatments = useQuery({ queryKey: visitKeys.treatments(id ?? 0), queryFn: () => fetchTreatments(id ?? 0), enabled: id !== null })
  const user = useCurrentUser()
  const backTo = from === 'reception' ? { href: '/reception', label: 'العودة إلى الاستقبال' } : { href: id ? `/patients/${id}` : '/patients', label: 'العودة إلى ملف المريض' }
  const invalidLink = id === null || (rawAppointment !== null && appointmentId === null)

  if (invalidLink) {
    return (
      <div className="mx-auto max-w-6xl">
        <Link to="/patients" className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          العودة إلى المرضى
        </Link>
        <NotFound />
      </div>
    )
  }

  const loading = patient.isPending || lookups.isPending || (appointments.isPending && !appointments.isError)
  // فشل التحميل الأول يحجب النموذج. فشل مؤقت في الخلفية (الشبكة، 500، 503) بعد أن حُمّلت البيانات لا يحجبه: النموذج يبقى
  // بكل ما أُدخل (ومحاولة الحفظ المعلّقة)، مع تنبيه وإعادة محاولة. أما الرفض فنهائي ولو بقيت نسخة في الذاكرة المؤقتة:
  // ملف حُذف (404) «غير موجود»، وصلاحية سُحبت (403) تُخفي بيانات المريض والنموذج، فلا حفظ ولا إعادة لمحاولة معلّقة.
  // 401 تعالجه الذاكرة المؤقتة مركزياً (انتهاء الجلسة)
  const patientStatus = patient.isError ? toApiError(patient.error).status : null
  const patientGone = patientStatus === 404
  const patientForbidden = patientStatus === 403
  const stale = [patient.isError && patient.data !== undefined && !patientGone && !patientForbidden ? 'بيانات المريض' : null, lookups.isError && lookups.data !== undefined ? 'القوائم' : null].filter(
    (name) => name !== null,
  )
  const retryStale = () => {
    if (patient.isError) void patient.refetch()
    if (lookups.isError) void lookups.refetch()
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4">
        <Link to={backTo.href} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          {backTo.label}
        </Link>
        <h1 id="new-visit-heading" className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          تسجيل زيارة طبية
        </h1>
      </header>

      {patientGone ? (
        <NotFound />
      ) : patientForbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold">لا تملك صلاحية الاطلاع على ملف هذا المريض</h2>
          <p className="max-w-md text-sm leading-relaxed text-navy-800/70">
            رفض الخادم عرض الملف، فأُخفي النموذج ولم تُحفظ الزيارة. إن كنت تحتاج إليه في عملك، تواصل مع مدير النظام.
          </p>
        </Card>
      ) : patient.isError && !patient.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
        </Card>
      ) : lookups.isError && !lookups.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل القوائم اللازمة للنموذج. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : appointments.isError && !appointments.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل مواعيد المريض، وهي لازمة لربط الزيارة بموعدها. ${appointments.error.message}`} onRetry={() => void appointments.refetch()} />
        </Card>
      ) : loading || !patient.data || !lookups.data ? (
        <div role="status" aria-label="جارٍ تحميل بيانات الزيارة" className="space-y-4">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {stale.length > 0 && (
            <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1 leading-relaxed">
                تعذّر تحديث {stale.join(' و')} من الخادم. ما أدخلته في النموذج باقٍ كما هو، والمعروض آخر نسخة حُمّلت. الحفظ يتحقق من كل شيء على الخادم.
              </p>
              <RetryButton onRetry={retryStale}>إعادة تحميل البيانات</RetryButton>
            </div>
          )}
          {/* هوية مختصرة ثابتة أثناء التمرير: الاسم والرمز والتشخيص، دون رقم وطني */}
          <div
            className="sticky top-0 z-20 -mx-4 mb-3 border-b border-navy-800/[0.06] bg-mist-50/95 px-4 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
            style={{ minHeight: COMPACT_IDENTITY_HEIGHT }}
          >
            <CompactIdentity patient={patient.data} />
          </div>
          <VisitPatientHeader patient={patient.data} />
          <div className="mt-4">
            <VisitForm
              key={patient.data.id}
              patient={patient.data}
              lookups={lookups.data}
              today={clinicToday()}
              appointments={appointments}
              treatments={treatments}
              lastEdss={summary.data?.edss.current}
              start={{ appointmentId, shown }}
              doctorDefault={user.data?.role?.code === 'doctor' ? 'حسابك (الطبيب الذي يحفظ الزيارة)' : 'غير محدد'}
              backTo={backTo}
              from={from}
            />
          </div>
        </>
      )}
    </div>
  )
}
