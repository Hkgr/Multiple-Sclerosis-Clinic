import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pill, Plus, SearchX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatCount, formatEdss } from '../../lib/format'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { Badge, NotRecorded, SectionState } from '../patients/workspace/ui'
import { fetchTreatments, treatmentKeys, type Treatment } from './api'
import { StopTreatmentDialog } from './components/StopTreatmentDialog'
import { filterHistory, hasHistoryFilters, isRituximab, NO_HISTORY_FILTERS, treatmentSummary, type HistoryFilters } from './treatmentValues'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

/**
 * «العلاجات الدوائية» في ملف المريض (3.1 و3.2): قائمة واحدة كاملة من GET /patients/{id}/treatments بترتيب الخادم،
 * دون جلب تفاصيل كل علاج، وتصفية محلية عليها. القيم كما سجّلها الطبيب، بلا توصية ولا تفسير.
 */
export default function TreatmentsTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()
  const label = useLookupLabel()
  const lookups = useLookups()
  const treatments = useQuery({ queryKey: treatmentKeys.list(patient.id), queryFn: () => fetchTreatments(patient.id) })
  const [filters, setFilters] = useState<HistoryFilters>(NO_HISTORY_FILTERS)
  const [stopping, setStopping] = useState<Treatment | null>(null)
  const [readDenied, setReadDenied] = useState(false)
  const manage = can('patients.view') && can('clinical.manage')
  const forbidden = readDenied || (treatments.isError && toApiError(treatments.error).status === 403)
  const rows = treatments.data ?? []
  const current = rows.filter((row) => row.is_current)
  const shown = filterHistory(rows, filters)
  const summary = treatmentSummary(rows)
  const names = [...new Set(rows.map((row) => row.medication_name))]
  const reasons = [...new Set(rows.flatMap((row) => (row.stop_reason ? [row.stop_reason] : [])))]
  const set = (key: keyof HistoryFilters) => (value: string) => setFilters((all) => ({ ...all, [key]: value }))
  const code = (category: string, value: string | null | undefined) => (value ? (label(category, value) ?? value) : null)

  return (
    <Card aria-labelledby="treatments-title" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="treatments-title" className="flex items-center gap-2 font-display text-lg font-semibold">
            العلاجات الدوائية
            {treatments.data && <span className="rounded-md bg-navy-800/[0.06] px-1.5 text-sm font-medium tabular-nums">{formatCount(rows.length)}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-navy-800/60">العلاجات المعدّلة لسير المرض وملف Rituximab، كما سجّلها الطبيب.</p>
        </div>
        {manage && !forbidden && (
          <Link to={`/patients/${patient.id}/treatments/new`} className={primaryAction}>
            <Plus className="size-4" aria-hidden="true" />
            إضافة علاج
          </Link>
        )}
      </div>

      <div className="space-y-5 px-5 pb-5">
        {forbidden ? (
          <p role="alert" className="rounded-xl bg-mist-50 p-4 text-sm text-navy-800/70">
            لا تملك صلاحية الاطلاع على علاجات هذا المريض.
          </p>
        ) : (
          <SectionState pending={treatments.isPending} error={treatments.data ? null : treatments.error} onRetry={() => void treatments.refetch()} label="العلاجات الدوائية" rows={4}>
            {() =>
              rows.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <Pill className="size-7 text-navy-800/30" aria-hidden="true" />
                  <p className="text-sm text-navy-800/65">لا علاجات دوائية مسجّلة لهذا المريض.</p>
                  {manage && (
                    <Link to={`/patients/${patient.id}/treatments/new`} className={`${primaryAction} mt-2`}>
                      <Plus className="size-4" aria-hidden="true" />
                      إضافة أول علاج
                    </Link>
                  )}
                </div>
              ) : (
                <>
                  <dl aria-label="ملخص العلاجات" className="grid gap-3 rounded-xl bg-mist-50/70 p-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium text-navy-800/60">العلاجات الحالية</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums">{formatCount(summary.current)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-navy-800/60">العلاجات السابقة</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums">{formatCount(summary.past)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-navy-800/60">بدء أحدث علاج حالي</dt>
                      <dd className="mt-0.5 font-semibold">{summary.latestCurrentStart ? formatDay(summary.latestCurrentStart) : <NotRecorded />}</dd>
                    </div>
                  </dl>

                  <section aria-labelledby="current-treatments">
                    <h3 id="current-treatments" className="mb-2 font-display text-base font-semibold">
                      العلاجات الحالية
                    </h3>
                    {current.length === 0 ? (
                      <p className="rounded-xl bg-mist-50 px-4 py-3 text-sm text-navy-800/70">لا يوجد علاج حالي مسجل.</p>
                    ) : (
                      <ul className="grid gap-3 lg:grid-cols-2">
                        {current.map((row) => (
                          <li key={row.id} className="rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="flex flex-wrap items-center gap-2 font-semibold">
                                  <bdi dir="auto">{row.medication_name}</bdi>
                                  <Badge tone="bg-myelin-500/10 text-myelin-600">علاج حالي</Badge>
                                  {isRituximab(row) && <Badge tone="bg-navy-600/10 text-navy-700">Rituximab · {formatCount(row.infusions_count)} تسريبة مسجّلة</Badge>}
                                </p>
                                <p className="text-sm text-navy-800/65">
                                  {row.line_number != null ? `الخط العلاجي ${row.line_number}` : 'الخط العلاجي غير مسجّل'} ·{' '}
                                  {row.start_date ? `بدأ ${formatDay(row.start_date)}` : 'تاريخ البدء غير مسجّل'}
                                </p>
                              </div>
                            </div>
                            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                              <Item label="الجرعة والنظام">{row.dose_regimen ? <bdi dir="auto">{row.dose_regimen}</bdi> : null}</Item>
                              <Item label="مصدر الدواء">{code('drug_source', row.drug_source)}</Item>
                              <Item label="الالتزام">{code('adherence', row.adherence)}</Item>
                              <Item label="الفعالية المسجّلة">{code('effectiveness', row.effectiveness)}</Item>
                              <Item label="الأثر الجانبي الرئيسي">{code('main_side_effect', row.main_side_effect)}</Item>
                              <Item label="EDSS عند البدء">{row.edss_at_start != null ? <bdi dir="ltr">{formatEdss(row.edss_at_start)}</bdi> : null}</Item>
                            </dl>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <Link to={`/patients/${patient.id}/treatments/${row.id}`} className={smallAction} aria-label={`تفاصيل ${row.medication_name}`}>
                                التفاصيل
                              </Link>
                              {manage && (
                                <>
                                  <Link to={`/patients/${patient.id}/treatments/${row.id}/edit`} className={smallAction} aria-label={`تعديل ${row.medication_name}`}>
                                    تعديل
                                  </Link>
                                  <button type="button" className={smallAction} onClick={() => setStopping(row)} disabled={!lookups.data} aria-label={`إيقاف ${row.medication_name}`}>
                                    إيقاف العلاج
                                  </button>
                                  <Link to={`/patients/${patient.id}/treatments/${row.id}/switch`} className={smallAction} aria-label={`تبديل ${row.medication_name}`}>
                                    تبديل العلاج
                                  </Link>
                                </>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section aria-labelledby="treatment-history" className="space-y-3">
                    <h3 id="treatment-history" className="font-display text-base font-semibold">
                      التاريخ العلاجي
                    </h3>
                    <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
                      <legend className="sr-only">تصفية التاريخ العلاجي</legend>
                      <label className="text-xs font-medium text-navy-800/70">
                        الدواء
                        <select className={`${field} mt-1`} value={filters.medication} onChange={(event) => set('medication')(event.target.value)}>
                          <option value="">كل الأدوية</option>
                          {names.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        حالة العلاج
                        <select className={`${field} mt-1`} value={filters.status} onChange={(event) => set('status')(event.target.value)}>
                          <option value="">الكل</option>
                          <option value="current">حالي</option>
                          <option value="past">سابق</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        سبب الإيقاف
                        <select className={`${field} mt-1`} value={filters.stopReason} onChange={(event) => set('stopReason')(event.target.value)}>
                          <option value="">كل الأسباب</option>
                          {reasons.map((reason) => (
                            <option key={reason} value={reason}>
                              {code('stop_reason', reason)}
                            </option>
                          ))}
                          <option value="none">غير مسجّل</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        بدأ من
                        <input type="date" className={`${field} mt-1`} value={filters.from} max={filters.to || undefined} onChange={(event) => set('from')(event.target.value)} />
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        بدأ حتى
                        <input type="date" className={`${field} mt-1`} value={filters.to} min={filters.from || undefined} onChange={(event) => set('to')(event.target.value)} />
                      </label>
                      <button type="button" className={quietAction} disabled={!hasHistoryFilters(filters)} onClick={() => setFilters(NO_HISTORY_FILTERS)}>
                        إزالة الفلاتر
                      </button>
                    </fieldset>
                    <p aria-live="polite" className="text-xs text-navy-800/60">
                      {hasHistoryFilters(filters) ? `${formatCount(shown.length)} من ${formatCount(rows.length)} علاجاً تطابق الفلاتر.` : `${formatCount(rows.length)} علاجاً، الحالي أولاً ثم الأحدث بدءاً.`}
                    </p>
                    {shown.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 rounded-xl py-8 text-center ring-1 ring-navy-800/[0.06]">
                        <SearchX className="size-7 text-navy-800/30" aria-hidden="true" />
                        <p className="text-sm text-navy-800/65">لا علاجات تطابق الفلاتر المختارة.</p>
                      </div>
                    ) : (
                      <HistoryList rows={shown} patientId={patient.id} code={code} />
                    )}
                  </section>
                </>
              )
            }
          </SectionState>
        )}
      </div>
      {lookups.data && !forbidden && (
        <StopTreatmentDialog
          key={stopping?.id ?? 'none'}
          treatment={stopping}
          patient={{ id: patient.id, full_name: patient.full_name, code: patient.code }}
          lookups={lookups.data}
          onClose={() => setStopping(null)}
          onStopped={() => setStopping(null)}
          onReadDenied={() => {
            setStopping(null)
            setReadDenied(true)
          }}
        />
      )}
    </Card>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-navy-800/60">{label}</dt>
      <dd>{children === null || children === undefined || children === '' ? <NotRecorded /> : children}</dd>
    </div>
  )
}

function HistoryList({ rows, patientId, code }: { rows: Treatment[]; patientId: number; code: (category: string, value: string | null | undefined) => string | null }) {
  const show = (value: string | null) => value ?? <NotRecorded />
  const status = (row: Treatment) => (row.is_current ? <Badge tone="bg-myelin-500/10 text-myelin-600">حالي</Badge> : <Badge>سابق</Badge>)
  const href = (row: Treatment) => `/patients/${patientId}/treatments/${row.id}`
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl ring-1 ring-navy-800/[0.06] md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">التاريخ العلاجي، الحالي أولاً ثم الأحدث بدءاً</caption>
          <thead className="bg-mist-50/70 text-xs text-navy-800/65">
            <tr>
              {['الخط', 'الدواء', 'البدء', 'الإيقاف', 'سبب الإيقاف', 'نوع التبديل', 'الفعالية'].map((heading) => (
                <th key={heading} scope="col" className="px-3 py-2.5 text-start font-medium">
                  {heading}
                </th>
              ))}
              <th scope="col" className="px-3 py-2.5">
                <span className="sr-only">الإجراءات</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-navy-800/[0.06]">
                <td className="px-3 py-3 tabular-nums">{row.line_number ?? <NotRecorded>—</NotRecorded>}</td>
                <td className="px-3 py-3 font-medium">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <bdi dir="auto">{row.medication_name}</bdi>
                    {status(row)}
                  </span>
                </td>
                <td className="px-3 py-3 whitespace-nowrap">{row.start_date ? formatDay(row.start_date) : <NotRecorded />}</td>
                <td className="px-3 py-3 whitespace-nowrap">{row.is_current ? '—' : row.stop_date ? formatDay(row.stop_date) : <NotRecorded />}</td>
                <td className="px-3 py-3">{row.is_current ? '—' : show(code('stop_reason', row.stop_reason))}</td>
                <td className="px-3 py-3">{show(code('switch_type', row.switch_type))}</td>
                <td className="px-3 py-3">{show(code('effectiveness', row.effectiveness))}</td>
                <td className="px-3 py-3 text-end">
                  <Link to={href(row)} className={smallAction} aria-label={`تفاصيل ${row.medication_name}`}>
                    التفاصيل
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden" aria-label="التاريخ العلاجي">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 font-semibold">
                  <bdi dir="auto">{row.medication_name}</bdi>
                  {status(row)}
                </p>
                <p className="text-sm text-navy-800/65">{row.line_number != null ? `الخط العلاجي ${row.line_number}` : 'الخط العلاجي غير مسجّل'}</p>
              </div>
              <Link to={href(row)} className={smallAction} aria-label={`تفاصيل ${row.medication_name}`}>
                التفاصيل
              </Link>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <Item label="البدء">{row.start_date ? formatDay(row.start_date) : null}</Item>
              <Item label="الإيقاف">{row.is_current ? '—' : row.stop_date ? formatDay(row.stop_date) : null}</Item>
              <Item label="سبب الإيقاف">{row.is_current ? '—' : code('stop_reason', row.stop_reason)}</Item>
              <Item label="نوع التبديل">{code('switch_type', row.switch_type)}</Item>
              <Item label="الفعالية">{code('effectiveness', row.effectiveness)}</Item>
            </dl>
          </li>
        ))}
      </ul>
    </>
  )
}
