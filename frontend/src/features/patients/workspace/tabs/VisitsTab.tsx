import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, GitCompareArrows, Plus, SearchX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../../../../components/ui/PageState'
import { toApiError } from '../../../../lib/apiError'
import { formatCount, formatEdss } from '../../../../lib/format'
import { formatDay } from '../../../appointments/dates'
import { usePermissions } from '../../../auth/hooks'
import { useLookupLabel } from '../../../lookups/hooks'
import { fetchVisits, visitKeys, type VisitRow } from '../../../visits/api'
import { filterVisits, hasFilters, NO_FILTERS, newestFirst, signed, visitEdssSummary, type HistoryFilters } from '../../../visits/visitHistory'
import { useWorkspacePatient } from '../hooks'
import { primaryAction, quietAction, smallAction } from '../styles'
import { NotRecorded, SectionState } from '../ui'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

/**
 * سجل الزيارات الطبية للمريض (GET /patients/{id}/visits): قائمة واحدة بلا تفاصيل كل زيارة، الأحدث أولاً،
 * وتصفية محلية عليها. لا تفسير سريري: القيم كما سُجّلت، والفرق في EDSS حسابي بين آخر زيارتين فيهما EDSS.
 */
export default function VisitsTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()
  const label = useLookupLabel()
  const visits = useQuery({ queryKey: visitKeys.list(patient.id), queryFn: () => fetchVisits(patient.id) })
  const [filters, setFilters] = useState<HistoryFilters>(NO_FILTERS)
  const create = can('clinical.manage')
  // رفض الخادم (403) نهائي: لا بيانات ولا إعادة محاولة
  const forbidden = visits.isError && toApiError(visits.error).status === 403
  const rows = newestFirst(visits.data ?? [])
  const shown = filterVisits(rows, filters)
  const edss = visitEdssSummary(rows)
  const latest = rows[0] ?? null
  const set = (key: keyof HistoryFilters) => (value: string) => setFilters((current) => ({ ...current, [key]: value }))

  const doctors = [...new Map(rows.filter((row) => row.doctor_id != null).map((row) => [String(row.doctor_id), row.doctor_name ?? `طبيب رقم ${row.doctor_id}`])).entries()]
  const types = [...new Set(rows.map((row) => row.visit_type))]
  const statuses = [...new Set(rows.flatMap((row) => (row.disease_status ? [row.disease_status] : [])))]
  const optionLabel = (category: string, code: string) => label(category, code) ?? code

  return (
    <Card aria-labelledby="visits-title" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="visits-title" className="flex items-center gap-2 font-display text-lg font-semibold">
            الزيارات الطبية
            {visits.data && <span className="rounded-md bg-navy-800/[0.06] px-1.5 text-sm font-medium tabular-nums">{formatCount(rows.length)}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-navy-800/60">كل زيارات المريض المسجّلة، الأحدث أولاً.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {latest && (
            <Link to={`/patients/${patient.id}/visits/${latest.id}`} className={smallAction}>
              <ClipboardList className="size-4" aria-hidden="true" />
              آخر زيارة
            </Link>
          )}
          {rows.length >= 2 && (
            <Link to={`/patients/${patient.id}/visits/compare`} className={smallAction}>
              <GitCompareArrows className="size-4" aria-hidden="true" />
              مقارنة زيارتين
            </Link>
          )}
          {create && (
            <Link to={`/patients/${patient.id}/visits/new`} state={{ from: 'workspace' }} className={primaryAction}>
              <Plus className="size-4" aria-hidden="true" />
              تسجيل زيارة جديدة
            </Link>
          )}
        </div>
      </div>

      <div className="px-5 pb-5">
        {forbidden ? (
          <p role="alert" className="rounded-xl bg-mist-50 p-4 text-sm text-navy-800/70">
            لا تملك صلاحية الاطلاع على زيارات هذا المريض.
          </p>
        ) : (
        <SectionState pending={visits.isPending} error={visits.data ? null : visits.error} onRetry={() => void visits.refetch()} label="الزيارات الطبية" rows={4}>
          {() =>
            rows.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <ClipboardList className="size-7 text-navy-800/30" aria-hidden="true" />
                <p className="text-sm text-navy-800/65">لا زيارات طبية مسجّلة لهذا المريض.</p>
                {create && (
                  <Link to={`/patients/${patient.id}/visits/new`} state={{ from: 'workspace' }} className={`${primaryAction} mt-2`}>
                    <Plus className="size-4" aria-hidden="true" />
                    تسجيل أول زيارة
                  </Link>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <dl aria-label="ملخص الزيارات" className="grid gap-3 rounded-xl bg-mist-50/70 p-4 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs font-medium text-navy-800/60">عدد الزيارات</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums">{formatCount(rows.length)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-navy-800/60">آخر زيارة</dt>
                    <dd className="mt-0.5 font-semibold">{latest ? formatDay(latest.visit_date) : <NotRecorded />}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-navy-800/60">آخر EDSS ضمن الزيارات</dt>
                    <dd className="mt-0.5">
                      {edss.latest && typeof edss.latest.edss === 'number' ? (
                        <>
                          <bdi dir="ltr" className="font-semibold tabular-nums">
                            {formatEdss(edss.latest.edss)}
                          </bdi>{' '}
                          <span className="text-navy-800/60">({formatDay(edss.latest.visit_date)})</span>
                          {edss.change !== null && edss.previous && typeof edss.previous.edss === 'number' && (
                            <span className="block text-xs text-navy-800/65">
                              الفرق عن الزيارة السابقة التي فيها EDSS ({formatEdss(edss.previous.edss)}):{' '}
                              <bdi dir="ltr" className="tabular-nums">
                                {signed(edss.change)}
                              </bdi>
                            </span>
                          )}
                        </>
                      ) : (
                        <NotRecorded>لم يُسجَّل EDSS في أي زيارة</NotRecorded>
                      )}
                    </dd>
                    <p className="mt-1 text-xs text-navy-800/50">من الزيارات وحدها. قد تكون في ملف المريض تقييمات مستقلة أحدث.</p>
                  </div>
                </dl>

                <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
                  <legend className="sr-only">تصفية الزيارات</legend>
                  <label className="text-xs font-medium text-navy-800/70">
                    من تاريخ
                    <input type="date" className={`${field} mt-1`} value={filters.from} max={filters.to || undefined} onChange={(event) => set('from')(event.target.value)} />
                  </label>
                  <label className="text-xs font-medium text-navy-800/70">
                    إلى تاريخ
                    <input type="date" className={`${field} mt-1`} value={filters.to} min={filters.from || undefined} onChange={(event) => set('to')(event.target.value)} />
                  </label>
                  <label className="text-xs font-medium text-navy-800/70">
                    نوع الزيارة
                    <select className={`${field} mt-1`} value={filters.type} onChange={(event) => set('type')(event.target.value)}>
                      <option value="">كل الأنواع</option>
                      {types.map((code) => (
                        <option key={code} value={code}>
                          {optionLabel('visit_type', code)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-medium text-navy-800/70">
                    الطبيب
                    <select className={`${field} mt-1`} value={filters.doctor} onChange={(event) => set('doctor')(event.target.value)}>
                      <option value="">كل الأطباء</option>
                      {doctors.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                      {rows.some((row) => row.doctor_id == null) && <option value="none">بلا طبيب محدد</option>}
                    </select>
                  </label>
                  <label className="text-xs font-medium text-navy-800/70">
                    حالة المرض
                    <select className={`${field} mt-1`} value={filters.status} onChange={(event) => set('status')(event.target.value)}>
                      <option value="">كل الحالات</option>
                      {statuses.map((code) => (
                        <option key={code} value={code}>
                          {optionLabel('disease_status', code)}
                        </option>
                      ))}
                      {rows.some((row) => !row.disease_status) && <option value="none">غير مسجّلة</option>}
                    </select>
                  </label>
                  <button type="button" className={quietAction} disabled={!hasFilters(filters)} onClick={() => setFilters(NO_FILTERS)}>
                    إزالة الفلاتر
                  </button>
                </fieldset>

                <p aria-live="polite" className="text-xs text-navy-800/60">
                  {hasFilters(filters) ? `${formatCount(shown.length)} من ${formatCount(rows.length)} زيارة تطابق الفلاتر.` : `${formatCount(rows.length)} زيارة.`}
                </p>

                {shown.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 rounded-xl py-8 text-center ring-1 ring-navy-800/[0.06]">
                    <SearchX className="size-7 text-navy-800/30" aria-hidden="true" />
                    <p className="text-sm text-navy-800/65">لا زيارات تطابق الفلاتر المختارة.</p>
                    <button type="button" className={smallAction} onClick={() => setFilters(NO_FILTERS)}>
                      إزالة الفلاتر
                    </button>
                  </div>
                ) : (
                  <VisitList rows={shown} patientId={patient.id} label={optionLabel} />
                )}
              </div>
            )
          }
        </SectionState>
        )}
      </div>
    </Card>
  )
}

function VisitList({ rows, patientId, label }: { rows: VisitRow[]; patientId: number; label: (category: string, code: string) => string }) {
  const value = (category: string, code: string | null | undefined) => (code ? label(category, code) : <NotRecorded />)
  const edss = (row: VisitRow) =>
    typeof row.edss === 'number' ? (
      <bdi dir="ltr" className="tabular-nums">
        {formatEdss(row.edss)}
      </bdi>
    ) : (
      <NotRecorded />
    )
  const doctor = (row: VisitRow) => row.doctor_name ?? <NotRecorded />
  const href = (row: VisitRow) => `/patients/${patientId}/visits/${row.id}`

  return (
    <>
      {/* سطح المكتب: جدول */}
      <div className="hidden overflow-x-auto rounded-xl ring-1 ring-navy-800/[0.06] md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">الزيارات الطبية، الأحدث أولاً</caption>
          <thead className="bg-mist-50/70 text-xs text-navy-800/65">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                التاريخ
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                النوع
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                الطبيب
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                EDSS
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                حالة المرض
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                القرار العلاجي
              </th>
              <th scope="col" className="px-4 py-2.5 text-start font-medium">
                <span className="sr-only">الإجراءات</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-navy-800/[0.06]">
                <td className="px-4 py-3 font-medium whitespace-nowrap">{formatDay(row.visit_date)}</td>
                <td className="px-4 py-3">{label('visit_type', row.visit_type)}</td>
                <td className="px-4 py-3">{doctor(row)}</td>
                <td className="px-4 py-3">{edss(row)}</td>
                <td className="px-4 py-3">{value('disease_status', row.disease_status)}</td>
                <td className="px-4 py-3">{value('treatment_decision', row.treatment_decision)}</td>
                <td className="px-4 py-3 text-end">
                  <Link to={href(row)} className={smallAction} aria-label={`تفاصيل زيارة ${formatDay(row.visit_date)}`}>
                    التفاصيل
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* الجوال: بطاقات */}
      <ul className="space-y-2 md:hidden" aria-label="الزيارات الطبية، الأحدث أولاً">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold">{formatDay(row.visit_date)}</p>
                <p className="text-sm text-navy-800/65">{label('visit_type', row.visit_type)}</p>
              </div>
              <Link to={href(row)} className={smallAction} aria-label={`تفاصيل زيارة ${formatDay(row.visit_date)}`}>
                التفاصيل
              </Link>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-xs text-navy-800/60">الطبيب</dt>
                <dd>{doctor(row)}</dd>
              </div>
              <div>
                <dt className="text-xs text-navy-800/60">EDSS</dt>
                <dd>{edss(row)}</dd>
              </div>
              <div>
                <dt className="text-xs text-navy-800/60">حالة المرض</dt>
                <dd>{value('disease_status', row.disease_status)}</dd>
              </div>
              <div>
                <dt className="text-xs text-navy-800/60">القرار العلاجي</dt>
                <dd>{value('treatment_decision', row.treatment_decision)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  )
}
