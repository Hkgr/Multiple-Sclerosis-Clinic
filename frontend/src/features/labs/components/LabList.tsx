import type { ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatDay } from '../../appointments/dates'
import { smallAction } from '../../patients/workspace/styles'
import { Badge, NotRecorded } from '../../patients/workspace/ui'
import type { LabListRow } from '../api'
import { displayValue, LIST_CODES, resultOf, sameDayIndex, type LabTestDef } from '../labValues'

type Props = {
  rows: LabListRow[]
  /** كل تحاليل المريض: لترقيم التحاليل المتعددة في اليوم نفسه ولو صُفّي بعضها */
  all: LabListRow[]
  tests: LabTestDef[]
  patientId: number
  manage: boolean
  deletable: boolean
  contextLabel: (code: string) => string
  alertsFor: (panelId: number) => number
  selected: number[]
  onSelect: (id: number) => void
  onDelete: (row: LabListRow) => void
  /** التحليل الذي تُقرأ نسخته الحالية قبل فتح نافذة الحذف */
  opening: number | null
}

/** سجل التحاليل، الأحدث أولاً: جدول على الشاشات الواسعة وبطاقات على الهاتف. كل تحليل سطر مستقل ولو تشارك اليوم مع غيره */
export function LabList({ rows, all, tests, patientId, manage, deletable, contextLabel, alertsFor, selected, onSelect, onDelete, opening }: Props) {
  const sameDay = sameDayIndex(all)
  const unit = (code: string) => tests.find((test) => test.code === code)?.unit ?? ''
  const name = (row: LabListRow) => `تحليل ${formatDay(row.panel_date, { weekday: false })}${sameDay.get(row.id) ? ` (${sameDay.get(row.id)?.index} من ${sameDay.get(row.id)?.of})` : ''}`
  const href = (row: LabListRow) => `/patients/${patientId}/labs/${row.id}`
  const link = (row: LabListRow): ReactNode => {
    if (row.treatment)
      return (
        <Link to={`/patients/${patientId}/treatments/${row.treatment.id}`} className="text-myelin-600 underline-offset-2 hover:underline">
          <bdi dir="auto">{row.treatment.medication_name ?? 'علاج'}</bdi>
          {row.treatment.deleted ? ' · محذوف' : ''}
        </Link>
      )
    if (row.infusion)
      return (
        <Link to={`/patients/${patientId}/infusions/${row.infusion.id}`} className="text-myelin-600 underline-offset-2 hover:underline">
          جلسة {row.infusion.infusion_date ? formatDay(row.infusion.infusion_date, { weekday: false }) : ''}
          {row.infusion.deleted ? ' · محذوفة' : ''}
        </Link>
      )
    return null
  }
  const value = (row: LabListRow, code: string) => {
    const shown = displayValue(resultOf(row, code))
    return shown === null ? <NotRecorded>—</NotRecorded> : <bdi dir="ltr">{shown}</bdi>
  }
  const alerts = (row: LabListRow) => {
    const count = alertsFor(row.id)
    return count > 0 ? <Badge>{count} تنبيه</Badge> : <NotRecorded>—</NotRecorded>
  }
  const isSelected = (row: LabListRow) => selected.includes(row.id)
  const actions = (row: LabListRow) => (
    <div className="flex flex-wrap justify-end gap-1.5">
      <Link to={href(row)} className={smallAction} aria-label={`تفاصيل ${name(row)}`}>
        التفاصيل
      </Link>
      {manage && (
        <Link to={`${href(row)}/edit`} className={smallAction} aria-label={`تعديل ${name(row)}`}>
          تعديل
        </Link>
      )}
      {deletable && (
        <button type="button" className={`${smallAction} text-crimson-600`} aria-label={`حذف ${name(row)}`} disabled={opening !== null} onClick={() => onDelete(row)}>
          {opening === row.id && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}
          حذف
        </button>
      )}
      <label className={`${smallAction} cursor-pointer`}>
        <input
          type="checkbox"
          className="size-4 accent-myelin-500"
          checked={isSelected(row)}
          disabled={!isSelected(row) && selected.length >= 2}
          onChange={() => onSelect(row.id)}
          aria-label={`تحديد ${name(row)} للمقارنة`}
        />
        <span aria-hidden="true">مقارنة</span>
      </label>
    </div>
  )

  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl ring-1 ring-navy-800/[0.06] xl:block">
        <table className="w-full text-sm">
          <caption className="sr-only">سجل التحاليل، الأحدث أولاً</caption>
          <thead className="bg-mist-50/70 text-xs text-navy-800/65">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start font-medium">
                التاريخ
              </th>
              <th scope="col" className="px-3 py-2.5 text-start font-medium">
                السياق
              </th>
              <th scope="col" className="px-3 py-2.5 text-start font-medium">
                الارتباط
              </th>
              {LIST_CODES.map((code) => (
                <th key={code} scope="col" className="px-3 py-2.5 text-start font-medium">
                  <bdi dir="ltr">{code}</bdi>
                </th>
              ))}
              <th scope="col" className="px-3 py-2.5 text-start font-medium">
                النتائج
              </th>
              <th scope="col" className="px-3 py-2.5 text-start font-medium">
                التنبيهات
              </th>
              <th scope="col" className="px-3 py-2.5">
                <span className="sr-only">الإجراءات</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={`border-t border-navy-800/[0.06] ${isSelected(row) ? 'bg-myelin-500/[0.05]' : ''}`}>
                <th scope="row" className="px-3 py-3 text-start font-medium whitespace-nowrap">
                  {formatDay(row.panel_date, { weekday: false })}
                  {sameDay.get(row.id) && <span className="block text-xs font-normal text-navy-800/55">{`${sameDay.get(row.id)?.index} من ${sameDay.get(row.id)?.of} في اليوم`}</span>}
                </th>
                <td className="px-3 py-3">{contextLabel(row.context)}</td>
                <td className="px-3 py-3">{link(row) ?? <NotRecorded>—</NotRecorded>}</td>
                {LIST_CODES.map((code) => (
                  <td key={code} className="px-3 py-3 whitespace-nowrap tabular-nums" title={unit(code)}>
                    {value(row, code)}
                  </td>
                ))}
                <td className="px-3 py-3 tabular-nums">{row.results.length}</td>
                <td className="px-3 py-3">{alerts(row)}</td>
                <td className="px-3 py-3">{actions(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 xl:hidden" aria-label="سجل التحاليل">
        {rows.map((row) => (
          <li key={row.id} className={`rounded-xl p-4 ring-1 ${isSelected(row) ? 'ring-myelin-500/50' : 'ring-navy-800/[0.08]'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{name(row)}</p>
                <p className="text-sm text-navy-800/65">
                  {contextLabel(row.context)} · {row.results.length} نتيجة
                </p>
                {link(row) && <p className="text-sm">{link(row)}</p>}
              </div>
              {alertsFor(row.id) > 0 && alerts(row)}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-x-4 gap-y-2 text-sm sm:grid-cols-5">
              {LIST_CODES.map((code) => (
                <div key={code}>
                  <dt className="text-xs text-navy-800/60">
                    <bdi dir="ltr">{code}</bdi>
                  </dt>
                  <dd className="tabular-nums">{value(row, code)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3">{actions(row)}</div>
          </li>
        ))}
      </ul>
    </>
  )
}
