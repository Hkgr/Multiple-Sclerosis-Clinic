import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDay } from '../../appointments/dates'
import { quietAction } from '../../patients/workspace/styles'
import { NotRecorded } from '../../patients/workspace/ui'
import type { LabListRow } from '../api'
import { displayValue, sameDayIndex, timeline, type LabTestDef } from '../labValues'

const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

const GROUPS = [
  { value: '', label: 'كل المجموعات' },
  { value: 'blood', label: 'الدم والمناعة' },
  { value: 'organs', label: 'الأعضاء والفيتامينات' },
  { value: 'infection', label: 'العدوى والمناعة النوعية' },
  { value: 'other', label: 'نتائج أخرى' },
]

/**
 * الجدول الزمني (5.3): الصفوف تحاليل والأعمدة تحاليل المريض بالترتيب الزمني. القيم كما سُجّلت بوحداتها،
 * والغائب «—» لا صفر، و«لم يُجرَ» نصاً. التمرير الأفقي داخل الجدول فقط، وعمود اسم التحليل ثابت.
 */
export function LabTimeline({ panels, tests, patientId, contextLabel }: { panels: LabListRow[]; tests: LabTestDef[]; patientId: number; contextLabel: (code: string) => string }) {
  const [options, setOptions] = useState({ from: '', to: '', group: '', recordedOnly: true })
  const { columns, rows } = useMemo(() => timeline(panels, tests, options), [panels, tests, options])
  const sameDay = useMemo(() => sameDayIndex(panels), [panels])
  const set = (key: 'from' | 'to' | 'group') => (value: string) => setOptions((all) => ({ ...all, [key]: value }))

  return (
    <section aria-labelledby="lab-timeline" className="space-y-3">
      <h3 id="lab-timeline" className="font-display text-base font-semibold">
        الجدول الزمني للنتائج
      </h3>
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto_auto] lg:items-end">
        <legend className="sr-only">تصفية الجدول الزمني</legend>
        <label className="text-xs font-medium text-navy-800/70">
          من تاريخ
          <input type="date" className={`${field} mt-1`} value={options.from} max={options.to || undefined} onChange={(event) => set('from')(event.target.value)} />
        </label>
        <label className="text-xs font-medium text-navy-800/70">
          حتى تاريخ
          <input type="date" className={`${field} mt-1`} value={options.to} min={options.from || undefined} onChange={(event) => set('to')(event.target.value)} />
        </label>
        <label className="text-xs font-medium text-navy-800/70">
          المجموعة
          <select className={`${field} mt-1`} value={options.group} onChange={(event) => set('group')(event.target.value)}>
            {GROUPS.map((group) => (
              <option key={group.value} value={group.value}>
                {group.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-myelin-500"
            checked={options.recordedOnly}
            onChange={(event) => setOptions((all) => ({ ...all, recordedOnly: event.target.checked }))}
          />
          المسجّل فقط
        </label>
        <button type="button" className={quietAction} onClick={() => setOptions({ from: '', to: '', group: '', recordedOnly: true })}>
          إعادة الضبط
        </button>
      </fieldset>
      {columns.length === 0 || rows.length === 0 ? (
        <p className="rounded-xl bg-mist-50 px-4 py-6 text-center text-sm text-navy-800/65">لا نتائج مسجّلة في المدى والمجموعة المختارين.</p>
      ) : (
        <div className="max-w-full overflow-x-auto rounded-xl ring-1 ring-navy-800/[0.06]" role="region" aria-label="الجدول الزمني، يمرَّر أفقياً" tabIndex={0}>
          <table className="w-max min-w-full text-sm">
            <caption className="sr-only">نتائج التحاليل عبر الزمن: صف لكل تحليل وعمود لكل تحليل مسجّل، الأقدم أولاً</caption>
            <thead className="bg-mist-50/70 text-xs text-navy-800/65">
              <tr>
                <th scope="col" className="sticky start-0 z-10 bg-mist-50 px-3 py-2.5 text-start font-medium">
                  التحليل
                </th>
                {columns.map((panel) => {
                  const day = sameDay.get(panel.id)
                  return (
                    <th key={panel.id} scope="col" className="px-3 py-2.5 text-start font-medium whitespace-nowrap">
                      <Link to={`/patients/${patientId}/labs/${panel.id}`} className="text-myelin-600 underline-offset-2 hover:underline">
                        {formatDay(panel.panel_date, { weekday: false })}
                      </Link>
                      <span className="block font-normal text-navy-800/55">
                        {contextLabel(panel.context)}
                        {day ? ` · ${day.index} من ${day.of}` : ''}
                      </span>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ def, values }) => (
                <tr key={def.code} className="border-t border-navy-800/[0.06]">
                  <th scope="row" className="sticky start-0 z-10 bg-white px-3 py-2.5 text-start font-medium whitespace-nowrap">
                    {def.name_ar}{' '}
                    <bdi dir="ltr" className="text-xs text-navy-800/55">
                      {def.code}
                      {def.unit ? ` · ${def.unit}` : ''}
                    </bdi>
                  </th>
                  {values.map((value, index) => {
                    const shown = displayValue(value)
                    return (
                      <td key={columns[index].id} className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        {shown === null ? (
                          <NotRecorded>—</NotRecorded>
                        ) : (
                          <bdi dir={typeof value === 'number' ? 'ltr' : 'auto'}>{shown}</bdi>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
