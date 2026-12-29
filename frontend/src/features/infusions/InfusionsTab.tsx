import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Droplets, Plus, SearchX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { clinicToday, formatCount, formatEdss } from '../../lib/format'
import { formatDay } from '../appointments/dates'
import { usePatientAppointments } from '../appointments/hooks'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { primaryAction, quietAction, smallAction } from '../patients/workspace/styles'
import { Badge, NotRecorded, SectionState } from '../patients/workspace/ui'
import { fetchTreatments, treatmentKeys } from '../treatments/api'
import { fetchInfusions, infusionKeys, type InfusionListRow } from './api'
import { rituximabChoices } from './components/formSupport'
import { filterInfusions, hasListFilters, infusionSummary, nextInfusionAppointment, NO_LIST_FILTERS, type ListFilters } from './infusionValues'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

const yesNo = (value: boolean | null | undefined) => (value === true ? 'نعم' : value === false ? 'لا' : null)

/**
 * «جلسات التسريب» في ملف المريض (3.3): قائمة واحدة من GET /patients/{id}/infusions بترتيب الخادم، والعلاجات والمواعيد
 * من طلبيهما المشتركين (عدد ثابت من الطلبات، لا طلب لكل جلسة)، وتصفية محلية. القيم كما سُجّلت، والموعد القادم محجوز لا محسوب.
 */
export default function InfusionsTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()
  const label = useLookupLabel()
  const lookups = useLookups()
  const infusions = useQuery({ queryKey: infusionKeys.list(patient.id), queryFn: () => fetchInfusions(patient.id) })
  const treatments = useQuery({ queryKey: treatmentKeys.list(patient.id), queryFn: () => fetchTreatments(patient.id) })
  const appointments = usePatientAppointments(patient.id)
  const [filters, setFilters] = useState<ListFilters>(NO_LIST_FILTERS)
  const manage = can('patients.view') && can('care.manage')
  const forbidden = infusions.isError && toApiError(infusions.error).status === 403
  const rows = infusions.data ?? []
  const shown = filterInfusions(rows, filters)
  const { count, last } = infusionSummary(rows)
  const next = appointments.data ? nextInfusionAppointment(appointments.data, clinicToday()) : null
  const choices = rituximabChoices(treatments.data)
  const treatmentName = (id: number) => choices.find((row) => row.id === id)?.label ?? `علاج رقم ${id}`
  const set = (key: keyof ListFilters) => (value: string) => setFilters((all) => ({ ...all, [key]: value }))
  const code = (category: string, value: string | null | undefined) => (value ? (label(category, value) ?? value) : null)
  const decisions = lookups.data?.options.next_dose_decision ?? []
  const add = `/patients/${patient.id}/infusions/new`

  return (
    <Card aria-labelledby="infusions-title" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="infusions-title" className="flex items-center gap-2 font-display text-lg font-semibold">
            جلسات التسريب
            {infusions.data && <span className="rounded-md bg-navy-800/[0.06] px-1.5 text-sm font-medium tabular-nums">{formatCount(rows.length)}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-navy-800/60">جلسات Rituximab كما سجّلها الفريق، دون حساب أو توصية.</p>
        </div>
        {manage && !forbidden && (
          <Link to={add} state={{ from: 'workspace' }} className={primaryAction}>
            <Plus className="size-4" aria-hidden="true" />
            تسجيل تسريبة
          </Link>
        )}
      </div>

      <div className="space-y-5 px-5 pb-5">
        {forbidden ? (
          <p role="alert" className="rounded-xl bg-mist-50 p-4 text-sm text-navy-800/70">
            لا تملك صلاحية الاطلاع على جلسات تسريب هذا المريض.
          </p>
        ) : (
          <SectionState pending={infusions.isPending} error={infusions.data ? null : infusions.error} onRetry={() => void infusions.refetch()} label="جلسات التسريب" rows={4}>
            {() => (
              <>
                <dl aria-label="ملخص جلسات التسريب" className="grid gap-3 rounded-xl bg-mist-50/70 p-4 text-sm sm:grid-cols-2 lg:grid-cols-5">
                  <Summary label="عدد الجلسات">{formatCount(count)}</Summary>
                  <Summary label="آخر جلسة">{last ? formatDay(last.infusion_date, { weekday: false }) : null}</Summary>
                  <Summary label="آخر دورة">{last?.cycle_number != null ? formatCount(last.cycle_number) : null}</Summary>
                  <Summary label="آخر جرعة">{last?.dose_mg != null ? <bdi dir="ltr">{last.dose_mg} mg</bdi> : null}</Summary>
                  <Summary label="موعد التسريب القادم (محجوز)">
                    {appointments.isPending ? '…' : appointments.isError ? <NotRecorded>تعذّر التحميل</NotRecorded> : next ? `${formatDay(next.appointment_date, { weekday: false })}${next.appointment_time ? ` ${next.appointment_time.slice(0, 5)}` : ''}` : <NotRecorded>لا موعد محجوز</NotRecorded>}
                  </Summary>
                </dl>

                {rows.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-8 text-center">
                    <Droplets className="size-7 text-navy-800/30" aria-hidden="true" />
                    <p className="text-sm text-navy-800/65">لا جلسات تسريب مسجّلة لهذا المريض.</p>
                    {manage && (
                      <Link to={add} state={{ from: 'workspace' }} className={`${primaryAction} mt-2`}>
                        <Plus className="size-4" aria-hidden="true" />
                        تسجيل أول تسريبة
                      </Link>
                    )}
                  </div>
                ) : (
                  <section aria-labelledby="infusion-history" className="space-y-3">
                    <h3 id="infusion-history" className="font-display text-base font-semibold">
                      سجل الجلسات
                    </h3>
                    <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-[repeat(7,minmax(0,1fr))_auto] xl:items-end">
                      <legend className="sr-only">تصفية سجل الجلسات</legend>
                      <label className="text-xs font-medium text-navy-800/70">
                        من تاريخ
                        <input type="date" className={`${field} mt-1`} value={filters.from} max={filters.to || undefined} onChange={(event) => set('from')(event.target.value)} />
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        حتى تاريخ
                        <input type="date" className={`${field} mt-1`} value={filters.to} min={filters.from || undefined} onChange={(event) => set('to')(event.target.value)} />
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        العلاج
                        <select className={`${field} mt-1`} value={filters.treatment} onChange={(event) => set('treatment')(event.target.value)}>
                          <option value="">كل العلاجات</option>
                          {[...new Set(rows.map((row) => row.treatment_id))].map((id) => (
                            <option key={id} value={String(id)}>
                              {treatmentName(id)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs font-medium text-navy-800/70">
                        الجرعة
                        <select className={`${field} mt-1`} value={filters.dose} onChange={(event) => set('dose')(event.target.value)}>
                          <option value="">الكل</option>
                          <option value="500">500 mg</option>
                          <option value="1000">1000 mg</option>
                          <option value="none">لم تُسجّل</option>
                        </select>
                      </label>
                      <TriFilter label="اكتملت الجرعة" value={filters.completed} onChange={set('completed')} />
                      <TriFilter label="تفاعل" value={filters.reaction} onChange={set('reaction')} />
                      <label className="text-xs font-medium text-navy-800/70">
                        القرار
                        <select className={`${field} mt-1`} value={filters.decision} onChange={(event) => set('decision')(event.target.value)}>
                          <option value="">الكل</option>
                          {decisions.map((option) => (
                            <option key={option.code} value={option.code}>
                              {option.label_ar}
                            </option>
                          ))}
                          <option value="none">لم يُسجّل</option>
                        </select>
                      </label>
                      <button type="button" className={quietAction} disabled={!hasListFilters(filters)} onClick={() => setFilters(NO_LIST_FILTERS)}>
                        إزالة الفلاتر
                      </button>
                    </fieldset>
                    <p aria-live="polite" className="text-xs text-navy-800/60">
                      {hasListFilters(filters) ? `${formatCount(shown.length)} من ${formatCount(rows.length)} جلسة تطابق الفلاتر.` : `${formatCount(rows.length)} جلسة، الأحدث أولاً.`}
                    </p>
                    {shown.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 rounded-xl py-8 text-center ring-1 ring-navy-800/[0.06]">
                        <SearchX className="size-7 text-navy-800/30" aria-hidden="true" />
                        <p className="text-sm text-navy-800/65">لا جلسات تطابق الفلاتر المختارة.</p>
                      </div>
                    ) : (
                      <HistoryList rows={shown} patientId={patient.id} manage={manage} code={code} />
                    )}
                  </section>
                )}
              </>
            )}
          </SectionState>
        )}
      </div>
    </Card>
  )
}

function TriFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="text-xs font-medium text-navy-800/70">
      {label}
      <select className={`${field} mt-1`} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">الكل</option>
        <option value="true">نعم</option>
        <option value="false">لا</option>
        <option value="none">لم يُسجّل</option>
      </select>
    </label>
  )
}

function Summary({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 font-semibold tabular-nums">{children === null || children === undefined ? <NotRecorded /> : children}</dd>
    </div>
  )
}

type Code = (category: string, value: string | null | undefined) => string | null

function HistoryList({ rows, patientId, manage, code }: { rows: InfusionListRow[]; patientId: number; manage: boolean; code: Code }) {
  const show = (value: ReactNode) => (value === null || value === undefined || value === '' ? <NotRecorded /> : value)
  const href = (row: InfusionListRow) => `/patients/${patientId}/infusions/${row.id}`
  const name = (row: InfusionListRow) => `جلسة ${formatDay(row.infusion_date, { weekday: false })}`
  const timing = (row: InfusionListRow) => (row.timing ? `${code('infusion_timing', row.timing)}${row.timing === 'late' && row.delay_days != null ? ` (${row.delay_days} يوم)` : ''}` : null)
  const reaction = (row: InfusionListRow) => (row.had_reaction === true ? <Badge tone="bg-gold-400/20 text-[#6b480c]">نعم</Badge> : yesNo(row.had_reaction))
  const actions = (row: InfusionListRow) => (
    <div className="flex flex-wrap justify-end gap-1.5">
      <Link to={href(row)} className={smallAction} aria-label={`تفاصيل ${name(row)}`}>
        التفاصيل
      </Link>
      {manage && (
        <Link to={`${href(row)}/edit`} className={smallAction} aria-label={`تعديل ${name(row)}`}>
          تعديل
        </Link>
      )}
    </div>
  )
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl ring-1 ring-navy-800/[0.06] lg:block">
        <table className="w-full text-sm">
          <caption className="sr-only">سجل جلسات التسريب، الأحدث أولاً</caption>
          <thead className="bg-mist-50/70 text-xs text-navy-800/65">
            <tr>
              {['التاريخ', 'الدورة', 'الجرعة', 'التوقيت', 'EDSS', 'اكتملت', 'تفاعل', 'الشدة', 'القرار'].map((heading) => (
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
                <th scope="row" className="px-3 py-3 text-start font-medium whitespace-nowrap">
                  {formatDay(row.infusion_date, { weekday: false })}
                </th>
                <td className="px-3 py-3 tabular-nums">{show(row.cycle_number)}</td>
                <td className="px-3 py-3 whitespace-nowrap">{show(row.dose_mg != null ? <bdi dir="ltr">{row.dose_mg} mg</bdi> : null)}</td>
                <td className="px-3 py-3">{show(timing(row))}</td>
                <td className="px-3 py-3">{show(row.edss != null ? <bdi dir="ltr">{formatEdss(row.edss)}</bdi> : null)}</td>
                <td className="px-3 py-3">{show(yesNo(row.dose_completed))}</td>
                <td className="px-3 py-3">{show(reaction(row))}</td>
                <td className="px-3 py-3">{row.had_reaction === true ? show(code('severity', row.reaction_severity)) : '—'}</td>
                <td className="px-3 py-3">{show(code('next_dose_decision', row.next_dose_decision))}</td>
                <td className="px-3 py-3">{actions(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden" aria-label="سجل جلسات التسريب">
        {rows.map((row) => (
          <li key={row.id} className="rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{formatDay(row.infusion_date, { weekday: false })}</p>
                <p className="text-sm text-navy-800/65">
                  {row.cycle_number != null ? `الدورة ${formatCount(row.cycle_number)}` : 'الدورة لم تُسجّل'} · {row.dose_mg != null ? `${row.dose_mg} mg` : 'الجرعة لم تُسجّل'}
                </p>
              </div>
              {actions(row)}
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <Item label="التوقيت">{timing(row)}</Item>
              <Item label="EDSS">{row.edss != null ? <bdi dir="ltr">{formatEdss(row.edss)}</bdi> : null}</Item>
              <Item label="اكتملت الجرعة">{yesNo(row.dose_completed)}</Item>
              <Item label="تفاعل">{row.had_reaction === true ? `نعم${row.reaction_severity ? ` · ${code('severity', row.reaction_severity)}` : ''}` : yesNo(row.had_reaction)}</Item>
              <Item label="القرار">{code('next_dose_decision', row.next_dose_decision)}</Item>
            </dl>
          </li>
        ))}
      </ul>
    </>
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
