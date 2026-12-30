import { Suspense, useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link, NavLink, Outlet, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { usePageTitle } from '../../../lib/usePageTitle'
import { backLink, parseId } from '../records/display'
import { usePatient } from '../records/hooks'
import { NotFound } from '../records/PatientIdentity'
import type { PatientRecord } from '../records/api'
import type { WorkspaceContext } from './hooks'
import { COMPACT_IDENTITY_HEIGHT, CompactIdentity, PatientWorkspaceHeader } from './PatientWorkspaceHeader'
import { tabHref, WORKSPACE_TABS } from './tabs'

/**
 * ملف المريض السريري: رأس ثابت، وشريط تبويبات بروابط حقيقية (الرجوع والتقدّم في المتصفح يعملان)،
 * والتبويب الحالي. المسار يحمل المعرّف الداخلي فقط، والعنوان عام لا يحمل الاسم.
 */
export default function PatientWorkspace() {
  usePageTitle('ملف المريض')
  const id = parseId(useParams().patientId)
  const patient = usePatient(id)

  if (id === null) {
    return (
      <div className="mx-auto max-w-7xl">
        <BackLink />
        <NotFound />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl">
      {patient.isPending ? (
        <div role="status" aria-label="جارٍ تحميل ملف المريض" className="space-y-4">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-56 w-full rounded-2xl" />
            <Skeleton className="h-56 w-full rounded-2xl lg:col-span-2" />
          </div>
        </div>
      ) : patient.isError ? (
        <>
          <BackLink />
          {toApiError(patient.error).status === 404 ? (
            <NotFound />
          ) : (
            <Card className="mt-3">
              <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
            </Card>
          )}
        </>
      ) : (
        <>
          <StickyHeader patient={patient.data} />
          <Suspense fallback={<TabLoading />}>
            {/* مفتاح المريض: تبديل المريض يبدأ التبويب من جديد، فلا تبقى حالة أو نموذج من المريض السابق */}
            <div id="patient-tab" className="mt-4">
              <Outlet key={id} context={{ patient: patient.data } satisfies WorkspaceContext} />
            </div>
          </Suspense>
        </>
      )}
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/patients" className={backLink}>
      <ArrowRight className="size-4" aria-hidden="true" />
      العودة إلى المرضى
    </Link>
  )
}

/**
 * الرأس الكامل، ثم شريط التبويبات الثابت أعلى الشاشة. حين يخرج الرأس من الشاشة تظهر فوق التبويبات هوية
 * مختصرة في سطر واحد. تُرسم فوق الشريط (لا فيه)، ويُزاح الشريط بارتفاعها: ارتفاع الشريط في الصفحة لا يتغيّر،
 * فلا يقفز المحتوى عند ظهورها واختفائها.
 */
function StickyHeader({ patient }: { patient: PatientRecord }) {
  const header = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const element = header.current
    if (!element) return
    // الرأس «خارج الشاشة» حين يمر طرفه السفلي تحت شريط التبويبات (نحو 48px)
    const observer = new IntersectionObserver(([entry]) => setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0), {
      rootMargin: '-48px 0px 0px 0px',
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      <div ref={header}>
        <PatientWorkspaceHeader patient={patient} />
      </div>
      <div
        className="sticky z-20 -mx-4 mt-3 border-b border-navy-800/[0.08] bg-mist-50/95 px-4 backdrop-blur-sm sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
        style={{ top: compact ? COMPACT_IDENTITY_HEIGHT : 0 }}
      >
        {compact && (
          <div className="absolute inset-x-0 bottom-full border-b border-navy-800/[0.06] bg-mist-50/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
            <CompactIdentity patient={patient} />
          </div>
        )}
        <WorkspaceTabs patient={patient} />
      </div>
    </>
  )
}

function WorkspaceTabs({ patient }: { patient: PatientRecord }) {
  return (
    <nav aria-label="أقسام ملف المريض">
      <ul className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:thin]">
        {WORKSPACE_TABS.filter((tab) => tab.visibleFor?.(patient) ?? true).map((tab) => (
          <li key={tab.path || 'overview'} className="shrink-0">
            <NavLink
              to={tabHref(patient.id, tab)}
              end
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-1.5 border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-myelin-500 ${
                  isActive ? 'border-myelin-500 text-navy-800' : 'border-transparent text-navy-800/60 hover:border-navy-800/20 hover:text-navy-800'
                }`
              }
            >
              <tab.icon className="size-4" aria-hidden="true" />
              {tab.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function TabLoading() {
  return (
    <div role="status" aria-label="جارٍ تحميل القسم" className="mt-4 grid gap-4 lg:grid-cols-2">
      <Skeleton className="h-48 w-full rounded-2xl" />
      <Skeleton className="h-48 w-full rounded-2xl" />
    </div>
  )
}
