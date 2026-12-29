import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronLeft, ChevronRight, CircleCheck, FlaskConical, Lock, Pencil, Trash2 } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatCount, formatEdss } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel } from '../lookups/hooks'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { Badge, NotRecorded } from '../patients/workspace/ui'
import { fetchInfusion, fetchInfusions, infusionKeys, type Infusion } from './api'
import { InfusionDeleteDialog } from './components/InfusionDeleteDialog'
import { labText } from './infusionValues'

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-50'

/** تفاصيل جلسة تسريب محفوظة، للقراءة، من GET /patients/{p}/infusions/{i}. القيم كما سُجّلت، دون تفسير */
export default function InfusionDetailsPage() {
  usePageTitle('تفاصيل جلسة التسريب')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const infusionId = parseId(params.infusionId)
  const location = useLocation()
  const state = (location.state ?? {}) as { saved?: unknown; replayed?: unknown; edited?: unknown }
  const { can } = usePermissions()
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<Infusion | null>(null)
  const [readDenied, setReadDenied] = useState(false)
  const patient = usePatient(patientId)
  const id = patientId ?? 0
  const infusion = useQuery({ queryKey: infusionKeys.one(id, infusionId ?? 0), queryFn: () => fetchInfusion(id, infusionId ?? 0), enabled: patientId !== null && infusionId !== null, retry: false })
  const list = useQuery({ queryKey: infusionKeys.list(id), queryFn: () => fetchInfusions(id), enabled: patientId !== null })
  const status = infusion.isError ? toApiError(infusion.error).status : null
  const notFound = patientId === null || infusionId === null || status === 404
  const forbidden = readDenied || status === 403 || (patient.isError && toApiError(patient.error).status === 403)
  const manage = can('patients.view') && can('care.manage')
  const deletable = can('patients.view') && can('patients.delete')
  const shown = forbidden ? null : (infusion.data ?? null)
  const identity = patient.data ? { id: patient.data.id, full_name: patient.data.full_name, code: patient.data.code } : null
  // القائمة بترتيب الخادم (الأحدث أولاً): «السابقة» أقدم و«التالية» أحدث
  const rows = list.data ?? []
  const index = rows.findIndex((row) => row.id === infusionId)
  const older = index >= 0 ? rows[index + 1] : undefined
  const newer = index > 0 ? rows[index - 1] : undefined

  function denyRead() {
    setDeleting(null)
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: infusionKeys.all(patientId) })
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        {patientId !== null && (
          <Link to={`/patients/${patientId}/infusions`} className={backLink}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى جلسات التسريب
          </Link>
        )}
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">تفاصيل جلسة التسريب</h1>
        {patient.data && !forbidden && (
          <p className="mt-1 text-sm text-navy-800/70">
            {patient.data.full_name} · <bdi className="font-semibold tabular-nums">{patient.data.code}</bdi>
          </p>
        )}
      </header>

      {state.saved === true && shown && (
        <div role="status" className="flex items-start gap-3 rounded-2xl bg-myelin-500/[0.07] p-4 text-sm text-navy-800 ring-1 ring-myelin-500/25">
          <CircleCheck className="mt-0.5 size-5 shrink-0 text-myelin-600" aria-hidden="true" />
          <p className="font-semibold">
            {state.edited === true
              ? 'حُفظت تعديلات الجلسة.'
              : state.replayed === true
                ? 'تبيّن أن الجلسة حُفظت في المحاولة السابقة، فلم تُحفظ مرة ثانية.'
                : shown.appointment
                  ? 'حُفظت جلسة التسريب، واكتمل موعدها.'
                  : 'حُفظت جلسة التسريب.'}
          </p>
        </div>
      )}

      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <p className="font-semibold">لا تملك صلاحية الاطلاع على هذه الجلسة.</p>
          <p className="text-sm text-navy-800/65">رفض الخادم عرضها، فلم تُعرض بياناتها.</p>
        </Card>
      ) : notFound ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">لم يُعثر على هذه الجلسة.</p>
          <p className="mt-1 text-sm text-navy-800/65">ربما حُذفت، أو أن الرابط غير صحيح.</p>
        </Card>
      ) : infusion.isError ? (
        <Card>
          <InlineError message={`تعذّر تحميل الجلسة. ${infusion.error.message}`} onRetry={() => void infusion.refetch()} />
        </Card>
      ) : infusion.isPending || !shown ? (
        <div role="status" aria-label="جارٍ تحميل الجلسة" className="space-y-3">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {manage && (
              <Link to={`/patients/${patientId}/infusions/${shown.id}/edit`} className={action}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل الجلسة
              </Link>
            )}
            {deletable && (
              <button type="button" className={`${action} text-crimson-600 hover:border-crimson-500/40 hover:bg-crimson-500/[0.06]`} onClick={() => setDeleting(shown)} disabled={!identity}>
                <Trash2 className="size-4" aria-hidden="true" />
                حذف الجلسة
              </button>
            )}
            <nav aria-label="التنقل بين الجلسات" className="ms-auto flex gap-2">
              {older ? (
                <Link to={`/patients/${patientId}/infusions/${older.id}`} className={action}>
                  <ChevronRight className="size-4" aria-hidden="true" />
                  السابقة
                </Link>
              ) : null}
              {newer ? (
                <Link to={`/patients/${patientId}/infusions/${newer.id}`} className={action}>
                  التالية
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Link>
              ) : null}
            </nav>
          </div>
          <InfusionLabs infusion={shown} patientId={patientId ?? 0} manage={manage} />
          <InfusionDetails infusion={shown} patientId={patientId ?? 0} />
        </>
      )}

      {identity && !forbidden && <InfusionDeleteDialog key={`delete:${patientId}:${infusionId}`} infusion={deleting} patient={identity} onClose={() => setDeleting(null)} onReadDenied={denyRead} />}
    </div>
  )
}

/**
 * تحاليل الجلسة في سجل التحاليل: تحليل واحد مرتبط يُفتح أو يُعدَّل مباشرة، وأكثر من واحد يُعرض كله للمراجعة دون اختيار أحدها.
 * الإضافة تفتح نموذج التحاليل مرتبطاً بالجلسة، ولا تغيّر الجلسة ولا تاريخها ولا تدمج تحليلين.
 */
function InfusionLabs({ infusion, patientId, manage }: { infusion: Infusion; patientId: number; manage: boolean }) {
  const linked = infusion.linked_labs
  const only = linked.length === 1 ? linked[0] : null
  return (
    <Card className="space-y-3 p-5" aria-labelledby="infusion-labs">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 id="infusion-labs" className="font-display text-base font-semibold">
            تحاليل الجلسة في سجل التحاليل
          </h2>
          <p className="mt-1 text-sm text-navy-800/75">
            {linked.length === 0
              ? 'لا تحاليل مرتبطة بهذه الجلسة.'
              : only
                ? `تحليل واحد مرتبط بالجلسة (${formatDay(only.panel_date, { weekday: false })}).`
                : `${formatCount(linked.length)} تحاليل مرتبطة بالجلسة: راجعها كلها، فلا يُختار أحدها تلقائياً.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {only && (
            <Link to={`/patients/${patientId}/labs/${only.id}`} className={action}>
              فتح التحليل
            </Link>
          )}
          {only && manage && (
            <Link to={`/patients/${patientId}/labs/${only.id}/edit`} className={action}>
              <Pencil className="size-4" aria-hidden="true" />
              تعديل التحليل
            </Link>
          )}
          {manage && (
            <Link to={`/patients/${patientId}/labs/new?infusion=${infusion.id}`} state={{ from: 'infusion' }} className={action}>
              <FlaskConical className="size-4" aria-hidden="true" />
              إضافة تحليل لهذه الجلسة
            </Link>
          )}
        </div>
      </div>
      {linked.length > 1 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {linked.map((row) => (
            <li key={row.id}>
              <Link to={`/patients/${patientId}/labs/${row.id}`} className="font-medium text-myelin-600 underline-offset-2 hover:underline">
                تحليل {formatDay(row.panel_date, { weekday: false })}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const yesNo = (value: boolean | null | undefined) => (value === true ? 'نعم' : value === false ? 'لا' : null)

function InfusionDetails({ infusion, patientId }: { infusion: Infusion; patientId: number }) {
  const label = useLookupLabel()
  const code = (category: string, value: string | null | undefined) => (value ? (label(category, value) ?? value) : null)
  const treatment = infusion.treatment
  return (
    <div className="space-y-3">
      <Block title="بيانات الجلسة">
        <div className="mb-1 flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
          <span className="font-display text-xl font-semibold">{formatDay(infusion.infusion_date)}</span>
          {infusion.appointment ? <Badge tone="bg-myelin-500/10 text-myelin-600">أكملت موعد تسريب</Badge> : <Badge>جلسة مستقلة</Badge>}
        </div>
        <Item label="العلاج">
          {treatment ? (
            <Link to={`/patients/${patientId}/treatments/${treatment.id}`} className="font-medium text-myelin-600 underline-offset-2 hover:underline">
              <bdi dir="auto">{treatment.medication_name ?? 'Rituximab'}</bdi>
              {treatment.start_date ? ` · بدأ ${formatDay(treatment.start_date, { weekday: false })}` : ''}
              {treatment.is_current ? ' · حالي' : ` · موقوف${treatment.stop_date ? ` ${formatDay(treatment.stop_date, { weekday: false })}` : ''}`}
            </Link>
          ) : null}
        </Item>
        <Item label="رقم الدورة">{infusion.cycle_number != null ? <bdi className="tabular-nums">{formatCount(infusion.cycle_number)}</bdi> : null}</Item>
        <Item label="الجرعة">{infusion.dose_mg != null ? <bdi dir="ltr">{infusion.dose_mg} mg</bdi> : null}</Item>
        <Item label="التوقيت">{code('infusion_timing', infusion.timing)}</Item>
        {infusion.timing === 'late' && <Item label="أيام التأخير">{infusion.delay_days != null ? <bdi className="tabular-nums">{infusion.delay_days}</bdi> : null}</Item>}
        {infusion.appointment && <Item label="الموعد المكتمل">{formatDay(infusion.appointment.appointment_date)}</Item>}
      </Block>
      <Block title="الحالة قبل التسريب">
        <Item label="الاستجابة السريرية">{code('clinical_response', infusion.clinical_response)}</Item>
        <Item label="نشاط المرض منذ آخر جرعة">{yesNo(infusion.disease_activity_since_last)}</Item>
        <Item label="انتكاسة منذ آخر جرعة">{yesNo(infusion.relapse_since_last)}</Item>
        <Item label="نشاط جديد في MRI">{code('no_yes_unavailable', infusion.new_mri_activity)}</Item>
        <Item label="فحص العدوى">{code('infection_screen', infusion.infection_screen)}</Item>
        <Item label="عدوى حديثة">{yesNo(infusion.recent_infection)}</Item>
      </Block>
      <Block title="التقييم العصبي وتحاليل اليوم">
        {infusion.day_labs_ambiguous && (
          <div role="alert" className="col-span-full rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/30">
            للجلسة أكثر من تحليل مسجّل في يوم التسريب، فلا يُعرف أيها تحاليل الجلسة. لا تُعرض القيم هنا ولا تُعدَّل من نموذج الجلسة: راجعها وعدّلها من سجل التحاليل.
          </div>
        )}
        <Item label="EDSS">{infusion.assessment?.edss != null ? <bdi dir="ltr">{formatEdss(infusion.assessment.edss)}</bdi> : null}</Item>
        {(['WBC', 'ALC', 'ANC'] as const).map((lab) => {
          const value = infusion.lab_results.find((row) => row.code === lab)?.value
          return (
            <Item key={lab} label={lab}>
              {value != null ? <bdi dir="ltr" className="tabular-nums">{`${labText(value)} ×10³/µL`}</bdi> : null}
            </Item>
          )
        })}
      </Block>
      <Block title="الأدوية المسبقة">
        <div className="sm:col-span-2 lg:col-span-3">
          {infusion.premedications.length === 0 ? (
            <NotRecorded>لا أدوية مسبقة مسجّلة</NotRecorded>
          ) : (
            <ul className="space-y-1">
              {infusion.premedications.map((row) => (
                <li key={row.premedication}>
                  {code('premedication', row.premedication)}
                  {row.details ? <span className="text-navy-800/70"> — {row.details}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Block>
      <Block title="أثناء التسريب">
        <Item label="اكتملت الجرعة">{yesNo(infusion.dose_completed)}</Item>
        {infusion.dose_completed === false && <Item label="سبب عدم الاكتمال">{code('incomplete_reason', infusion.incomplete_reason)}</Item>}
        <Item label="حدث تفاعل">{yesNo(infusion.had_reaction)}</Item>
        {infusion.had_reaction === true && (
          <>
            <Item label="شدة التفاعل">{code('severity', infusion.reaction_severity)}</Item>
            <Item label="نوع التفاعل">
              {infusion.reactions.length
                ? infusion.reactions.map((row) => `${code('infusion_reaction', row.reaction) ?? row.reaction}${row.details ? ` (${row.details})` : ''}`).join('، ')
                : null}
            </Item>
            <Item label="الإجراءات المتخذة">{infusion.actions.length ? infusion.actions.map((row) => code('reaction_action', row.action)).join('، ') : null}</Item>
            <Item label="أُوقف التسريب">{yesNo(infusion.was_stopped)}</Item>
            {infusion.was_stopped === true && <Item label="استُؤنف التسريب">{yesNo(infusion.was_resumed)}</Item>}
          </>
        )}
      </Block>
      <Block title="بعد التسريب وقرار الجرعة القادمة">
        <Item label="آثار بعد التسريب">{yesNo(infusion.post_infusion_effects)}</Item>
        {infusion.post_infusion_effects === true && <Item label="تفاصيل الآثار">{infusion.post_infusion_effects_details}</Item>}
        <Item label="قرار الجرعة القادمة">{code('next_dose_decision', infusion.next_dose_decision)}</Item>
        {(infusion.next_dose_decision === 'postpone' || infusion.next_dose_decision === 'stop') && <Item label="السبب">{infusion.postpone_stop_reason}</Item>}
        <Item label="موعد التسريب القادم">
          {infusion.next_appointment ? (
            <>
              {formatDay(infusion.next_appointment.appointment_date)}
              {infusion.next_appointment.appointment_time ? (
                <>
                  {' '}
                  <bdi dir="ltr">{infusion.next_appointment.appointment_time.slice(0, 5)}</bdi>
                </>
              ) : null}
              {' · '}
              {code('appointment_status', infusion.next_appointment.status)}
            </>
          ) : (
            <NotRecorded>لم يُحجز</NotRecorded>
          )}
        </Item>
      </Block>
      <Block title="الملاحظات">
        <div className="sm:col-span-2 lg:col-span-3">{infusion.notes ? <p className="leading-relaxed whitespace-pre-line">{infusion.notes}</p> : <NotRecorded>لا ملاحظات</NotRecorded>}</div>
      </Block>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 font-display text-base font-semibold">{title}</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </Card>
  )
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-navy-800">{empty ? <NotRecorded /> : children}</dd>
    </div>
  )
}
