import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDay } from '../../appointments/dates'
import { quietAction } from '../../patients/workspace/styles'
import type { LabListRow } from '../api'
import { chartSeries, numberText, type LabTestDef } from '../labValues'
import { LabChart } from './LabChart'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

/** المخططات: تحليل رقمي واحد في كل مرة بوحدته، ومدى زمني، وجدول بديل بالقيم نفسها */
export function LabChartView({
  panels,
  tests,
  patientId,
  contextLabel,
  code,
  onCode,
}: {
  panels: LabListRow[]
  tests: LabTestDef[]
  patientId: number
  contextLabel: (code: string) => string
  code: string
  onCode: (code: string) => void
}) {
  const numeric = tests.filter((test) => test.result_type === 'numeric')
  const test = numeric.find((item) => item.code === code) ?? numeric[0]
  const [range, setRange] = useState({ from: '', to: '' })
  const points = test ? chartSeries(panels, test.code, range) : []

  if (!test) return <p className="text-sm text-navy-800/65">لا تحاليل رقمية في القوائم.</p>
  return (
    <section aria-labelledby="lab-chart" className="space-y-3">
      <h3 id="lab-chart" className="font-display text-base font-semibold">
        مخطط النتائج عبر الزمن
      </h3>
      <fieldset className="grid gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto] lg:items-end">
        <legend className="sr-only">اختيار التحليل والمدى الزمني</legend>
        <label className="text-xs font-medium text-navy-800/70">
          التحليل
          <select className={`${field} mt-1`} value={test.code} onChange={(event) => onCode(event.target.value)}>
            {numeric.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name_ar} ({item.code})
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-navy-800/70">
          من تاريخ
          <input type="date" className={`${field} mt-1`} value={range.from} max={range.to || undefined} onChange={(event) => setRange((all) => ({ ...all, from: event.target.value }))} />
        </label>
        <label className="text-xs font-medium text-navy-800/70">
          حتى تاريخ
          <input type="date" className={`${field} mt-1`} value={range.to} min={range.from || undefined} onChange={(event) => setRange((all) => ({ ...all, to: event.target.value }))} />
        </label>
        <button type="button" className={quietAction} disabled={!range.from && !range.to} onClick={() => setRange({ from: '', to: '' })}>
          كل المدى
        </button>
      </fieldset>
      <p className="text-xs text-navy-800/60">
        الوحدة: <bdi dir="ltr">{test.unit ?? '—'}</bdi>. القيم المسجّلة فقط، دون مدى مرجعي أو تفسير. التحليل الذي لم يُسجّل فيه {test.code} لا يظهر نقطة.
      </p>
      {points.length === 0 ? (
        <p className="rounded-xl bg-mist-50 px-4 py-6 text-center text-sm text-navy-800/65">لا قيم مسجّلة لـ {test.code} في المدى المختار.</p>
      ) : (
        <>
          {points.length === 1 && <p className="text-sm text-navy-800/65">قيمة واحدة فقط مسجّلة في المدى، فلا خط بين قيم.</p>}
          <LabChart key={test.code} points={points} test={test} patientId={patientId} contextLabel={contextLabel} />
          <details className="rounded-xl ring-1 ring-navy-800/[0.06]">
            <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-medium">القيم في جدول</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  قيم {test.code} بالترتيب الزمني
                </caption>
                <thead className="bg-mist-50/70 text-xs text-navy-800/65">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      التاريخ
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      القيمة
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      السياق
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((point) => (
                    <tr key={point.panelId} className="border-t border-navy-800/[0.06]">
                      <th scope="row" className="px-3 py-2 text-start font-medium">
                        <Link to={`/patients/${patientId}/labs/${point.panelId}`} className="text-myelin-600 underline-offset-2 hover:underline">
                          {formatDay(point.date, { weekday: false })}
                        </Link>
                        {point.sameDay ? <span className="text-xs font-normal text-navy-800/55">{` (${point.sameDay.index} من ${point.sameDay.of})`}</span> : null}
                      </th>
                      <td className="px-3 py-2 tabular-nums">
                        <bdi dir="ltr">
                          {numberText(point.value)} {test.unit ?? ''}
                        </bdi>
                      </td>
                      <td className="px-3 py-2">{contextLabel(point.context)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  )
}
