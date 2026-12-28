import { useState, type ReactNode } from 'react'
import { ArrowRight, Eye, EyeOff, Pencil, Printer, SearchX, UserRound } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { ageFrom, formatCount } from '../../../lib/format'
import { usePageTitle } from '../../../lib/usePageTitle'
import { usePermissions } from '../../auth/hooks'
import { useLookupLabel } from '../../lookups/hooks'
import type { PatientRecord } from './api'
import { backLink, currentDiagnosis, diagnosisText, FOLLOW_UP_TONE, parseId, type SheetPatient } from './display'
import { usePatient } from './hooks'
import { PatientSheet } from './PatientSheet'

const action =
  'inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-navy-800/15 bg-white px-3.5 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

export default function PatientProfilePage() {
  // العنوان عام: اسم المريض لا يدخل سجل المتصفح ولا عناوين التبويبات
  usePageTitle('ملف المريض')
  const id = parseId(useParams().patientId)
  const patient = usePatient(id)

  if (id === null) return <NotFound />

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/patients" className={backLink}>
        <ArrowRight className="size-4" aria-hidden="true" />
        العودة إلى المرضى
      </Link>

      {patient.isPending ? (
        <div role="status" aria-label="جارٍ تحميل ملف المريض" className="mt-3 space-y-4">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-64 w-full rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        </div>
      ) : patient.isError ? (
        toApiError(patient.error).status === 404 ? (
          <NotFound />
        ) : (
          <Card className="mt-3">
            <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
          </Card>
        )
      ) : (
        <Profile patient={patient.data} />
      )}
    </div>
  )
}

export function NotFound() {
  return (
    <Card className="mt-3 flex flex-col items-center gap-3 px-6 py-14 text-center">
      <SearchX className="size-7 text-navy-800/35" aria-hidden="true" />
      <h1 className="font-display text-lg font-semibold">لم يُعثر على هذا المريض</h1>
      <p className="max-w-sm text-sm leading-relaxed text-navy-800/65">ربما حُذف سجله، أو أن الرابط غير صحيح. ابحث عنه في قائمة المرضى.</p>
    </Card>
  )
}

function Profile({ patient }: { patient: PatientRecord }) {
  const { can } = usePermissions()
  const canEdit = can('patients.manage')
  const canExport = can('data.export')

  return (
    <>
      <PatientHeader patient={patient}>
        {(canEdit || canExport) && (
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Link to={`/patients/${patient.id}/edit`} className={action}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل البيانات
              </Link>
            )}
            {canExport && (
              <Link to={`/patients/${patient.id}/print`} className={action}>
                <Printer className="size-4" aria-hidden="true" />
                تصدير البطاقة
              </Link>
            )}
          </div>
        )}
      </PatientHeader>
      <PatientSheet patient={patient} nationalId={<NationalId value={patient.national_id} />} />
    </>
  )
}

/** رأس الملف: الاسم والرمز وملخص سطر واحد. children: أزرار الإجراءات */
export function PatientHeader({ patient, children }: { patient: SheetPatient; children?: ReactNode }) {
  const label = useLookupLabel()
  const age = ageFrom(patient.birth_year, patient.birth_month)
  const followUp = patient.follow_up_status ? label('follow_up_status', patient.follow_up_status) : null
  const diagnosis = diagnosisText(label, currentDiagnosis(patient))

  return (
    <Card className="mt-3 p-5 sm:p-6 print:mt-0 print:p-4 print:shadow-none print:ring-navy-800/20" aria-labelledby="patient-name">
      <div className="flex flex-wrap items-start gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-myelin-500/10 text-myelin-600 print:hidden">
          <UserRound className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 id="patient-name" className="font-display text-2xl font-semibold print:text-xl">
            {patient.full_name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-navy-800/70">
            <bdi className="font-semibold tabular-nums">{patient.code}</bdi>
            <span>{[label('sex', patient.sex), age === null ? null : `${formatCount(age)} سنة`].filter(Boolean).join(' · ')}</span>
            {diagnosis && <bdi>{diagnosis}</bdi>}
            {patient.follow_up_status && followUp && (
              <span className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${FOLLOW_UP_TONE[patient.follow_up_status] ?? FOLLOW_UP_TONE.transferred}`}>
                {followUp}
              </span>
            )}
          </p>
        </div>
        {children}
      </div>
    </Card>
  )
}

/** الرقم الوطني مخفي افتراضياً (عدا آخر 3 للرقم الطويل)، ويظهر كاملاً عند الطلب فقط */
function NationalId({ value }: { value: string }) {
  const [shown, setShown] = useState(false)
  const masked = value.length >= 7 ? `${'•'.repeat(value.length - 3)}${value.slice(-3)}` : '•'.repeat(value.length)
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {shown ? (
        <bdi dir="ltr" className="font-medium tabular-nums">
          {value}
        </bdi>
      ) : (
        <>
          <bdi dir="ltr" aria-hidden="true" className="font-medium tabular-nums">
            {masked}
          </bdi>
          <span className="sr-only">مخفي</span>
        </>
      )}
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => setShown((current) => !current)}
        className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
      >
        {shown ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
        {shown ? 'إخفاء' : 'إظهار'}
      </button>
    </span>
  )
}
