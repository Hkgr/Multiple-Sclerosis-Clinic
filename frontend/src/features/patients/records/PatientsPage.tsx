import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Columns3, Download, FolderOpen, LoaderCircle, Pencil, Plus, Printer, Search, Trash2, Users, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { ageFrom, countLabel, formatCount, formatPartialDate, type CountForms } from '../../../lib/format'
import { usePageTitle } from '../../../lib/usePageTitle'
import { usePermissions } from '../../auth/hooks'
import { lookupOptions, useLookupLabel, useLookups } from '../../lookups/hooks'
import { ALL_COLUMNS, COLUMNS, downloadPatientsCsv, EMPTY_FILTERS, PER_PAGE, type ColumnKey, type ListPatient, type PatientFilters } from './api'
import { diagnosisText, FOLLOW_UP_TONE, hospitalName } from './display'
import { useColumnState, usePatientListState, usePatients } from './hooks'

const SEARCH_DELAY_MS = 350

const primary =
  'inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'
const secondary =
  'inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-navy-800/15 bg-white px-3.5 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:pointer-events-none disabled:opacity-40'
const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 transition-colors hover:border-navy-800/30 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-myelin-500/40'

const hasFilters = (filters: PatientFilters) =>
  filters.search.trim() !== '' || filters.hospital_id !== '' || filters.diagnosis !== '' || filters.follow_up_status !== '' || filters.deleted

export default function PatientsPage() {
  usePageTitle('المرضى')
  const { can } = usePermissions()
  const [filters, update] = usePatientListState()
  const patients = usePatients(filters)
  const resultsHeading = useRef<HTMLHeadingElement>(null)
  const canRegister = can('patients.manage') && can('clinical.manage')
  const { columns, toggle, reset } = useColumnState()
  const actions: RowActions = { edit: can('patients.manage'), print: can('data.export') }

  const page = patients.data
  const lastPage = page?.meta.last_page ?? 1

  // صفحة لم تعد موجودة (حُذف مرضى أو تغيّر العدد): الرجوع إلى آخر صفحة فيها نتائج
  useEffect(() => {
    if (page && !patients.isPlaceholderData && page.data.length === 0 && filters.page > 1) update({ page: Math.max(1, page.meta.last_page) })
  }, [page, patients.isPlaceholderData, filters.page, update])

  function goTo(next: number) {
    update({ page: next })
    resultsHeading.current?.focus()
  }

  return (
    <div className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
            <Users className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-semibold">المرضى</h1>
            <p className="mt-0.5 text-sm text-navy-800/65">ابحث في سجل المرضى وافتح ملف أي مريض.</p>
          </div>
        </div>
        {canRegister && (
          <Link to="/patients/new" className={primary}>
            <Plus className="size-4" aria-hidden="true" />
            إضافة مريض
          </Link>
        )}
      </header>

      <Filters filters={filters} update={update} canSeeDeleted={can('patients.delete')} />

      <Card className="mt-4" aria-labelledby="results-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
          <h2 id="results-heading" ref={resultsHeading} tabIndex={-1} className="font-display text-base font-semibold focus:outline-none">
            {filters.deleted ? 'المرضى المحذوفون' : 'سجل المرضى'}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <p className="me-1 flex items-center gap-2 text-sm text-navy-800/65" aria-live="polite">
              {patients.isFetching && page && (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  <span className="sr-only">جارٍ التحديث</span>
                </>
              )}
              {page && <ResultCount total={page.meta.total} filtered={hasFilters(filters)} />}
            </p>
            <ColumnsMenu columns={columns} onToggle={toggle} onReset={reset} />
            {can('data.export') && <ExportButton filters={filters} columns={columns} total={page?.meta.total ?? 0} />}
          </div>
        </div>

        {patients.isPending ? (
          <div role="status" aria-label="جارٍ تحميل المرضى" className="space-y-3 px-5 pb-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : patients.isError ? (
          <InlineError message={`تعذّر تحميل المرضى. ${patients.error.message}`} onRetry={() => void patients.refetch()} />
        ) : patients.data.data.length === 0 ? (
          <EmptyState filtered={hasFilters(filters)} deleted={filters.deleted} canRegister={canRegister} onClear={() => update(EMPTY_FILTERS)} />
        ) : (
          <div aria-busy={patients.isPlaceholderData} className={patients.isPlaceholderData ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <PatientTable patients={patients.data.data} columns={columns} actions={actions} />
            <PatientCards patients={patients.data.data} columns={columns} actions={actions} />
            <Pagination page={patients.data.meta.current_page} lastPage={lastPage} total={patients.data.meta.total} onChange={goTo} />
          </div>
        )}
      </Card>
    </div>
  )
}

const PATIENTS: CountForms = { one: 'مريض واحد', two: 'مريضان', few: 'مرضى', many: 'مريضاً', hundred: 'مريض' }
const RESULTS: CountForms = { one: 'نتيجة واحدة', two: 'نتيجتان', few: 'نتائج', many: 'نتيجة', hundred: 'نتيجة' }

function ResultCount({ total, filtered }: { total: number; filtered: boolean }) {
  if (total === 0) return null
  return <span>{countLabel(total, filtered ? RESULTS : PATIENTS)}</span>
}

/* ───────────── الأعمدة والتصدير ───────────── */

/** قائمة الأعمدة الظاهرة. تُغلق بـ Escape (والتركيز يعود للزر) أو بالنقر خارجها */
function ColumnsMenu({ columns, onToggle, onReset }: { columns: ColumnKey[]; onToggle: (key: ColumnKey) => void; onReset: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const hidden = ALL_COLUMNS.length - columns.length

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button ref={button} type="button" aria-expanded={open} aria-controls={`${id}-menu`} onClick={() => setOpen((current) => !current)} className={secondary}>
        <Columns3 className="size-4" aria-hidden="true" />
        الأعمدة
        {hidden > 0 && (
          <span className="rounded-md bg-myelin-500/10 px-1.5 text-xs font-semibold text-myelin-600 tabular-nums">
            <span className="sr-only">مخفي: </span>
            {formatCount(hidden)}
          </span>
        )}
      </button>
      {open && (
        <div id={`${id}-menu`} className="absolute start-0 top-full z-20 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-xl bg-white p-3 shadow-lg ring-1 ring-navy-800/10">
          <fieldset>
            <legend className="mb-2 text-xs font-medium text-navy-800/60">الأعمدة الظاهرة في الجدول والتصدير</legend>
            <label className="flex min-h-9 items-center gap-2.5 rounded-lg px-1.5 text-sm text-navy-800/55">
              <input type="checkbox" checked disabled className="size-4 accent-navy-800" />
              المريض (ثابت)
            </label>
            {COLUMNS.map((column) => (
              <label key={column.key} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 text-sm hover:bg-mist-50">
                <input type="checkbox" checked={columns.includes(column.key)} onChange={() => onToggle(column.key)} className="size-4 accent-navy-800" />
                {column.label}
              </label>
            ))}
          </fieldset>
          {hidden > 0 && (
            <button type="button" onClick={onReset} className="mt-2 min-h-9 w-full rounded-lg text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500">
              إظهار كل الأعمدة
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** كل المرضى المطابقين للبحث والفلاتر (لا الصفحة الظاهرة فقط)، بالأعمدة الظاهرة، والرقم الوطني مخفي */
function ExportButton({ filters, columns, total }: { filters: PatientFilters; columns: ColumnKey[]; total: number }) {
  const exporting = useMutation({ mutationFn: () => downloadPatientsCsv(filters, columns), retry: false })

  function run() {
    exporting.mutate(undefined, {
      onSuccess: () => toast.success(`نُزّل ملف CSV: ${countLabel(total, PATIENTS)}.`),
      onError: (error) => {
        const apiError = toApiError(error)
        toast.error(
          apiError.kind === 'forbidden'
            ? 'حسابك لا يملك صلاحية تصدير البيانات.'
            : apiError.kind === 'throttled'
              ? 'صدّرت عدة مرات خلال دقيقة. انتظر قليلاً ثم أعد المحاولة.'
              : `تعذّر التصدير. ${apiError.message}`,
        )
      },
    })
  }

  return (
    <>
      <button type="button" onClick={run} disabled={total === 0 || exporting.isPending} aria-describedby="export-hint" className={secondary}>
        {exporting.isPending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
        {exporting.isPending ? 'جارٍ التصدير…' : 'تصدير CSV'}
      </button>
      <span id="export-hint" hidden>
        كل النتائج المطابقة للبحث والفلاتر بالأعمدة الظاهرة، والرقم الوطني مخفي عدا آخر 3 أرقام.
      </span>
    </>
  )
}

/* ───────────── البحث والفلاتر ───────────── */

function Filters({ filters, update, canSeeDeleted }: { filters: PatientFilters; update: (change: Partial<PatientFilters>) => void; canSeeDeleted: boolean }) {
  const lookups = useLookups()
  const [draft, setDraft] = useState(filters.search)
  const [applied, setApplied] = useState(filters.search)
  const id = useId()
  const hospitals = lookups.data?.hospitals ?? []

  // بحث تغيّر من خارج الحقل (مسح الفلاتر من حالة «لا نتائج»): الحقل يتبعه
  if (applied !== filters.search) {
    setApplied(filters.search)
    setDraft(filters.search)
  }

  // البحث بعد توقف الكتابة قليلاً، لا مع كل حرف
  useEffect(() => {
    if (draft === filters.search) return
    const timer = setTimeout(() => update({ search: draft }), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft, filters.search, update])

  function clearAll() {
    // يشمل نصاً كُتب ولم يُطبَّق بعد
    setDraft('')
    update(EMPTY_FILTERS)
  }

  return (
    <Card className="mt-6 p-4 sm:p-5">
      <form
        role="search"
        aria-label="البحث في المرضى"
        onSubmit={(event) => {
          event.preventDefault()
          update({ search: draft })
        }}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]"
      >
        <div className="sm:col-span-2 lg:col-span-1">
          <label htmlFor={`${id}-search`} className="mb-1.5 block text-sm font-medium text-navy-800/85">
            بحث
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-navy-800/45" aria-hidden="true" />
            <input
              id={`${id}-search`}
              type="search"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-search-hint`}
              className={`${field} ps-9`}
            />
          </div>
          <p id={`${id}-search-hint`} className="mt-1 text-xs text-navy-800/55">
            الاسم، أو رمز المريض (<bdi dir="ltr">MS-0142</bdi>)، أو بداية الرقم الوطني أو الهاتف.
          </p>
        </div>

        {hospitals.length > 1 && (
          <FilterSelect label="المستشفى" value={filters.hospital_id} onChange={(hospital_id) => update({ hospital_id })}>
            {hospitals.map((hospital) => (
              <option key={hospital.id} value={String(hospital.id)}>
                {hospital.name_ar}
              </option>
            ))}
          </FilterSelect>
        )}
        <FilterSelect label="التشخيص" value={filters.diagnosis} onChange={(diagnosis) => update({ diagnosis })}>
          {lookupOptions(lookups.data, 'diagnosis').map((option) => (
            <option key={option.code} value={option.code}>
              {option.label_ar}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect label="حالة المتابعة" value={filters.follow_up_status} onChange={(follow_up_status) => update({ follow_up_status })}>
          {lookupOptions(lookups.data, 'follow_up_status').map((option) => (
            <option key={option.code} value={option.code}>
              {option.label_ar}
            </option>
          ))}
        </FilterSelect>

        {(canSeeDeleted || hasFilters(filters)) && (
          <div className="col-span-full flex flex-wrap items-center justify-between gap-3 border-t border-navy-800/[0.06] pt-3">
            {canSeeDeleted ? (
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm text-navy-800/85">
                <input
                  type="checkbox"
                  checked={filters.deleted}
                  onChange={(event) => update({ deleted: event.target.checked })}
                  className="size-4 accent-navy-800"
                />
                <Trash2 className="size-4 text-navy-800/55" aria-hidden="true" />
                عرض المحذوفين فقط
              </label>
            ) : (
              <span />
            )}
            {hasFilters(filters) && (
              <button type="button" onClick={clearAll} className={secondary}>
                <X className="size-4" aria-hidden="true" />
                مسح البحث والفلاتر
              </button>
            )}
          </div>
        )}
      </form>
    </Card>
  )
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800/85">
        {label}
      </label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={field}>
        <option value="">الكل</option>
        {children}
      </select>
    </div>
  )
}

/* ───────────── النتائج ───────────── */

function useRowText() {
  const label = useLookupLabel()
  const lookups = useLookups()
  return (patient: ListPatient) => {
    const age = ageFrom(patient.birth_year)
    return {
      sex: label('sex', patient.sex),
      age: age === null ? null : `${formatCount(age)} سنة`,
      diagnosis: diagnosisText(label, patient.diagnosis),
      hospital: hospitalName(lookups.data, patient.hospital_id),
      registered: formatPartialDate(patient.registration_date, patient.registration_date_precision),
      followUp: patient.follow_up_status ? label('follow_up_status', patient.follow_up_status) : null,
    }
  }
}

const Missing = () => (
  <span className="text-navy-800/40">
    —<span className="sr-only">غير مسجّل</span>
  </span>
)

/** اسم المريض: رابط لملفه برقمه الداخلي (لا الرقم الوطني). المحذوف لا ملف يُفتح له */
function PatientName({ patient }: { patient: ListPatient }) {
  return (
    <>
      {patient.is_deleted ? (
        <span className="font-semibold">{patient.full_name}</span>
      ) : (
        <Link
          to={`/patients/${patient.id}`}
          className="rounded font-semibold text-navy-800 underline-offset-4 hover:text-myelin-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
        >
          {patient.full_name}
        </Link>
      )}
      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-navy-800/55 tabular-nums">
        <bdi>{patient.code}</bdi>
        {patient.national_id_tail && (
          <span>
            <span className="sr-only">الرقم الوطني ينتهي بـ </span>
            <bdi dir="ltr" aria-hidden="true">
              •••{patient.national_id_tail}
            </bdi>
            <span className="sr-only">{patient.national_id_tail}</span>
          </span>
        )}
        {patient.is_deleted && <span className="rounded-md bg-crimson-500/10 px-1.5 py-0.5 font-semibold text-crimson-600">محذوف</span>}
      </span>
    </>
  )
}

function FollowUp({ code, text }: { code: string | null | undefined; text: string | null }) {
  if (!code || !text) return <Missing />
  return <span className={`inline-flex rounded-lg px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${FOLLOW_UP_TONE[code] ?? FOLLOW_UP_TONE.transferred}`}>{text}</span>
}

type RowActions = { edit: boolean; print: boolean }

const actionLink =
  'grid size-9 place-items-center rounded-lg text-navy-800/60 transition-colors hover:bg-myelin-500/10 hover:text-myelin-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-myelin-500'

/** أزرار سريعة لكل مريض، حسب الصلاحيات القادمة من الخادم. المحذوف لا ملف له فلا أزرار */
function QuickActions({ patient, actions }: { patient: ListPatient; actions: RowActions }) {
  if (patient.is_deleted) return null
  const items = [
    { show: true, to: `/patients/${patient.id}`, label: 'فتح الملف', Icon: FolderOpen },
    { show: actions.edit, to: `/patients/${patient.id}/edit`, label: 'تعديل البيانات', Icon: Pencil },
    { show: actions.print, to: `/patients/${patient.id}/print`, label: 'تصدير البطاقة', Icon: Printer },
  ].filter((item) => item.show)

  return (
    <div className="flex items-center gap-0.5" role="group" aria-label={`إجراءات ${patient.code}`}>
      {items.map(({ to, label, Icon }) => (
        <Link key={to} to={to} className={actionLink} aria-label={`${label}: ${patient.code}`} title={label}>
          <Icon className="size-4" aria-hidden="true" />
        </Link>
      ))}
    </div>
  )
}

const th = 'px-3 py-2.5 text-start font-medium'

function PatientTable({ patients, columns, actions }: { patients: ListPatient[]; columns: ColumnKey[]; actions: RowActions }) {
  const rowText = useRowText()
  const shows = (key: ColumnKey) => columns.includes(key)
  return (
    <table className="hidden w-full text-sm md:table">
      <caption className="sr-only">المرضى</caption>
      <thead className="bg-mist-50/70 text-xs text-navy-800/60">
        <tr>
          <th scope="col" className="py-2.5 ps-5 pe-3 text-start font-medium">المريض</th>
          {shows('sex_age') && <th scope="col" className={th}>الجنس والعمر</th>}
          {shows('diagnosis') && <th scope="col" className={th}>التشخيص</th>}
          {shows('hospital') && <th scope="col" className={`hidden lg:table-cell ${th}`}>المستشفى</th>}
          {shows('registered') && <th scope="col" className={th}>تاريخ التسجيل</th>}
          {shows('follow_up') && <th scope="col" className={th}>المتابعة</th>}
          <th scope="col" className="py-2.5 ps-3 pe-5 text-start font-medium">
            <span className="sr-only">إجراءات</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {patients.map((patient) => {
          const row = rowText(patient)
          return (
            <tr key={patient.id} className="border-t border-navy-800/[0.06] align-middle hover:bg-mist-50/60">
              <th scope="row" className="py-3 ps-5 pe-3 text-start font-normal">
                <PatientName patient={patient} />
              </th>
              {shows('sex_age') && (
                <td className="px-3 py-3 text-navy-800/80">
                  {row.sex ?? <Missing />}
                  {row.age && <span className="text-navy-800/55"> · {row.age}</span>}
                </td>
              )}
              {shows('diagnosis') && <td className="px-3 py-3 text-navy-800/80">{row.diagnosis ? <bdi>{row.diagnosis}</bdi> : <Missing />}</td>}
              {shows('hospital') && <td className="hidden px-3 py-3 text-navy-800/80 lg:table-cell">{row.hospital ?? <Missing />}</td>}
              {shows('registered') && <td className="px-3 py-3 whitespace-nowrap text-navy-800/80 tabular-nums">{row.registered ?? <Missing />}</td>}
              {shows('follow_up') && (
                <td className="px-3 py-3">
                  <FollowUp code={patient.follow_up_status} text={row.followUp} />
                </td>
              )}
              <td className="py-2 ps-3 pe-4">
                <QuickActions patient={patient} actions={actions} />
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** الشاشات الصغيرة: بطاقة لكل مريض بدل جدول يحتاج تمريراً أفقياً */
function PatientCards({ patients, columns, actions }: { patients: ListPatient[]; columns: ColumnKey[]; actions: RowActions }) {
  const rowText = useRowText()
  const shows = (key: ColumnKey) => columns.includes(key)
  return (
    <ul className="divide-y divide-navy-800/[0.06] border-t border-navy-800/[0.06] md:hidden" aria-label="المرضى">
      {patients.map((patient) => {
        const row = rowText(patient)
        return (
          <li key={patient.id} className="px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <PatientName patient={patient} />
              </div>
              {shows('follow_up') && <FollowUp code={patient.follow_up_status} text={row.followUp} />}
            </div>
            {(shows('diagnosis') || shows('sex_age')) && (
              <p className="mt-1.5 text-sm text-navy-800/75">
                {[shows('diagnosis') ? row.diagnosis : null, ...(shows('sex_age') ? [row.sex, row.age] : [])].filter(Boolean).join(' · ') || <Missing />}
              </p>
            )}
            {shows('hospital') && row.hospital && <p className="mt-0.5 text-xs text-navy-800/55">{row.hospital}</p>}
            {shows('registered') && row.registered && <p className="mt-0.5 text-xs text-navy-800/55">سُجّل في {row.registered}</p>}
            <div className="mt-1.5 -ms-2">
              <QuickActions patient={patient} actions={actions} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Pagination({ page, lastPage, total, onChange }: { page: number; lastPage: number; total: number; onChange: (page: number) => void }) {
  const from = (page - 1) * PER_PAGE + 1
  const to = Math.min(page * PER_PAGE, total)
  return (
    <nav aria-label="صفحات النتائج" className="flex flex-wrap items-center justify-between gap-3 border-t border-navy-800/[0.06] px-5 py-3">
      <p className="text-sm text-navy-800/65 tabular-nums">
        {formatCount(from)}–{formatCount(to)} من {formatCount(total)}
        {lastPage > 1 && <span className="text-navy-800/50"> · صفحة {formatCount(page)} من {formatCount(lastPage)}</span>}
      </p>
      {lastPage > 1 && (
        <div className="flex gap-2">
          <button type="button" className={secondary} disabled={page <= 1} onClick={() => onChange(page - 1)}>
            <ChevronRight className="size-4" aria-hidden="true" />
            السابق
          </button>
          <button type="button" className={secondary} disabled={page >= lastPage} onClick={() => onChange(page + 1)}>
            التالي
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </nav>
  )
}

function EmptyState({ filtered, deleted, canRegister, onClear }: { filtered: boolean; deleted: boolean; canRegister: boolean; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-5 pt-6 pb-10 text-center">
      <Users className="size-7 text-navy-800/30" aria-hidden="true" />
      {filtered ? (
        <>
          <p className="text-sm text-navy-800/70">{deleted ? 'لا مرضى محذوفون مطابقون.' : 'لا نتائج مطابقة للبحث والفلاتر.'}</p>
          <button type="button" onClick={onClear} className={secondary}>
            <X className="size-4" aria-hidden="true" />
            مسح البحث والفلاتر
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-navy-800/70">لا يوجد مرضى مسجّلون بعد.</p>
          {canRegister && (
            <Link to="/patients/new" className={primary}>
              <Plus className="size-4" aria-hidden="true" />
              إضافة مريض
            </Link>
          )}
        </>
      )}
    </div>
  )
}
