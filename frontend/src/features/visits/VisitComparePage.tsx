import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, ArrowRight } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatEdss, formatTime } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { ASSESSMENT_LABELS, FS_SCORES, POWER_SCORES } from '../patients/registration/assessmentValues'
import { backLink, hospitalName, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { smallAction } from '../patients/workspace/styles'
import { NotRecorded } from '../patients/workspace/ui'
import { fetchVisit, fetchVisits, visitKeys, type Visit, type VisitRow } from './api'
import { difference, newestFirst, olderFirst, signed } from './visitHistory'

/** سطر مقارنة: القيمة المعروضة لكل زيارة، والرقم إن كان قياساً بوحدة واحدة يصح طرحه */
type Line = { label: string; show: (visit: Visit) => ReactNode; number?: (visit: Visit) => number | null | undefined; digits?: number; unit?: string }
type Group = { title: string; lines: Line[] }

const select =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-myelin-500/40'

/**
 * مقارنة زيارتين للمريض نفسه: الأقدم ثم الأحدث، بقيمهما كما سُجّلتا.
 * الفرق الحسابي فقط حين توجد القيمتان بالوحدة نفسها. الغائب ليس صفراً، و«غير قادر» ليس رقماً،
 * والعرض الذي لم يُسجَّل في زيارة لا يعني أنه زال. لا تحسّن ولا تدهور ولا انتكاس ولا توصية.
 * المسار يحمل معرّفَي الزيارتين فقط (?a=&b=)، وتُجلب تفاصيل الزيارتين المختارتين وحدهما.
 */
export default function VisitComparePage() {
  usePageTitle('مقارنة زيارتين')
  const patientId = parseId(useParams().patientId)
  const [search, setSearch] = useSearchParams()
  const patient = usePatient(patientId)
  const list = useQuery({ queryKey: visitKeys.list(patientId ?? 0), queryFn: () => fetchVisits(patientId ?? 0), enabled: patientId !== null })
  const rows = newestFirst(list.data ?? [])
  const pick = (key: 'a' | 'b', fallback: VisitRow | undefined) => {
    const id = parseId(search.get(key) ?? undefined)
    return rows.find((row) => row.id === id) ?? (search.get(key) === null ? fallback : undefined)
  }
  // الافتراضي: آخر زيارتين
  const first = pick('a', rows[1])
  const second = pick('b', rows[0])
  const pair = first && second && first.id !== second.id ? olderFirst(first, second) : null
  const older = useQuery({
    queryKey: visitKeys.one(patientId ?? 0, pair?.[0].id ?? 0),
    queryFn: () => fetchVisit(patientId ?? 0, pair?.[0].id ?? 0),
    enabled: patientId !== null && pair !== null,
    retry: false,
  })
  const newer = useQuery({
    queryKey: visitKeys.one(patientId ?? 0, pair?.[1].id ?? 0),
    queryFn: () => fetchVisit(patientId ?? 0, pair?.[1].id ?? 0),
    enabled: patientId !== null && pair !== null,
    retry: false,
  })
  const backHref = patientId ? `/patients/${patientId}/visits` : '/patients'
  const listForbidden = list.isError && toApiError(list.error).status === 403

  function choose(key: 'a' | 'b', value: string) {
    const next = new URLSearchParams(search)
    next.set('a', String(first?.id ?? ''))
    next.set('b', String(second?.id ?? ''))
    next.set(key, value)
    setSearch(next, { replace: true })
  }

  function swap() {
    if (!first || !second) return
    setSearch(new URLSearchParams({ a: String(second.id), b: String(first.id) }), { replace: true })
  }

  const option = (row: VisitRow) => `${formatDay(row.visit_date)} · ${row.id}`

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        <Link to={backHref} className={backLink}>
          <ArrowRight className="size-4" aria-hidden="true" />
          العودة إلى الزيارات الطبية
        </Link>
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">مقارنة زيارتين</h1>
        {patient.data && (
          <p className="mt-1 text-sm text-navy-800/70">
            {patient.data.full_name} · <bdi className="font-semibold tabular-nums">{patient.data.code}</bdi>
          </p>
        )}
        <p className="mt-1 text-xs text-navy-800/55">القيم كما سُجّلت في كل زيارة. الفرق حسابي فقط، دون تفسير سريري.</p>
      </header>

      {patientId === null ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">الرابط غير صحيح.</p>
        </Card>
      ) : listForbidden ? (
        <Card role="alert" className="px-6 py-12 text-center">
          <p className="font-semibold">لا تملك صلاحية الاطلاع على زيارات هذا المريض.</p>
        </Card>
      ) : list.isError && !list.data ? (
        <Card>
          <InlineError message={`تعذّر تحميل قائمة الزيارات. ${list.error.message}`} onRetry={() => void list.refetch()} />
        </Card>
      ) : list.isPending ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : rows.length < 2 ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">المقارنة تحتاج زيارتين على الأقل.</p>
          <Link to={backHref} className={`${smallAction} mt-3`}>
            العودة إلى الزيارات الطبية
          </Link>
        </Card>
      ) : (
        <>
          <Card className="p-4">
            <fieldset className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
              <legend className="sr-only">الزيارتان المقارنتان</legend>
              <label className="text-xs font-medium text-navy-800/70">
                الزيارة الأولى
                <select className={`${select} mt-1`} value={first ? String(first.id) : ''} onChange={(event) => choose('a', event.target.value)}>
                  {!first && <option value="">اختر زيارة</option>}
                  {rows.map((row) => (
                    <option key={row.id} value={row.id} disabled={row.id === second?.id}>
                      {option(row)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={swap} className={smallAction} disabled={!first || !second} aria-label="تبديل الزيارتين">
                <ArrowLeftRight className="size-4" aria-hidden="true" />
                تبديل
              </button>
              <label className="text-xs font-medium text-navy-800/70">
                الزيارة الثانية
                <select className={`${select} mt-1`} value={second ? String(second.id) : ''} onChange={(event) => choose('b', event.target.value)}>
                  {!second && <option value="">اختر زيارة</option>}
                  {rows.map((row) => (
                    <option key={row.id} value={row.id} disabled={row.id === first?.id}>
                      {option(row)}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
            <p className="mt-2 text-xs text-navy-800/55">تُعرض الأقدم أولاً ثم الأحدث، أياً كان ترتيب الاختيار. في اليوم نفسه تُرتّب بترتيب تسجيلها.</p>
          </Card>

          {!pair ? (
            <Card className="px-6 py-10 text-center text-sm text-navy-800/65">اختر زيارتين مختلفتين للمقارنة.</Card>
          ) : older.isError || newer.isError ? (
            <Card>
              <InlineError
                message={
                  [older.error, newer.error].some((error) => error && toApiError(error).status === 404)
                    ? 'لم يُعثر على إحدى الزيارتين (ربما حُذفت). اختر زيارة أخرى.'
                    : `تعذّر تحميل الزيارتين. ${(older.error ?? newer.error)?.message ?? ''}`
                }
                onRetry={() => {
                  if (older.isError) void older.refetch()
                  if (newer.isError) void newer.refetch()
                }}
              />
            </Card>
          ) : !older.data || !newer.data ? (
            <div role="status" aria-label="جارٍ تحميل الزيارتين">
              <Skeleton className="h-72 w-full rounded-2xl" />
            </div>
          ) : (
            <Comparison older={older.data} newer={newer.data} patientId={patientId} />
          )}
        </>
      )}
    </div>
  )
}

function Comparison({ older, newer, patientId }: { older: Visit; newer: Visit; patientId: number }) {
  const label = useLookupLabel()
  const lookups = useLookups()
  const code = (category: string, value: string | null | undefined) => (value ? (label(category, value) ?? value) : null)
  const a = (visit: Visit) => visit.assessment ?? null
  const numberLine = (name: string, title: string, get: (visit: Visit) => number | null | undefined, unit = '', digits = 0): Line => ({
    label: title,
    show: (visit) => {
      const value = get(visit)
      return typeof value === 'number' ? `${name === 'edss' ? formatEdss(value) : value}${unit}` : null
    },
    number: get,
    digits,
    unit,
  })
  const codes = (list: (visit: Visit) => string[]) => [...new Set([...list(older), ...list(newer)])]

  const groups: Group[] = [
    {
      title: 'بيانات الزيارة',
      lines: [
        { label: 'نوع الزيارة', show: (visit) => code('visit_type', visit.visit_type) },
        { label: 'المستشفى', show: (visit) => hospitalName(lookups.data, visit.hospital_id) },
        { label: 'الطبيب', show: (visit) => visit.doctor_name },
        {
          label: 'الموعد الذي أكملته',
          show: (visit) => (visit.appointment ? `${formatDay(visit.appointment.appointment_date)}${visit.appointment.appointment_time ? ` · ${formatTime(visit.appointment.appointment_time)}` : ''}` : 'زيارة مستقلة'),
        },
      ],
    },
    {
      title: 'الحالة منذ الزيارة السابقة',
      lines: codes((visit) => visit.answers.map((row) => row.question)).map((question) => ({
        label: code('visit_question', question) ?? question,
        show: (visit) => {
          const row = visit.answers.find((item) => item.question === question)
          return row ? [code('yes_no_unknown', row.answer), row.notes].filter(Boolean).join(' — ') : null
        },
      })),
    },
    {
      title: 'العلاج والحالة العامة',
      lines: [
        { label: 'الالتزام بالعلاج', show: (visit) => code('visit_adherence', visit.adherence) },
        numberLine('weight', 'الوزن', (visit) => visit.weight_kg, ' كغ', 1),
        { label: 'العمل', show: (visit) => code('employment_status', visit.employment_status) },
        { label: 'التدخين', show: (visit) => code('smoking_status', visit.smoking_status) },
      ],
    },
    {
      title: 'التقييم العصبي وEDSS',
      lines: [
        numberLine('edss', 'EDSS', (visit) => a(visit)?.edss, '', 1),
        ...FS_SCORES.map((score) => numberLine(score.name, `FS ${score.label}`, (visit) => a(visit)?.[score.name])),
        numberLine('walk', ASSESSMENT_LABELS.walking_distance_m, (visit) => a(visit)?.walking_distance_m, ' م'),
        { label: ASSESSMENT_LABELS.walking_aid, show: (visit) => code('walking_aid', a(visit)?.walking_aid) },
        {
          // «غير قادر» ليس رقماً: لا فرق يُحسب إن كانت إحدى الزيارتين «غير قادر»
          label: 'T25FW المحاولة 1',
          show: (visit) => (a(visit)?.t25fw_unable ? 'غير قادر على الإجراء' : typeof a(visit)?.t25fw_trial1_sec === 'number' ? `${a(visit)?.t25fw_trial1_sec} ث` : null),
          number: (visit) => (a(visit)?.t25fw_unable ? null : a(visit)?.t25fw_trial1_sec),
          digits: 1,
          unit: ' ث',
        },
        {
          label: 'T25FW المحاولة 2',
          show: (visit) => (a(visit)?.t25fw_unable ? 'غير قادر على الإجراء' : typeof a(visit)?.t25fw_trial2_sec === 'number' ? `${a(visit)?.t25fw_trial2_sec} ث` : null),
          number: (visit) => (a(visit)?.t25fw_unable ? null : a(visit)?.t25fw_trial2_sec),
          digits: 1,
          unit: ' ث',
        },
        numberLine('sdmt', 'SDMT', (visit) => a(visit)?.sdmt_correct),
        { label: 'PHQ-9', show: (visit) => code('phq9_severity', a(visit)?.phq9_severity) },
        ...POWER_SCORES.map((score) => numberLine(score.name, `القوة: ${score.label}`, (visit) => a(visit)?.[score.name], ' / 5')),
        { label: ASSESSMENT_LABELS.visual_acuity_right, show: (visit) => (typeof a(visit)?.visual_acuity_right === 'number' ? String(a(visit)?.visual_acuity_right) : null) },
        { label: ASSESSMENT_LABELS.visual_acuity_left, show: (visit) => (typeof a(visit)?.visual_acuity_left === 'number' ? String(a(visit)?.visual_acuity_left) : null) },
        { label: 'RAPD', show: (visit) => (a(visit)?.rapd === true ? 'نعم' : a(visit)?.rapd === false ? 'لا' : null) },
      ],
    },
    {
      title: 'الأعراض (0 إلى 3)',
      lines: codes((visit) => visit.symptoms.map((row) => row.symptom)).map((symptom) =>
        numberLine(symptom, code('symptom', symptom) ?? symptom, (visit) => visit.symptoms.find((row) => row.symptom === symptom)?.score),
      ),
    },
    {
      title: 'حالة المرض والقرار',
      lines: [
        { label: 'حالة المرض', show: (visit) => code('disease_status', visit.disease_status) },
        {
          label: 'القرار العلاجي',
          show: (visit) => (visit.treatment_decision === 'other' ? `${code('treatment_decision', 'other')}: ${visit.treatment_decision_other ?? ''}` : code('treatment_decision', visit.treatment_decision)),
        },
        { label: 'الفحوص المطلوبة', show: (visit) => visit.orders.map((row) => code('order_type', row.order_type)).join(' · ') || null },
        { label: 'الإحالات', show: (visit) => visit.referrals.map((row) => code('referral_specialty', row.specialty)).join(' · ') || null },
      ],
    },
  ]

  const heading = (visit: Visit) => (
    <>
      <Link to={`/patients/${patientId}/visits/${visit.id}`} className="font-semibold text-navy-800 underline-offset-4 hover:underline">
        {formatDay(visit.visit_date)}
      </Link>
      <span className="block text-xs font-normal text-navy-800/60">{code('visit_type', visit.visit_type)}</span>
    </>
  )

  return (
    <div className="space-y-3">
      {groups
        .filter((group) => group.lines.length > 0)
        .map((group) => (
          <Card key={group.title} className="overflow-x-auto" aria-label={group.title}>
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="px-4 pt-4 pb-2 text-start font-display text-base font-semibold">{group.title}</caption>
              <thead className="text-xs text-navy-800/65">
                <tr className="border-b border-navy-800/[0.06]">
                  <th scope="col" className="w-1/3 px-4 py-2 text-start font-medium">
                    <span className="sr-only">الحقل</span>
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    الأقدم: {heading(older)}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    الأحدث: {heading(newer)}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    الفرق
                  </th>
                </tr>
              </thead>
              <tbody>
                {group.lines.map((line) => {
                  const change = line.number ? difference(line.number(older), line.number(newer)) : null
                  return (
                    <tr key={line.label} className="border-b border-navy-800/[0.04] last:border-0">
                      <th scope="row" className="px-4 py-2 text-start font-medium text-navy-800/75">
                        {line.label}
                      </th>
                      <td className="px-4 py-2">{value(line.show(older))}</td>
                      <td className="px-4 py-2">{value(line.show(newer))}</td>
                      <td className="px-4 py-2 text-navy-800/70">
                        {change === null ? (
                          <span className="text-navy-800/40" aria-label="لا فرق محسوب">
                            —
                          </span>
                        ) : (
                          <bdi dir="ltr" className="tabular-nums">
                            {signed(change, line.digits ?? 0)}
                            {line.unit === ' / 5' ? '' : line.unit}
                          </bdi>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
        ))}
      <p className="text-xs text-navy-800/55">
        «—» في عمود الفرق: إحدى القيمتين غير مسجّلة أو ليست رقماً، فلا فرق يُحسب. عرضٌ غير مسجّل في زيارة لا يعني أنه زال. لمسار EDSS عبر كل التقييمات، راجع{' '}
        <Link to={`/patients/${patientId}/assessments`} className="underline underline-offset-4">
          التقييم العصبي وEDSS
        </Link>
        .
      </p>
    </div>
  )
}

function value(content: ReactNode) {
  return content === null || content === undefined || content === '' ? <NotRecorded /> : content
}
