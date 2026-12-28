import { formatEdss, formatPartialDate } from '../../../lib/format'
import { useLookupLabel } from '../../lookups/hooks'
import type { EdssPoint } from './api'
import { chronological } from './edss'
import { signedEdss } from './format'

/**
 * بديل المنحنى لقارئ الشاشة ولمن يريد الأرقام: القيم نفسها بترتيب زمني، مع الفرق عن القيمة السابقة.
 * مطوي افتراضياً حتى لا يكرر المنحنى بصرياً.
 */
export function EdssTable({ points }: { points: EdssPoint[] }) {
  const label = useLookupLabel()
  const rows = chronological(points)
  if (rows.length === 0) return null

  return (
    <details className="group mt-3 rounded-xl bg-mist-50 px-4 py-2 text-sm">
      <summary className="cursor-pointer py-1 font-medium text-navy-800/80 marker:text-navy-800/40">عرض قيم EDSS كجدول</summary>
      <div className="relative overflow-x-auto pb-2">
        <table className="mt-2 w-full min-w-[26rem]">
          <caption className="sr-only">قيم EDSS المسجّلة بترتيب زمني</caption>
          <thead>
            <tr className="border-b border-navy-800/10 text-xs text-navy-800/60">
              <th scope="col" className="py-1.5 pe-3 text-start font-medium">التاريخ</th>
              <th scope="col" className="py-1.5 pe-3 text-start font-medium">EDSS</th>
              <th scope="col" className="py-1.5 pe-3 text-start font-medium">الفرق عن السابقة</th>
              <th scope="col" className="py-1.5 text-start font-medium">المصدر</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ point, previous }) => (
              <tr key={point.assessment_id} className="border-b border-navy-800/[0.06] last:border-0">
                <th scope="row" className="py-1.5 pe-3 text-start font-normal whitespace-nowrap">
                  {formatPartialDate(point.date)}
                </th>
                <td className="py-1.5 pe-3">
                  <bdi dir="ltr" className="font-semibold tabular-nums">
                    {formatEdss(point.edss)}
                  </bdi>
                </td>
                <td className="py-1.5 pe-3">
                  {previous ? (
                    <bdi dir="ltr" className="tabular-nums">
                      {signedEdss(Math.round((point.edss - previous.edss) * 10) / 10)}
                    </bdi>
                  ) : (
                    <span className="text-navy-800/45">أول قيمة</span>
                  )}
                </td>
                <td className="py-1.5">{label('assessment_context', point.context) ?? point.context}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
