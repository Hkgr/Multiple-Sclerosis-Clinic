import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, ArrowRight, CircleCheck, Droplets, FlaskConical, List, Lock, OctagonPause, Pencil, Trash2 } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatCount, formatEdss } from '../../lib/format'
import { usePageTitle } from '../../lib/usePageTitle'
import { formatDay } from '../appointments/dates'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { backLink, parseId } from '../patients/records/display'
import { usePatient } from '../patients/records/hooks'
import { usePatientAlerts } from '../patients/workspace/hooks'
import { ALERT_STYLE } from '../patients/workspace/styles'
import { Badge, NotRecorded } from '../patients/workspace/ui'
import { fetchInfusions, infusionKeys } from '../infusions/api'
import { usePatientLabs } from '../labs/hooks'
import { fetchTreatment, treatmentKeys, type Treatment } from './api'
import { StopTreatmentDialog } from './components/StopTreatmentDialog'
import { TreatmentDeleteDialog } from './components/TreatmentDeleteDialog'
import { isRituximab } from './treatmentValues'

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-50'

/** تفاصيل علاج محفوظ، للقراءة، من GET /patients/{p}/treatments/{t}. لعلاج Rituximab: جلساته وتسجيل جلسة جديدة له */
export default function TreatmentDetailsPage() {
  usePageTitle('تفاصيل العلاج الدوائي')
  const params = useParams()
  const patientId = parseId(params.patientId)
  const treatmentId = parseId(params.treatmentId)
  const location = useLocation()
  const state = (location.state ?? {}) as { saved?: unknown; replayed?: unknown; edited?: unknown; switched?: unknown }
  const { can } = usePermissions()
  const lookups = useLookups()
  const queryClient = useQueryClient()
  const [stopping, setStopping] = useState<Treatment | null>(null)
  const [deleting, setDeleting] = useState<Treatment | null>(null)
  const [readDenied, setReadDenied] = useState(false)
  const patient = usePatient(patientId)
  const treatment = useQuery({
    queryKey: treatmentKeys.one(patientId ?? 0, treatmentId ?? 0),
    queryFn: () => fetchTreatment(patientId ?? 0, treatmentId ?? 0),
    enabled: patientId !== null && treatmentId !== null,
    retry: false,
  })
  const status = treatment.isError ? toApiError(treatment.error).status : null
  const notFound = patientId === null || treatmentId === null || status === 404
  const forbidden = readDenied || status === 403 || (patient.isError && toApiError(patient.error).status === 403)
  const manage = can('patients.view') && can('clinical.manage')
  const deletable = can('patients.view') && can('patients.delete')
  const shown = forbidden ? null : (treatment.data ?? null)
  const identity = patient.data ? { id: patient.data.id, full_name: patient.data.full_name, code: patient.data.code } : null

  function denyRead() {
    setStopping(null)
    setDeleting(null)
    setReadDenied(true)
    if (patientId !== null) queryClient.removeQueries({ queryKey: treatmentKeys.all(patientId) })
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <header>
        {patientId !== null && (
          <Link to={`/patients/${patientId}/treatments`} className={backLink}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى العلاجات الدوائية
          </Link>
        )}
        <h1 className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">تفاصيل العلاج الدوائي</h1>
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
            {state.switched === true
              ? 'اكتمل تبديل العلاج: أُوقف العلاج السابق وأُضيف هذا العلاج.'
              : state.edited === true
                ? 'حُفظت تعديلات العلاج.'
                : state.replayed === true
                  ? 'تبيّن أن العلاج حُفظ في المحاولة السابقة، فلم يُحفظ مرة ثانية.'
                  : 'حُفظ العلاج.'}
          </p>
        </div>
      )}

      {forbidden ? (
        <Card role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <Lock className="size-6 text-navy-800/60" aria-hidden="true" />
          <p className="font-semibold">لا تملك صلاحية الاطلاع على هذا العلاج.</p>
          <p className="text-sm text-navy-800/65">رفض الخادم عرضه، فلم تُعرض بياناته.</p>
        </Card>
      ) : notFound ? (
        <Card className="px-6 py-12 text-center">
          <p className="font-semibold">لم يُعثر على هذا العلاج.</p>
          <p className="mt-1 text-sm text-navy-800/65">ربما حُذف، أو أن الرابط غير صحيح.</p>
        </Card>
      ) : treatment.isError ? (
        <Card>
          <InlineError message={`تعذّر تحميل العلاج. ${treatment.error.message}`} onRetry={() => void treatment.refetch()} />
        </Card>
      ) : treatment.isPending || !shown ? (
        <div role="status" aria-label="جارٍ تحميل العلاج" className="space-y-3">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {manage && (
              <Link to={`/patients/${patientId}/treatments/${shown.id}/edit`} className={action}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل العلاج
              </Link>
            )}
            {manage && shown.is_current && (
              <>
                <button type="button" className={action} onClick={() => setStopping(shown)} disabled={!lookups.data || !identity}>
                  <OctagonPause className="size-4" aria-hidden="true" />
                  إيقاف العلاج
                </button>
                <Link to={`/patients/${patientId}/treatments/${shown.id}/switch`} className={action}>
                  <ArrowLeftRight className="size-4" aria-hidden="true" />
                  تبديل العلاج
                </Link>
              </>
            )}
            {deletable && (
              <button type="button" className={`${action} text-crimson-600 hover:border-crimson-500/40 hover:bg-crimson-500/[0.06]`} onClick={() => setDeleting(shown)} disabled={!identity}>
                <Trash2 className="size-4" aria-hidden="true" />
                حذف العلاج
              </button>
            )}
          </div>
          {patientId !== null && <InfusionAlerts patientId={patientId} />}
          {patientId !== null && isRituximab(shown) && <TreatmentInfusions patientId={patientId} treatment={shown} canRecord={can('patients.view') && can('care.manage')} />}
          {patientId !== null && <TreatmentLabs patientId={patientId} treatment={shown} canRecord={can('patients.view') && can('care.manage')} />}
          <TreatmentDetails treatment={shown} />
        </>
      )}

      {identity && lookups.data && !forbidden && (
        <StopTreatmentDialog
          key={`stop:${stopping?.id ?? 'none'}`}
          treatment={stopping}
          patient={identity}
          lookups={lookups.data}
          onClose={() => setStopping(null)}
          onStopped={() => setStopping(null)}
          onReadDenied={denyRead}
        />
      )}
      {identity && !forbidden && (
        <TreatmentDeleteDialog key={`delete:${patientId}:${treatmentId}`} treatment={deleting} patient={identity} onClose={() => setDeleting(null)} onReadDenied={denyRead} />
      )}
    </div>
  )
}

/** تحاليل ما قبل هذا العلاج (2.1): المرتبطة به صراحة، وإضافة تحليل قبل العلاج مرتبط به. لا يُربط تحليل بعلاج تلقائياً */
function TreatmentLabs({ patientId, treatment, canRecord }: { patientId: number; treatment: Treatment; canRecord: boolean }) {
  const list = usePatientLabs(patientId)
  // رفض قراءة التحاليل (ولو في تحديث خلفي): لا عدد ولا روابط ولا تواريخ من نسخة قديمة، ولا إضافة. بقية العلاج تبقى
  const denied = list.isError && toApiError(list.error).status === 403
  const rows = denied ? [] : (list.data ?? []).filter((row) => row.treatment_id === treatment.id)
  return (
    <Card className="space-y-3 p-5" aria-labelledby="treatment-labs">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 id="treatment-labs" className="font-display text-base font-semibold">
            تحاليل ما قبل العلاج
          </h2>
          <p className="mt-1 text-sm text-navy-800/75">
            {denied ? 'لا تملك صلاحية الاطلاع على تحاليل هذا المريض.' : list.isPending ? 'جارٍ التحميل…' : list.isError && !list.data ? 'تعذّر تحميل التحاليل.' : rows.length === 0 ? 'لا تحاليل مرتبطة بهذا العلاج.' : `${formatCount(rows.length)} تحليل مرتبط بهذا العلاج.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRecord && !denied && (
            <Link to={`/patients/${patientId}/labs/new?treatment=${treatment.id}`} state={{ from: 'treatment' }} className={action}>
              <FlaskConical className="size-4" aria-hidden="true" />
              إضافة تحاليل قبل العلاج
            </Link>
          )}
          {!denied && (
            <Link to={`/patients/${patientId}/labs`} className={action}>
              <List className="size-4" aria-hidden="true" />
              كل التحاليل
            </Link>
          )}
        </div>
      </div>
      {rows.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {rows.map((row) => (
            <li key={row.id}>
              <Link to={`/patients/${patientId}/labs/${row.id}`} className="font-medium text-myelin-600 underline-offset-2 hover:underline">
                تحليل {formatDay(row.panel_date, { weekday: false })} · {formatCount(row.results.length)} نتيجة
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** جلسات هذا العلاج (Rituximab فقط): عددها وآخرها كما سُجّلت، وتسجيل جلسة له. من قائمة الجلسات المشتركة، لا طلب لكل جلسة */
function TreatmentInfusions({ patientId, treatment, canRecord }: { patientId: number; treatment: Treatment; canRecord: boolean }) {
  const list = useQuery({ queryKey: infusionKeys.list(patientId), queryFn: () => fetchInfusions(patientId) })
  const rows = (list.data ?? []).filter((row) => row.treatment_id === treatment.id)
  const last = rows[0]
  return (
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 p-5" aria-labelledby="treatment-infusions">
      <div className="min-w-0 flex-1">
        <h2 id="treatment-infusions" className="font-display text-base font-semibold">
          جلسات التسريب لهذا العلاج
        </h2>
        <p className="mt-1 text-sm text-navy-800/75">
          {list.isPending
            ? 'جارٍ التحميل…'
            : list.isError
              ? 'تعذّر تحميل الجلسات.'
              : `${formatCount(rows.length)} جلسة مسجّلة${last ? ` · آخرها ${formatDay(last.infusion_date, { weekday: false })}${last.cycle_number != null ? ` · الدورة ${formatCount(last.cycle_number)}` : ''}${last.dose_mg != null ? ` · ${last.dose_mg} mg` : ''}` : ''}`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canRecord && (
          <Link to={`/patients/${patientId}/infusions/new?treatment=${treatment.id}`} state={{ from: 'treatment' }} className={action}>
            <Droplets className="size-4" aria-hidden="true" />
            تسجيل تسريبة
          </Link>
        )}
        <Link to={`/patients/${patientId}/infusions`} className={action}>
          <List className="size-4" aria-hidden="true" />
          عرض جلسات التسريب
        </Link>
      </div>
    </Card>
  )
}

/** تنبيهات الخادم التي تخص التسريب (مثل موعد تسريب قادم بعد إيقاف Rituximab)، كما هي، دون قواعد في الواجهة */
function InfusionAlerts({ patientId }: { patientId: number }) {
  const alerts = usePatientAlerts(patientId)
  const rows = (alerts.data ?? []).filter((alert) => alert.rule.startsWith('infusion_'))
  if (rows.length === 0) return null
  return (
    <ul aria-label="تنبيهات التسريب" className="space-y-2">
      {rows.map((alert) => {
        const style = ALERT_STYLE[alert.level]
        const Icon = style.icon
        return (
          <li key={alert.id} className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ring-1 ${style.tone} ${style.ring}`}>
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{alert.message}</span>
          </li>
        )
      })}
    </ul>
  )
}

function TreatmentDetails({ treatment }: { treatment: Treatment }) {
  const label = useLookupLabel()
  const code = (category: string, value: string | null | undefined) => (value ? (label(category, value) ?? value) : null)
  const number = (value: number | null | undefined) => (value === null || value === undefined ? null : <bdi dir="ltr">{value}</bdi>)
  const profile = treatment.rituximab
  return (
    <div className="space-y-3">
      <Block title="معلومات العلاج">
        <div className="mb-3 flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
          <bdi dir="auto" className="font-display text-xl font-semibold">
            {treatment.medication_name}
          </bdi>
          {treatment.is_current ? <Badge tone="bg-myelin-500/10 text-myelin-600">علاج حالي</Badge> : <Badge>علاج سابق</Badge>}
          {isRituximab(treatment) && <Badge tone="bg-navy-600/10 text-navy-700">Rituximab</Badge>}
        </div>
        <Item label="الخط العلاجي">{number(treatment.line_number)}</Item>
        <Item label="الجرعة والنظام العلاجي">{treatment.dose_regimen ? <bdi dir="auto">{treatment.dose_regimen}</bdi> : null}</Item>
        <Item label="تاريخ البدء">{treatment.start_date ? formatDay(treatment.start_date) : null}</Item>
        <Item label="مصدر الدواء">{code('drug_source', treatment.drug_source)}</Item>
        <Item label="سبب بدء العلاج">{code('start_reason', treatment.start_reason)}</Item>
        <Item label="جلسات التسريب المسجّلة">{isRituximab(treatment) ? <bdi className="tabular-nums">{formatCount(treatment.infusions_count)}</bdi> : 'لا تنطبق'}</Item>
      </Block>
      <Block title="الحالة قبل بدء العلاج">
        <Item label="الانتكاسات خلال السنة السابقة">{number(treatment.relapses_1y_before)}</Item>
        <Item label="الانتكاسات خلال السنتين السابقتين">{number(treatment.relapses_2y_before)}</Item>
        <Item label="EDSS عند البدء">{treatment.edss_at_start != null ? <bdi dir="ltr">{formatEdss(treatment.edss_at_start)}</bdi> : null}</Item>
        <Item label="آفات Gd+ قبل البدء">{code('no_yes_unavailable', treatment.gd_lesions_before)}</Item>
      </Block>
      <Block title="متابعة العلاج">
        <Item label="الالتزام بالعلاج">{code('adherence', treatment.adherence)}</Item>
        <Item label="الفعالية (كما سجّلها الطبيب)">{code('effectiveness', treatment.effectiveness)}</Item>
        <Item label="الأثر الجانبي الرئيسي">{code('main_side_effect', treatment.main_side_effect)}</Item>
      </Block>
      <Block title="الإيقاف والتبديل">
        <Item label="تاريخ الإيقاف">{treatment.is_current ? 'علاج حالي' : treatment.stop_date ? formatDay(treatment.stop_date) : null}</Item>
        <Item label="سبب الإيقاف">{treatment.is_current ? 'علاج حالي' : code('stop_reason', treatment.stop_reason)}</Item>
        <Item label="نوع التبديل">{code('switch_type', treatment.switch_type)}</Item>
      </Block>
      {profile && (
        <Block title="ملف ريتوكسيماب — Rituximab">
          <Item label="المرض المستهدف">{code('rituximab_target', profile.target_disease)}</Item>
          <Item label="تاريخ البدء">{treatment.start_date ? formatDay(treatment.start_date) : null}</Item>
          <Item label="العلاج السابق">{profile.previous_treatment_id ? (profile.previous_treatment_name ?? `علاج رقم ${profile.previous_treatment_id}`) : null}</Item>
          <Item label="الوزن عند البدء">{profile.weight_at_start_kg != null ? <bdi dir="ltr">{profile.weight_at_start_kg} كغ</bdi> : null}</Item>
          <Item label="سبب بدء Rituximab">{code('rituximab_reason', profile.start_reason)}</Item>
          <Item label="النظام الابتدائي">
            {profile.initial_regimen === 'other' ? `${code('rituximab_regimen', 'other')}: ${profile.initial_regimen_other ?? ''}` : code('rituximab_regimen', profile.initial_regimen)}
          </Item>
          <Item label="الوقاية من إعادة تنشيط HBV">{code('yes_no_na', profile.hbv_prophylaxis)}</Item>
        </Block>
      )}
      <Block title="الملاحظات الطبية">
        <div className="sm:col-span-2 lg:col-span-3">
          {treatment.notes ? <p className="leading-relaxed whitespace-pre-line">{treatment.notes}</p> : <NotRecorded>لا ملاحظات</NotRecorded>}
        </div>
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
