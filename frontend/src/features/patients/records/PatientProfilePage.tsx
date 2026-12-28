import { useState, type ReactNode } from 'react'
import { ArrowRight, Eye, EyeOff, SearchX, UserRound } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { ageFrom, formatCount, formatPartialDate, MONTH_NAMES } from '../../../lib/format'
import { usePageTitle } from '../../../lib/usePageTitle'
import { useLookupLabel, useLookups } from '../../lookups/hooks'
import { DIS_REGIONS_TOTAL, FIELD_LABELS, FINDING_CATEGORIES } from '../registration/patientValues'
import type { DiagnosisRecord, PatientRecord } from './api'
import { diagnosisText, FOLLOW_UP_TONE, hospitalName } from './display'
import { usePatient } from './hooks'

const backLink =
  'inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-myelin-600 hover:underline focus-visible:outline-2 focus-visible:outline-myelin-500'

/** معرّف داخلي موجب فقط: المسار لا يحمل الرقم الوطني ولا أي بيانات أخرى */
function parseId(value: string | undefined) {
  return value && /^[1-9]\d{0,17}$/.test(value) ? Number(value) : null
}

export default function PatientProfilePage() {
  // العنوان عام: اسم المريض لا يدخل سجل المتصفح ولا عناوين التبويبات
  usePageTitle('ملف المريض')
  const id = parseId(useParams().patientId)
  const patient = usePatient(id)

  if (id === null) return <NotFound />

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/patients" className={backLink}>
        <ArrowRight className="size-4" aria-hidden="true" />
        العودة إلى المرضى
      </Link>

      {patient.isPending ? (
        <div role="status" aria-label="جارٍ تحميل ملف المريض" className="mt-3 space-y-4">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-64 w-full rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
        </div>
      ) : patient.isError ? (
        toApiError(patient.error).status === 404 ? (
          <NotFound />
        ) : (
          <Card className="mt-3">
            <InlineError message={`تعذّر تحميل ملف المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
          </Card>
        )
      ) : (
        <Profile patient={patient.data} />
      )}
    </div>
  )
}

function NotFound() {
  return (
    <Card className="mt-3 flex flex-col items-center gap-3 px-6 py-14 text-center">
      <SearchX className="size-7 text-navy-800/35" aria-hidden="true" />
      <h1 className="font-display text-lg font-semibold">لم يُعثر على هذا المريض</h1>
      <p className="max-w-sm text-sm leading-relaxed text-navy-800/65">ربما حُذف سجله، أو أن الرابط غير صحيح. ابحث عنه في قائمة المرضى.</p>
    </Card>
  )
}

/* ───────────── الملف ───────────── */

function Profile({ patient }: { patient: PatientRecord }) {
  const label = useLookupLabel()
  const lookups = useLookups()
  const current = patient.diagnoses.find((diagnosis) => diagnosis.is_current) ?? patient.diagnoses[0] ?? null
  const earlier = patient.diagnoses.filter((diagnosis) => diagnosis !== current)
  const age = ageFrom(patient.birth_year, patient.birth_month)
  const followUp = patient.follow_up_status ? label('follow_up_status', patient.follow_up_status) : null
  const diagnosis = diagnosisText(label, current)

  return (
    <>
      <Card className="mt-3 p-5 sm:p-6" aria-labelledby="patient-name">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-myelin-500/10 text-myelin-600">
            <UserRound className="size-6" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 id="patient-name" className="font-display text-2xl font-semibold">
              {patient.full_name}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-navy-800/70">
              <bdi className="font-semibold tabular-nums">{patient.code}</bdi>
              <span>{[label('sex', patient.sex), age === null ? null : `${formatCount(age)} سنة`].filter(Boolean).join(' · ')}</span>
              {diagnosis && <bdi>{diagnosis}</bdi>}
              {patient.follow_up_status && followUp && (
                <span className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${FOLLOW_UP_TONE[patient.follow_up_status] ?? FOLLOW_UP_TONE.transferred}`}>
                  {followUp}
                </span>
              )}
            </p>
          </div>
        </div>
      </Card>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Panel title="البيانات الأساسية">
            <Facts>
              <Fact label="الرقم الوطني">
                <NationalId value={patient.national_id} />
              </Fact>
              <Fact label="المستشفى">{hospitalName(lookups.data, patient.hospital_id)}</Fact>
              <Fact label="تاريخ التسجيل">{formatPartialDate(patient.registration_date, patient.registration_date_precision)}</Fact>
              <Fact label="رقم الهاتف" ltr>
                {patient.phone}
              </Fact>
              <Fact label="هاتف قريب للتواصل" ltr>
                {patient.relative_phone}
              </Fact>
              <Fact label="المحافظة">{label('governorate', patient.governorate)}</Fact>
              <Fact label="مدينة أو ريف">{label('area_type', patient.area_type)}</Fact>
              <Fact label="الميلاد">{birth(patient)}</Fact>
            </Facts>
          </Panel>

          <Panel title="الوضع الاجتماعي والمهني">
            <Facts>
              <Fact label="الحالة الاجتماعية">{label('marital_status', patient.marital_status)}</Fact>
              <Fact label="المستوى التعليمي">{label('education_level', patient.education_level)}</Fact>
              <Fact label="المهنة">{patient.occupation}</Fact>
              <Fact label="الوضع الوظيفي">{label('employment_status', patient.employment_status)}</Fact>
            </Facts>
          </Panel>

          <Panel title="القياسات والعوامل المرتبطة">
            <Facts>
              <Fact label="التدخين">{label('smoking_status', patient.smoking_status)}</Fact>
              <Fact label="علب-سنة">{number(patient.pack_years)}</Fact>
              <Fact label="الطول">{number(patient.height_cm, 'سم')}</Fact>
              <Fact label="الوزن عند التسجيل">{number(patient.weight_kg, 'كغ')}</Fact>
              <Fact label={FIELD_LABELS.family_history_ms}>{label('yes_no_unknown', patient.family_history_ms)}</Fact>
              <Fact label={FIELD_LABELS.ebv_history}>{label('yes_no_unknown', patient.ebv_history)}</Fact>
              {patient.sex === 'female' && <Fact label="الحالة الإنجابية">{label('reproductive_status', patient.reproductive_status)}</Fact>}
            </Facts>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="التشخيص الحالي">
            {current ? <Diagnosis diagnosis={current} /> : <p className="text-sm text-navy-800/65">لم يُسجَّل تشخيص.</p>}
            {earlier.length > 0 && (
              <div className="mt-4 border-t border-navy-800/[0.06] pt-4">
                <h3 className="text-sm font-semibold">تشخيصات سابقة</h3>
                <ul className="mt-2 space-y-1.5 text-sm text-navy-800/80">
                  {earlier.map((item) => (
                    <li key={item.id}>
                      <bdi>{diagnosisText(label, item)}</bdi>
                      {item.diagnosis_date && (
                        <span className="text-navy-800/55"> · {formatPartialDate(item.diagnosis_date, item.diagnosis_date_precision)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>

          <Panel title="السوابق والحساسية والأدوية">
            <Facts>
              <Fact label="الأمراض المرافقة" wide>
                {patient.no_comorbidities ? (
                  'لا توجد (سُئل المريض)'
                ) : patient.comorbidities.length > 0 ? (
                  <List items={patient.comorbidities.map((row) => ({ key: row.comorbidity, text: label('comorbidity', row.comorbidity), note: row.details }))} />
                ) : null}
              </Fact>
              <Fact label="الحساسية الدوائية" wide>
                {patient.no_known_allergies ? (
                  'لا توجد حساسية دوائية معروفة'
                ) : patient.allergies.length > 0 ? (
                  <List items={patient.allergies.map((row) => ({ key: String(row.id), text: row.allergen, note: row.reaction, ltr: true }))} />
                ) : null}
              </Fact>
              <Fact label="الأدوية الدائمة" wide>
                {patient.medications.length > 0 ? (
                  <List
                    items={patient.medications.map((row) => ({
                      key: String(row.id),
                      text: row.drug_name,
                      note: [row.dose, row.is_current ? null : 'سابق'].filter(Boolean).join(' · ') || null,
                      ltr: true,
                    }))}
                  />
                ) : null}
              </Fact>
            </Facts>
          </Panel>

          <Panel title="المتابعة والموافقة">
            <Facts>
              <Fact label="حالة المتابعة">{followUp}</Fact>
              <Fact label="تاريخ حالة المتابعة">{formatPartialDate(patient.follow_up_status_date)}</Fact>
              <Fact label="موافقة البحث العلمي">
                {patient.research_consent === true ? 'نعم' : patient.research_consent === false ? 'لا' : 'لم تُسجَّل صراحة'}
              </Fact>
              {patient.research_consent === true && <Fact label="تاريخ الموافقة">{formatPartialDate(patient.consent_date)}</Fact>}
              <Fact label="ملاحظات عامة" wide>
                {patient.notes && <span className="whitespace-pre-line">{patient.notes}</span>}
              </Fact>
            </Facts>
          </Panel>
        </div>
      </div>
    </>
  )
}

function Diagnosis({ diagnosis }: { diagnosis: DiagnosisRecord }) {
  const label = useLookupLabel()
  const regions = diagnosis.findings.filter((finding) => finding.category === 'dis_region').length
  const dis = diagnosis.dis_met === true ? 'نعم' : diagnosis.dis_met === false ? 'لا' : null

  return (
    <>
      <Facts>
        <Fact label="التشخيص">
          {diagnosis.diagnosis === 'other' ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other')) : label('diagnosis', diagnosis.diagnosis)}
        </Fact>
        {diagnosis.diagnosis === 'ms' && <Fact label="نمط التصلب المتعدد">{label('phenotype', diagnosis.phenotype)}</Fact>}
        <Fact label="تاريخ التشخيص">{formatPartialDate(diagnosis.diagnosis_date, diagnosis.diagnosis_date_precision)}</Fact>
        <Fact label="نشاط المرض">{label('disease_activity', diagnosis.disease_activity)}</Fact>
        <Fact label={FIELD_LABELS.mcdonald_2024_met}>{label('yes_no_na', diagnosis.mcdonald_2024_met)}</Fact>
        <Fact label="المسار التشخيصي">{label('diagnostic_pathway', diagnosis.diagnostic_pathway)}</Fact>
        <Fact label={FIELD_LABELS.dis_met}>
          {dis && regions > 0 ? `${dis} · ${formatCount(regions)} من ${formatCount(DIS_REGIONS_TOTAL)} مناطق` : dis}
        </Fact>
        <Fact label={FIELD_LABELS.dit_met}>{label('dit_met', diagnosis.dit_met)}</Fact>
        <Fact label={FIELD_LABELS.alternatives_excluded}>{label('alternatives_excluded', diagnosis.alternatives_excluded)}</Fact>
      </Facts>

      {FINDING_CATEGORIES.map((category) => {
        const rows = diagnosis.findings.filter((finding) => finding.category === category)
        if (rows.length === 0) return null
        return (
          <div key={category} className="mt-4">
            <h3 className="text-xs font-medium text-navy-800/60">{FIELD_LABELS[`findings.${category}`]}</h3>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {rows.map((row) => (
                <li key={row.code} className="rounded-lg bg-mist-100 px-2 py-1 text-xs text-navy-800/85">
                  {label(category, row.code)}
                  {row.details && (
                    <>
                      {': '}
                      <bdi>{row.details}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )
      })}

      {diagnosis.notes && (
        <div className="mt-4">
          <h3 className="text-xs font-medium text-navy-800/60">{FIELD_LABELS.diagnosis_notes}</h3>
          <p className="mt-1 text-sm whitespace-pre-line text-navy-800/85">{diagnosis.notes}</p>
        </div>
      )}
    </>
  )
}

/* ───────────── عناصر العرض ───────────── */

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = `panel-${title.replace(/\s+/g, '-')}`
  return (
    <Card className="p-5" aria-labelledby={id}>
      <h2 id={id} className="mb-4 font-display text-base font-semibold">
        {title}
      </h2>
      {children}
    </Card>
  )
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">{children}</dl>
}

/** حقل للقراءة: القيمة الفارغة تظهر «—» وتُقرأ «غير مسجّل» */
function Fact({ label, children, ltr = false, wide = false }: { label: string; children: ReactNode; ltr?: boolean; wide?: boolean }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-sm text-navy-800">
        {empty ? (
          <span className="text-navy-800/40">
            —<span className="sr-only">غير مسجّل</span>
          </span>
        ) : ltr ? (
          <bdi dir="ltr" className="tabular-nums">
            {children}
          </bdi>
        ) : (
          children
        )}
      </dd>
    </div>
  )
}

function List({ items }: { items: { key: string; text: string | null; note?: string | null; ltr?: boolean }[] }) {
  return (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item.key}>
          {item.ltr ? <bdi>{item.text}</bdi> : item.text}
          {item.note && (
            <span className="text-navy-800/60">
              {' · '}
              <bdi>{item.note}</bdi>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** الرقم الوطني مخفي افتراضياً (عدا آخر 3 للرقم الطويل)، ويظهر كاملاً عند الطلب فقط */
function NationalId({ value }: { value: string }) {
  const [shown, setShown] = useState(false)
  const masked = value.length >= 7 ? `${'•'.repeat(value.length - 3)}${value.slice(-3)}` : '•'.repeat(value.length)
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {shown ? (
        <bdi dir="ltr" className="font-medium tabular-nums">
          {value}
        </bdi>
      ) : (
        <>
          <bdi dir="ltr" aria-hidden="true" className="font-medium tabular-nums">
            {masked}
          </bdi>
          <span className="sr-only">مخفي</span>
        </>
      )}
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => setShown((current) => !current)}
        className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
      >
        {shown ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
        {shown ? 'إخفاء' : 'إظهار'}
      </button>
    </span>
  )
}

function birth(patient: PatientRecord) {
  if (!patient.birth_year) return null
  return patient.birth_month ? `${MONTH_NAMES[patient.birth_month - 1] ?? patient.birth_month} ${patient.birth_year}` : String(patient.birth_year)
}

function number(value: number | null | undefined, unit?: string) {
  if (value === null || value === undefined) return null
  const text = new Intl.NumberFormat('ar-SY-u-nu-latn', { maximumFractionDigits: 1 }).format(value)
  return unit ? `${text} ${unit}` : text
}
