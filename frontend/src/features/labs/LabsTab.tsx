import { useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Equal, FlaskConical, GitCompare, Plus, SearchX } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatCount } from '../../lib/format'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { useLookups } from '../lookups/hooks'
import { useWorkspacePatient, usePatientAlerts } from '../patients/workspace/hooks'
import { ALERT_STYLE, primaryAction, quietAction } from '../patients/workspace/styles'
import { NotRecorded, SectionState } from '../patients/workspace/ui'
import { fetchLab, labKeys, type Lab, type LabListRow } from './api'
import { LabChartView } from './components/LabChartView'
import { LabDeleteDialog } from './components/LabDeleteDialog'
import { LabList } from './components/LabList'
import { LabTimeline } from './components/LabTimeline'
import { useContextLabel, useLabTests, usePatientLabs } from './hooks'
import { CARD_CODES, filterLabs, hasListFilters, labSummary, latestByTest, NO_LIST_FILTERS, numberText, testsInUse, type LabTestDef, type LatestCard, type ListFilters } from './labValues'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

const VIEWS = [
  { value: 'list', label: 'سجل التحاليل' },
  { value: 'timeline', label: 'الجدول الزمني' },
  { value: 'chart', label: 'المخططات' },
] as const
type View = (typeof VIEWS)[number]['value']

/** تنبيهات الخادم الخاصة بالتحاليل (AlertService)، لا قواعد في الواجهة */
const LAB_RULES = ['lab_limit', 'infusion_labs_missing']

/**
 * «التحاليل المخبرية» في ملف المريض (2.1 و3.3 و5.3): GET /patients/{id}/labs مرة واحدة (بنتائجها)، وكل العروض
 * (آخر النتائج، السجل، الجدول الزمني، المخططات) منها محلياً. العرض المختار في العنوان (?view=) لأنه لا يحمل بيانات.
 * القيم كما سُجّلت بوحداتها: لا مدى مرجعي ولا لون «طبيعي» ولا تفسير.
 */
export default function LabsTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const lookups = useLookups()
  const { tests } = useLabTests()
  const [readDenied, setReadDenied] = useState(false)
  // بعد رفض القراءة لا يُعاد الطلب تلقائياً ولا يُعرض شيء من الذاكرة حتى قراءة ناجحة (إعادة فتح التبويب)
  const labs = usePatientLabs(patient.id, !readDenied)
  const alerts = usePatientAlerts(patient.id)
  const contextLabel = useContextLabel()
  const [search, setSearch] = useSearchParams()
  const [filters, setFilters] = useState<ListFilters>(NO_LIST_FILTERS)
  const [selected, setSelected] = useState<number[]>([])
  const [deleting, setDeleting] = useState<Lab | null>(null)
  const [opening, setOpening] = useState<number | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  // التحليل المختار للمخطط في ذاكرة الصفحة فقط: لا رمز تحليل في العنوان
  const [chartCode, setChartCode] = useState('WBC')
  const listDenied = labs.isError && toApiError(labs.error).status === 403
  const manage = can('patients.view') && can('care.manage')
  const deletable = can('patients.view') && can('patients.delete')
  const forbidden = readDenied || listDenied
  const rawView = search.get('view')
  const view: View = VIEWS.some((item) => item.value === rawView) ? (rawView as View) : 'list'
  const rows = forbidden ? [] : (labs.data ?? [])
  const inUse = testsInUse(tests, rows)
  const shown = filterLabs(rows, filters)
  const { count, last } = labSummary(rows)
  const labAlerts = (alerts.data ?? []).filter((alert) => LAB_RULES.includes(alert.rule))
  const alertsFor = (panelId: number) => labAlerts.filter((alert) => alert.lab_panel_id === panelId).length
  const add = `/patients/${patient.id}/labs/new`
  const compare = selected.length === 2 ? `/patients/${patient.id}/labs/compare?a=${selected[0]}&b=${selected[1]}` : `/patients/${patient.id}/labs/compare`
  const set = (key: keyof ListFilters) => (value: string) => setFilters((all) => ({ ...all, [key]: value }))
  const contexts = lookups.data?.options.lab_context ?? []

  // 403 ولو في تحديث خلفي وفي الذاكرة نسخة: تُمحى بيانات التحاليل وتُغلق نافذة الحذف
  useEffect(() => {
    if (listDenied) denyRead()
  })

  // رابط قديم فيه ?test=: يُتجاهل ويُنظَّف العنوان دون تعطيل الصفحة
  useEffect(() => {
    if (search.has('test'))
      setSearch(
        (params) => {
          const copy = new URLSearchParams(params)
          copy.delete('test')
          return copy
        },
        { replace: true },
      )
  }, [search, setSearch])

  function setView(next: View) {
    setSearch(
      (params) => {
        const copy = new URLSearchParams(params)
        if (next === 'list') copy.delete('view')
        else copy.set('view', next)
        return copy
      },
      { replace: true },
    )
  }

  function toggle(id: number) {
    setSelected((all) => (all.includes(id) ? all.filter((item) => item !== id) : all.length < 2 ? [...all, id] : all))
  }

  /** نافذة الحذف تحتاج بصمة التحليل كما هو الآن (القائمة بلا بصمة): تُقرأ التفاصيل ثم تُفتح */
  async function openDelete(row: LabListRow) {
    if (opening !== null) return
    setOpening(row.id)
    setOpenError(null)
    try {
      const lab = await queryClient.fetchQuery({ queryKey: labKeys.one(patient.id, row.id), queryFn: () => fetchLab(patient.id, row.id), staleTime: 0 })
      setDeleting(lab)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 403) denyRead()
      else if (apiError.status === 404) {
        setOpenError('لم يعد هذا التحليل موجوداً (ربما حُذف من مكان آخر).')
        void labs.refetch()
      } else setOpenError('تعذّر تحميل التحليل لتأكيد حذفه. أعد المحاولة.')
    } finally {
      setOpening(null)
    }
  }

  function denyRead() {
    if (readDenied) return
    setDeleting(null)
    setSelected([])
    setReadDenied(true)
    queryClient.removeQueries({ queryKey: labKeys.all(patient.id) })
  }

  const identity = { id: patient.id, full_name: patient.full_name, code: patient.code }

  return (
    <Card aria-labelledby="labs-title" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
        <div>
          <h2 id="labs-title" className="flex items-center gap-2 font-display text-lg font-semibold">
            التحاليل المخبرية
            {labs.data && !forbidden && <span className="rounded-md bg-navy-800/[0.06] px-1.5 text-sm font-medium tabular-nums">{formatCount(count)}</span>}
          </h2>
          <p className="mt-0.5 text-sm text-navy-800/60">
            {labs.data && !forbidden ? (last ? `آخر تحليل: ${formatDay(last.panel_date, { weekday: false })}` : 'لا تحاليل مسجّلة بعد.') : 'النتائج كما سجّلها الفريق، دون تفسير أو مدى مرجعي.'}
          </p>
        </div>
        {!forbidden && (
          <div className="flex flex-wrap gap-2">
            {rows.length >= 2 && (
              <Link to={compare} className={`${quietAction} gap-2 ring-1 ring-navy-800/15`}>
                <GitCompare className="size-4" aria-hidden="true" />
                {selected.length === 2 ? 'مقارنة التحليلين المحددين' : 'مقارنة النتائج'}
              </Link>
            )}
            {manage && (
              <Link to={add} state={{ from: 'workspace' }} className={primaryAction}>
                <Plus className="size-4" aria-hidden="true" />
                إضافة تحليل
              </Link>
            )}
          </div>
        )}
      </div>

      <div className="space-y-5 px-5 pb-5">
        {forbidden ? (
          <p role="alert" className="rounded-xl bg-mist-50 p-4 text-sm text-navy-800/70">
            لا تملك صلاحية الاطلاع على تحاليل هذا المريض.
          </p>
        ) : (
          <SectionState pending={labs.isPending} error={labs.data ? null : labs.error} onRetry={() => void labs.refetch()} label="التحاليل" rows={4}>
            {() => (
              <>
                {labAlerts.length > 0 && (
                  <ul aria-label="تنبيهات التحاليل" className="space-y-2">
                    {labAlerts.map((alert) => {
                      const style = ALERT_STYLE[alert.level]
                      const Icon = style.icon
                      return (
                        <li key={alert.id} className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm ring-1 ${style.tone} ${style.ring}`}>
                          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span className="flex-1">{alert.message}</span>
                          {alert.lab_panel_id ? (
                            <Link to={`/patients/${patient.id}/labs/${alert.lab_panel_id}`} className="shrink-0 font-medium underline-offset-2 hover:underline">
                              فتح التحليل
                            </Link>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                )}

                {rows.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-8 text-center">
                    <FlaskConical className="size-7 text-navy-800/30" aria-hidden="true" />
                    <p className="text-sm text-navy-800/65">لا تحاليل مسجّلة لهذا المريض.</p>
                    {manage && (
                      <Link to={add} state={{ from: 'workspace' }} className={`${primaryAction} mt-2`}>
                        <Plus className="size-4" aria-hidden="true" />
                        إضافة أول تحليل
                      </Link>
                    )}
                  </div>
                ) : (
                  <>
                    <section aria-labelledby="latest-labs">
                      <h3 id="latest-labs" className="mb-2 font-display text-base font-semibold">
                        آخر النتائج
                      </h3>
                      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {latestByTest(rows, CARD_CODES).map((card) => (
                          <LatestCardView key={card.code} card={card} test={tests.find((test) => test.code === card.code)} patientId={patient.id} />
                        ))}
                      </ul>
                    </section>

                    <div role="tablist" aria-label="طريقة العرض" className="flex flex-wrap gap-1 rounded-xl bg-mist-50 p-1">
                      {VIEWS.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          role="tab"
                          aria-selected={view === item.value}
                          onClick={() => setView(item.value)}
                          className={`min-h-11 flex-1 rounded-lg px-3 text-sm font-medium ${view === item.value ? 'bg-white text-navy-800 shadow-sm ring-1 ring-navy-800/10' : 'text-navy-800/70 hover:bg-white/60'}`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    {view === 'timeline' ? (
                      <LabTimeline panels={rows} tests={tests} patientId={patient.id} contextLabel={contextLabel} />
                    ) : view === 'chart' ? (
                      <LabChartView
                        panels={rows}
                        tests={inUse}
                        patientId={patient.id}
                        contextLabel={contextLabel}
                        code={chartCode}
                        onCode={setChartCode}
                      />
                    ) : (
                      <section aria-labelledby="lab-history" className="space-y-3">
                        <h3 id="lab-history" className="font-display text-base font-semibold">
                          سجل التحاليل
                        </h3>
                        <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(6,minmax(0,1fr))_auto] 2xl:items-end">
                          <legend className="sr-only">تصفية سجل التحاليل</legend>
                          <label className="text-xs font-medium text-navy-800/70">
                            من تاريخ
                            <input type="date" className={`${field} mt-1`} value={filters.from} max={filters.to || undefined} onChange={(event) => set('from')(event.target.value)} />
                          </label>
                          <label className="text-xs font-medium text-navy-800/70">
                            حتى تاريخ
                            <input type="date" className={`${field} mt-1`} value={filters.to} min={filters.from || undefined} onChange={(event) => set('to')(event.target.value)} />
                          </label>
                          <label className="text-xs font-medium text-navy-800/70">
                            السياق
                            <select className={`${field} mt-1`} value={filters.context} onChange={(event) => set('context')(event.target.value)}>
                              <option value="">كل السياقات</option>
                              {contexts.map((option) => (
                                <option key={option.code} value={option.code}>
                                  {option.label_ar}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs font-medium text-navy-800/70">
                            فيه التحليل
                            <select className={`${field} mt-1`} value={filters.test} onChange={(event) => set('test')(event.target.value)}>
                              <option value="">أي تحليل</option>
                              {inUse.map((test) => (
                                <option key={test.code} value={test.code}>
                                  {test.name_ar} ({test.code})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs font-medium text-navy-800/70">
                            العلاج المرتبط
                            <select className={`${field} mt-1`} value={filters.treatment} onChange={(event) => set('treatment')(event.target.value)}>
                              <option value="">الكل</option>
                              {unique(rows.flatMap((row) => (row.treatment ? [{ id: row.treatment.id, label: `${row.treatment.medication_name ?? 'علاج'}${row.treatment.start_date ? ` · ${formatDay(row.treatment.start_date, { weekday: false })}` : ''}` }] : []))).map((item) => (
                                <option key={item.id} value={String(item.id)}>
                                  {item.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs font-medium text-navy-800/70">
                            جلسة التسريب
                            <select className={`${field} mt-1`} value={filters.infusion} onChange={(event) => set('infusion')(event.target.value)}>
                              <option value="">الكل</option>
                              {unique(rows.flatMap((row) => (row.infusion ? [{ id: row.infusion.id, label: `جلسة ${row.infusion.infusion_date ? formatDay(row.infusion.infusion_date, { weekday: false }) : ''}` }] : []))).map((item) => (
                                <option key={item.id} value={String(item.id)}>
                                  {item.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button type="button" className={quietAction} disabled={!hasListFilters(filters)} onClick={() => setFilters(NO_LIST_FILTERS)}>
                            إزالة الفلاتر
                          </button>
                        </fieldset>
                        <p aria-live="polite" className="text-xs text-navy-800/60">
                          {hasListFilters(filters) ? `${formatCount(shown.length)} من ${formatCount(rows.length)} تحليل تطابق الفلاتر.` : `${formatCount(rows.length)} تحليل، الأحدث أولاً.`}
                          {selected.length > 0 && ` محدد للمقارنة: ${selected.length} من 2.`}
                        </p>
                        {openError && (
                          <p role="alert" className="rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
                            {openError}
                          </p>
                        )}
                        {shown.length === 0 ? (
                          <div className="flex flex-col items-center gap-2 rounded-xl py-8 text-center ring-1 ring-navy-800/[0.06]">
                            <SearchX className="size-7 text-navy-800/30" aria-hidden="true" />
                            <p className="text-sm text-navy-800/65">لا تحاليل تطابق الفلاتر المختارة.</p>
                          </div>
                        ) : (
                          <LabList
                            rows={shown}
                            all={rows}
                            tests={tests}
                            patientId={patient.id}
                            manage={manage}
                            deletable={deletable}
                            contextLabel={contextLabel}
                            alertsFor={alertsFor}
                            selected={selected}
                            onSelect={toggle}
                            onDelete={(row) => void openDelete(row)}
                            opening={opening}
                          />
                        )}
                      </section>
                    )}
                  </>
                )}
              </>
            )}
          </SectionState>
        )}
      </div>
      {!forbidden && <LabDeleteDialog key={`delete:${patient.id}:${deleting?.id ?? 0}`} lab={deleting} patient={identity} onClose={() => setDeleting(null)} onReadDenied={denyRead} />}
    </Card>
  )
}

function unique<T extends { id: number }>(items: T[]): T[] {
  return items.filter((item, index) => items.findIndex((other) => other.id === item.id) === index)
}

/** بطاقة آخر قيمة: بتاريخها، والسابقة بتاريخها، والفرق رقماً بسهم محايد. لا لون ولا حكم */
function LatestCardView({ card, test, patientId }: { card: LatestCard; test: LabTestDef | undefined; patientId: number }) {
  const unit = test?.unit ?? ''
  const Arrow = card.direction === 'up' ? ArrowUp : card.direction === 'down' ? ArrowDown : Equal
  return (
    <li className="rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
      <p className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{test?.name_ar ?? card.code}</span>
        <bdi dir="ltr" className="text-xs text-navy-800/55">
          {card.code}
        </bdi>
      </p>
      {card.latest ? (
        <>
          <p className="mt-1">
            <Link to={`/patients/${patientId}/labs/${card.latest.panelId}`} className="underline-offset-2 hover:underline">
              <bdi dir="ltr" className="font-display text-xl font-semibold tabular-nums">
                {numberText(card.latest.value)}
              </bdi>{' '}
              <bdi dir="ltr" className="text-xs text-navy-800/60">
                {unit}
              </bdi>
            </Link>
          </p>
          <p className="text-xs text-navy-800/60">{formatDay(card.latest.date, { weekday: false })}</p>
          <Detail label="السابقة">
            {card.previous ? (
              <>
                <bdi dir="ltr" className="tabular-nums">
                  {numberText(card.previous.value)}
                </bdi>{' '}
                · {formatDay(card.previous.date, { weekday: false })}
              </>
            ) : null}
          </Detail>
          {card.difference !== null && (
            <p className="mt-1 flex items-center gap-1 text-xs text-navy-800/70">
              <Arrow className="size-3.5" aria-hidden="true" />
              الفرق{' '}
              <bdi dir="ltr" className="tabular-nums">
                {card.difference > 0 ? '+' : ''}
                {numberText(card.difference)} {unit}
              </bdi>
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm">
          <NotRecorded />
        </p>
      )}
    </li>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="mt-1 text-xs text-navy-800/70">
      {label}: {children === null || children === undefined ? <NotRecorded>لا قيمة سابقة</NotRecorded> : children}
    </p>
  )
}
