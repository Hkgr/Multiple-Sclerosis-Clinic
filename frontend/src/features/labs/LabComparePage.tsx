import { ArrowLeftRight, ArrowRight, Lock } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { smallAction } from '../patients/workspace/styles'
import { NotRecorded } from '../patients/workspace/ui'
import type { LabListRow } from './api'
import { useContextLabel, useLabTests, usePatientLabs } from './hooks'
import { chronological, compareLabs, displayValue, newestFirst, numberText, sameDayIndex, type LabValue } from './labValues'

const select =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

/**
 * مقارنة تحليلين للمريض نفسه: الأقدم ثم الأحدث، بقيمهما كما سُجّلتا ووحداتهما.
 * الفرق الحسابي فقط حين توجد القيمتان رقميتين بالوحدة نفسها. التغيّر في النتائج الوصفية نصاً.
 * الغائب «لم يُسجّل» لا «لم يُجرَ» (هذه قيمة محفوظة فقط). لا نسب ولا تحسّن ولا تدهور ولا توصية.
 * المسار يحمل معرّفَي التحليلين فقط (?a=&b=)، والقيم من قائمة تحاليل المريض نفسه.
 */
export default function LabComparePage() {
  usePageTitle('مقارنة تحليلين')
  const patientId = parseId(useParams().patientId)
  const [search, setSearch] = useSearchParams()
  const patient = usePatient(patientId)
  const list = usePatientLabs(patientId ?? 0, patientId !== null)
  const { tests } = useLabTests()
  const contextLabel = useContextLabel()
  const listDenied = list.isError && toApiError(list.error).status === 403
  const rows = listDenied ? [] : newestFirst(list.data ?? [])
  const sameDay = sameDayIndex(rows)
  const pick = (key: 'a' | 'b', fallback: LabListRow | undefined) => {
    const raw = search.get(key)
    const id = raw === null ? null : parseId(raw)
    return rows.find((row) => row.id === id) ?? (raw === null ? fallback : undefined)
  }
  const first = pick('a', rows[1])
  const second = pick('b', rows[0])
  const pair = first && second && first.id !== second.id ? chronological([first, second]) : null
  const backHref = patientId ? `/patients/${patientId}/labs` : '/patients'
  const forbidden = listDenied || (patient.isError && toApiError(patient.error).status === 403)
  const missing = (search.get('a') !== null && !first) || (search.get('b') !== null && !second)

  function choose(key: 'a' | 'b', value: string) {
    const next = new URLSearchParams()
    next.set('a', String(first?.id ?? ''))
    next.set('b', String(second?.id ?? ''))
    next.set(key, value)
    setSearch(next, { replace: true })
  }

  const option = (row: LabListRow) => `${formatDay(row.panel_date, { weekday: false })} · ${contextLabel(row.context)}${sameDay.get(row.id) ? ` · ${sameDay.get(row.id)?.index} من ${sameDay.get(row.id)?.of}` : ''}`
  const shown = (value: LabValue | undefined, unit: string | null | undefined) => {
    const text = displayValue(value)
    if (text === null) return <NotRecorded />
    return (
      <bdi dir={typeof value === 'number' ? 'ltr' : 'auto'} className="tabular-nums">
        {text}
        {typeof value === 'number' && unit ? ` ${unit}` : ''}
      </bdi>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        <Link to={backHref} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          العودة إلى التحاليل
        </Link>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">مقارنة تحليلين</h1>
        {patient.data && !forbidden && (
          <p className="mt-1 text-sm text-navy-800/70">
            {patient.data.full_name} · <bdi className="font-semibold tabular-nums">{patient.data.code}</bdi>
          </p>
        )}
      </header>
      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <p className="font-semibold">لا تملك صلاحية الاطلاع على تحاليل هذا المريض.</p>
        </Card>
      ) : list.isError ? (
        <Card>
          <InlineError message={`تعذّر تحميل التحاليل. ${list.error.message}`} onRetry={() => void list.refetch()} />
        </Card>
      ) : list.isPending ? (
        <div role="status" aria-label="جارٍ تحميل التحاليل" className="space-y-3">
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : rows.length < 2 ? (
        <Card className="px-6 py-12 text-center text-sm text-navy-800/70">المقارنة تحتاج تحليلين مسجّلين على الأقل.</Card>
      ) : (
        <>
          <Card className="grid gap-3 p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            <label className="text-xs font-medium text-navy-800/70">
              التحليل الأول
              <select className={`${select} mt-1`} value={first?.id ?? ''} onChange={(event) => choose('a', event.target.value)}>
                {!first && <option value="">اختر تحليلاً</option>}
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {option(row)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`${smallAction} justify-self-center`}
              onClick={() => first && second && setSearch(new URLSearchParams({ a: String(second.id), b: String(first.id) }), { replace: true })}
              aria-label="تبديل التحليلين"
            >
              <ArrowLeftRight className="size-4" aria-hidden="true" />
            </button>
            <label className="text-xs font-medium text-navy-800/70">
              التحليل الثاني
              <select className={`${select} mt-1`} value={second?.id ?? ''} onChange={(event) => choose('b', event.target.value)}>
                {!second && <option value="">اختر تحليلاً</option>}
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {option(row)}
                  </option>
                ))}
              </select>
            </label>
          </Card>
          {missing && (
            <p role="alert" className="rounded-xl bg-gold-400/15 px-4 py-3 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
              أحد التحليلين المطلوبين غير موجود في تحاليل هذا المريض (ربما حُذف). اختر تحليلاً من القائمة.
            </p>
          )}
          {!pair ? (
            <Card className="px-6 py-10 text-center text-sm text-navy-800/70">اختر تحليلين مختلفين للمقارنة.</Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">مقارنة نتائج تحليلين، الأقدم ثم الأحدث</caption>
                  <thead className="bg-mist-50/70 text-xs text-navy-800/65">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 text-start font-medium">
                        التحليل
                      </th>
                      <th scope="col" className="px-3 py-2.5 text-start font-medium">
                        الوحدة
                      </th>
                      {pair.map((panel) => (
                        <th key={panel.id} scope="col" className="px-3 py-2.5 text-start font-medium whitespace-nowrap">
                          <Link to={`/patients/${patientId}/labs/${panel.id}`} className="text-myelin-600 underline-offset-2 hover:underline">
                            {formatDay(panel.panel_date, { weekday: false })}
                          </Link>
                          <span className="block font-normal text-navy-800/55">{contextLabel(panel.context)}</span>
                        </th>
                      ))}
                      <th scope="col" className="px-3 py-2.5 text-start font-medium">
                        الفرق / التغيّر
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareLabs(pair[0], pair[1], tests).map((row) => (
                      <tr key={row.code} className="border-t border-navy-800/[0.06]">
                        <th scope="row" className="px-3 py-2.5 text-start font-medium">
                          {row.def?.name_ar ?? row.code}{' '}
                          <bdi dir="ltr" className="text-xs text-navy-800/55">
                            {row.code}
                          </bdi>
                        </th>
                        <td className="px-3 py-2.5">
                          <bdi dir="ltr" className="text-xs text-navy-800/65">
                            {row.def?.unit ?? '—'}
                          </bdi>
                        </td>
                        <td className="px-3 py-2.5">{shown(row.first, row.def?.unit)}</td>
                        <td className="px-3 py-2.5">{shown(row.second, row.def?.unit)}</td>
                        <td className="px-3 py-2.5">
                          {row.difference !== null ? (
                            <bdi dir="ltr" className="tabular-nums">
                              {row.difference > 0 ? '+' : ''}
                              {numberText(row.difference)}
                            </bdi>
                          ) : row.changed === true ? (
                            'تغيّرت'
                          ) : row.changed === false ? (
                            'دون تغيير'
                          ) : (
                            <NotRecorded>—</NotRecorded>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="border-t border-navy-800/[0.06] px-4 py-3 text-xs text-navy-800/60">
                الفرق = الثاني − الأول، للقيم الرقمية المسجّلة في التحليلين فقط. لا تفسير ولا مدى مرجعي.
              </p>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
