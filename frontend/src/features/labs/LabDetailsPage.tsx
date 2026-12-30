import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronLeft, ChevronRight, CircleCheck, GitCompare, Lock, Pencil, Trash2 } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { usePatientAlerts } from '../patients/workspace/hooks'
import { ALERT_STYLE } from '../patients/workspace/styles'
import { NotRecorded } from '../patients/workspace/ui'
import { fetchLab, labKeys, type Lab } from './api'
import { LabDeleteDialog } from './components/LabDeleteDialog'
import { useContextLabel, useLabTests, usePatientLabs } from './hooks'
import { displayValue, sameDayIndex, sectionOfGroup, type LabTestDef } from './labValues'

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-50'

const GROUP_TITLES: Record<string, string> = { blood: 'الدم والمناعة', organs: 'وظائف الأعضاء والفيتامينات', infection: 'العدوى والمناعة النوعية', other: 'نتائج أخرى' }

/** تفاصيل تحليل محفوظ، للقراءة، من GET /patients/{p}/labs/{l}. القيم كما سُجّلت بوحداتها، دون تفسير أو مدى مرجعي */
export default function LabDetailsPage() {
  usePageTitle('تفاصيل التحليل')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const labId = parseId(params.labId)
  const location = useLocation()
  const state = (location.state ?? {}) as { saved?: unknown; replayed?: unknown; edited?: unknown }
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<Lab | null>(null)
  const [readDenied, setReadDenied] = useState(false)
  const patient = usePatient(patientId)
  const id = patientId ?? 0
  const lab = useQuery({ queryKey: labKeys.one(id, labId ?? 0), queryFn: () => fetchLab(id, labId ?? 0), enabled: patientId !== null && labId !== null, retry: false })
  const list = usePatientLabs(id, patientId !== null)
  const alerts = usePatientAlerts(id)
  const status = lab.isError ? toApiError(lab.error).status : null
  const notFound = patientId === null || labId === null || status === 404
  // التحليل وقائمة التحاليل قراءة واحدة: رفض أيهما (ولو في تحديث خلفي) يخفي التحليل والتنقل بين التحاليل ونافذة الحذف
  const listDenied = list.isError && toApiError(list.error).status === 403
  const forbidden = readDenied || status === 403 || listDenied || (patient.isError && toApiError(patient.error).status === 403)
  const manage = can('patients.view') && can('care.manage')
  const deletable = can('patients.view') && can('patients.delete')
  const shown = forbidden ? null : (lab.data ?? null)
  const identity = patient.data ? { id: patient.data.id, full_name: patient.data.full_name, code: patient.data.code } : null
  // القائمة بترتيب الخادم (الأحدث أولاً): «السابق» أقدم و«التالي» أحدث
  const rows = forbidden ? [] : (list.data ?? [])
  const index = rows.findIndex((row) => row.id === labId)
  const older = index >= 0 ? rows[index + 1] : undefined
  const newer = index > 0 ? rows[index - 1] : undefined
  const linkedAlerts = (alerts.data ?? []).filter((alert) => alert.lab_panel_id === labId)

  function denyRead() {
    setDeleting(null)
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: labKeys.all(patientId) })
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        {patientId !== null && (
          <Link to={`/patients/${patientId}/labs`} className={backLink}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى التحاليل
          </Link>
        )}
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">تفاصيل التحليل</h1>
        {patient.data && !forbidden && (
          <p className="mt-1 text-sm text-navy-800/70">
            {patient.data.full_name} · <bdi className="font-semibold tabular-nums">{patient.data.code}</bdi>
          </p>
        )}
      </header>

      {state.saved === true && shown && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-myelin-500/[0.07] p-4 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          <CircleCheck className="mt-0.5 size-5 shrink-0 text-myelin-600" aria-hidden="true" />
          <p className="font-semibold">
            {state.edited === true ? 'حُفظت تعديلات التحليل.' : state.replayed === true ? 'تبيّن أن التحليل حُفظ في المحاولة السابقة، فلم يُحفظ مرة ثانية.' : 'حُفظ التحليل.'}
          </p>
        </div>
      )}

      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <p className="font-semibold">لا تملك صلاحية الاطلاع على هذا التحليل.</p>
          <p className="text-sm text-navy-800/65">رفض الخادم عرضه، فلم تُعرض بياناته.</p>
        </Card>
      ) : notFound ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">لم يُعثر على هذا التحليل.</p>
          <p className="mt-1 text-sm text-navy-800/65">ربما حُذف، أو أن الرابط غير صحيح.</p>
        </Card>
      ) : lab.isError ? (
        <Card>
          <InlineError message={`تعذّر تحميل التحليل. ${lab.error.message}`} onRetry={() => void lab.refetch()} />
        </Card>
      ) : lab.isPending || !shown ? (
        <div role="status" aria-label="جارٍ تحميل التحليل" className="space-y-3">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {manage && (
              <Link to={`/patients/${patientId}/labs/${shown.id}/edit`} className={action}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل التحليل
              </Link>
            )}
            {deletable && (
              <button type="button" className={`${action} text-crimson-600 hover:border-crimson-500/40 hover:bg-crimson-500/[0.06]`} onClick={() => setDeleting(shown)} disabled={!identity}>
                <Trash2 className="size-4" aria-hidden="true" />
                حذف التحليل
              </button>
            )}
            {older && (
              <Link to={`/patients/${patientId}/labs/compare?a=${older.id}&b=${shown.id}`} className={action}>
                <GitCompare className="size-4" aria-hidden="true" />
                مقارنة بالسابق
              </Link>
            )}
            <nav aria-label="التنقل بين التحاليل" className="ms-auto flex gap-2">
              {older ? (
                <Link to={`/patients/${patientId}/labs/${older.id}`} className={action}>
                  <ChevronRight className="size-4" aria-hidden="true" />
                  السابق
                </Link>
              ) : null}
              {newer ? (
                <Link to={`/patients/${patientId}/labs/${newer.id}`} className={action}>
                  التالي
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Link>
              ) : null}
            </nav>
          </div>
          {linkedAlerts.length > 0 && (
            <ul aria-label="تنبيهات هذا التحليل" className="space-y-2">
              {linkedAlerts.map((alert) => {
                const style = ALERT_STYLE[alert.level]
                const Icon = style.icon
                return (
                  <li key={alert.id} className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm ring-1 ${style.tone} ${style.ring}`}>
                    <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {alert.message}
                  </li>
                )
              })}
            </ul>
          )}
          <LabDetails lab={shown} patientId={patientId ?? 0} sameDay={sameDayIndex(rows).get(shown.id) ?? null} />
        </>
      )}

      {identity && !forbidden && (
        <LabDeleteDialog key={`delete:${patientId}:${labId}`} lab={deleting} patient={identity} leaveTo={`/patients/${patientId}/labs`} onClose={() => setDeleting(null)} onReadDenied={denyRead} />
      )}
    </div>
  )
}

function LabDetails({ lab, patientId, sameDay }: { lab: Lab; patientId: number; sameDay: { index: number; of: number } | null }) {
  const contextLabel = useContextLabel()
  const { tests } = useLabTests()
  const groups = new Map<string, { def: LabTestDef | undefined; code: string; value: (typeof lab.results)[number]['value'] }[]>()
  for (const row of lab.results) {
    const def = tests.find((test) => test.code === row.code)
    const group = sectionOfGroup(def?.group)
    groups.set(group, [...(groups.get(group) ?? []), { def, code: row.code, value: row.value }])
  }
  return (
    <div className="space-y-3">
      <Block title="بيانات التحليل">
        <div className="mb-1 flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
          <span className="font-display text-xl font-semibold">{formatDay(lab.panel_date)}</span>
          {sameDay && <span className="text-sm text-navy-800/60">{`التحليل ${sameDay.index} من ${sameDay.of} في هذا اليوم`}</span>}
        </div>
        <Item label="السياق">{contextLabel(lab.context)}</Item>
        {lab.treatment && (
          <Item label="العلاج المرتبط">
            <Link to={`/patients/${patientId}/treatments/${lab.treatment.id}`} className="font-medium text-myelin-600 underline-offset-2 hover:underline">
              <bdi dir="auto">{lab.treatment.medication_name ?? 'علاج'}</bdi>
              {lab.treatment.start_date ? ` · بدأ ${formatDay(lab.treatment.start_date, { weekday: false })}` : ''}
              {lab.treatment.deleted ? ' · محذوف من السجل' : ''}
            </Link>
          </Item>
        )}
        {lab.infusion && (
          <Item label="جلسة التسريب المرتبطة">
            <Link to={`/patients/${patientId}/infusions/${lab.infusion.id}`} className="font-medium text-myelin-600 underline-offset-2 hover:underline">
              جلسة {lab.infusion.infusion_date ? formatDay(lab.infusion.infusion_date, { weekday: false }) : ''}
              {lab.infusion.cycle_number != null ? ` · الدورة ${lab.infusion.cycle_number}` : ''}
              {lab.infusion.deleted ? ' · محذوفة من السجل' : ''}
            </Link>
          </Item>
        )}
        <Item label="عدد النتائج">
          <bdi className="tabular-nums">{lab.results.length}</bdi>
        </Item>
      </Block>
      {lab.results.length === 0 ? (
        <Card className="p-5 text-sm">
          <NotRecorded>لا نتائج مسجّلة في هذا التحليل.</NotRecorded>
        </Card>
      ) : (
        (['blood', 'organs', 'infection', 'other'] as const)
          .filter((group) => groups.has(group))
          .map((group) => (
            <Block key={group} title={GROUP_TITLES[group]}>
              {(groups.get(group) ?? []).map(({ def, code, value }) => (
                <Item key={code} label={def ? `${def.name_ar} (${code})${def.retired ? ' · قيمة تاريخية' : ''}` : code}>
                  {displayValue(value) === null ? null : (
                    <bdi dir={typeof value === 'number' ? 'ltr' : 'auto'} className="tabular-nums">
                      {displayValue(value)}
                      {typeof value === 'number' && def?.unit ? ` ${def.unit}` : ''}
                    </bdi>
                  )}
                </Item>
              ))}
            </Block>
          ))
      )}
      <Block title="العدوى الحديثة وتحاليل أخرى">
        <Item label="عدوى حديثة">{lab.recent_infection === true ? 'نعم' : lab.recent_infection === false ? 'لا' : null}</Item>
        {lab.recent_infection === true && <Item label="تفاصيل العدوى">{lab.recent_infection_details}</Item>}
        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="text-xs font-medium text-navy-800/60">تحاليل أخرى</dt>
          <dd className="mt-0.5">{lab.other_tests ? <p className="leading-relaxed whitespace-pre-line">{lab.other_tests}</p> : <NotRecorded />}</dd>
        </div>
      </Block>
      <Block title="التفسير والمراجعة">
        <div className="sm:col-span-2 lg:col-span-3">{lab.interpretation ? <p className="leading-relaxed whitespace-pre-line">{lab.interpretation}</p> : <NotRecorded>لا تفسير مسجّل</NotRecorded>}</div>
      </Block>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 font-display text-base font-semibold">{title}</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </Card>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-navy-800">{empty ? <NotRecorded /> : children}</dd>
    </div>
  )
}
