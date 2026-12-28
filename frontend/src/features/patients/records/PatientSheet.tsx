import type { ReactNode } from 'react'
import { Card } from '../../../components/ui/PageState'
import { formatCount, formatPartialDate, MONTH_NAMES } from '../../../lib/format'
import { useLookupLabel, useLookups } from '../../lookups/hooks'
import { DIS_REGIONS_TOTAL, FIELD_LABELS, FINDING_CATEGORIES } from '../registration/patientValues'
import type { DiagnosisRecord, HistoryRecord } from './api'
import type { SheetPatient } from './display'
import { currentDiagnosis, diagnosisText, hospitalName } from './display'

/**
 * لوحات ملف المريض للقراءة: في صفحة الملف وفي بطاقة الطباعة.
 * عند الطباعة: عمودان، دون ظلال، ولا تنقسم لوحة بين صفحتين.
 */
export function PatientSheet({ patient, nationalId }: { patient: SheetPatient; nationalId: ReactNode }) {
  return (
    <div className="mt-4 grid items-start gap-4 lg:grid-cols-2 print:mt-3 print:grid-cols-2 print:gap-3">
      <div className="space-y-4 print:space-y-3">
        <BasicPanel patient={patient} nationalId={nationalId} />
        <SocialPanel patient={patient} />
        <MeasuresPanel patient={patient} />
        <FollowUpPanel patient={patient} />
      </div>

      <div className="space-y-4 print:space-y-3">
        <DiagnosisPanel patient={patient} />
        <Panel title="تاريخ المرض">
          {patient.history ? <HistoryDetails history={patient.history} /> : <p className="text-sm text-navy-800/65">لم يُسجَّل تاريخ المرض.</p>}
        </Panel>
        <ListsPanel patient={patient} />
      </div>
    </div>
  )
}

/* ───────────── اللوحات: مشتركة بين الملف وتبويباته وبطاقة الطباعة ───────────── */

export function BasicPanel({ patient, nationalId }: { patient: SheetPatient; nationalId: ReactNode }) {
  const label = useLookupLabel()
  const lookups = useLookups()
  return (
    <Panel title="البيانات الأساسية">
      <Facts>
        <Fact label="الرقم الوطني">{nationalId}</Fact>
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
  )
}

export function SocialPanel({ patient }: { patient: SheetPatient }) {
  const label = useLookupLabel()
  return (
    <Panel title="الوضع الاجتماعي والمهني">
      <Facts>
        <Fact label="الحالة الاجتماعية">{label('marital_status', patient.marital_status)}</Fact>
        <Fact label="المستوى التعليمي">{label('education_level', patient.education_level)}</Fact>
        <Fact label="المهنة">{patient.occupation}</Fact>
        <Fact label="الوضع الوظيفي">{label('employment_status', patient.employment_status)}</Fact>
      </Facts>
    </Panel>
  )
}

export function MeasuresPanel({ patient }: { patient: SheetPatient }) {
  const label = useLookupLabel()
  return (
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
  )
}

export function FollowUpPanel({ patient }: { patient: SheetPatient }) {
  const label = useLookupLabel()
  const followUp = patient.follow_up_status ? label('follow_up_status', patient.follow_up_status) : null
  return (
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
  )
}

/** التشخيص الحالي مع أسسه، والتشخيصات السابقة باختصار. actions: أزرار في رأس اللوحة */
export function DiagnosisPanel({ patient, actions }: { patient: SheetPatient; actions?: ReactNode }) {
  const label = useLookupLabel()
  const current = currentDiagnosis(patient)
  const earlier = patient.diagnoses.filter((diagnosis) => diagnosis !== current)
  return (
    <Panel title="التشخيص الحالي" actions={actions}>
      {current ? <DiagnosisDetails diagnosis={current} /> : <p className="text-sm text-navy-800/65">لم يُسجَّل تشخيص.</p>}
      {earlier.length > 0 && (
        <div className="mt-4 border-t border-navy-800/[0.06] pt-4">
          <h3 className="text-sm font-semibold">تشخيصات سابقة</h3>
          <ul className="mt-2 space-y-1.5 text-sm text-navy-800/80">
            {earlier.map((item) => (
              <li key={item.id}>
                <bdi>{diagnosisText(label, item)}</bdi>
                {item.diagnosis_date && <span className="text-navy-800/55"> · {formatPartialDate(item.diagnosis_date, item.diagnosis_date_precision)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

/** السوابق والحساسية والأدوية. «لا توجد» (سُئل المريض) تختلف عن «—» (لم يُسجَّل) */
export function ListsPanel({ patient }: { patient: SheetPatient }) {
  const label = useLookupLabel()
  return (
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
  )
}

export function DiagnosisDetails({ diagnosis }: { diagnosis: DiagnosisRecord }) {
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
                <li key={row.code} className="rounded-lg bg-mist-100 px-2 py-1 text-xs text-navy-800/85 print:ring-1 print:ring-navy-800/15">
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

export function HistoryDetails({ history }: { history: HistoryRecord }) {
  const label = useLookupLabel()
  const first = history.first_symptom_year
    ? history.first_symptom_month
      ? `${MONTH_NAMES[history.first_symptom_month - 1] ?? history.first_symptom_month} ${history.first_symptom_year}`
      : String(history.first_symptom_year)
    : null
  return (
    <Facts>
      <Fact label="أول عرض">{first}</Fact>
      <Fact label={FIELD_LABELS.prior_dmt}>{label('yes_no_unknown', history.prior_dmt)}</Fact>
      <Fact label="نوع العرض الأول" wide>
        {history.symptoms.length > 0 ? (
          <List items={history.symptoms.map((row) => ({ key: row.neuro_system, text: label('neuro_system', row.neuro_system), note: row.details }))} />
        ) : null}
      </Fact>
      <Fact label={FIELD_LABELS.first_attack_severity}>{label('severity_unknown', history.first_attack_severity)}</Fact>
      <Fact label={FIELD_LABELS.first_attack_recovery}>{label('recovery', history.first_attack_recovery)}</Fact>
      <Fact label="الانتكاسات قبل التسجيل">{number(history.relapses_before_registration)}</Fact>
      <Fact label="منها في آخر 12 شهراً">{number(history.relapses_12m_before_registration)}</Fact>
    </Facts>
  )
}

/* ───────────── عناصر العرض ───────────── */

/** لوحة بعنوان يسمّيها لقارئ الشاشة. actions: أزرار صغيرة في رأسها (لا تُطبع) */
export function Panel({ title, children, actions, className = '' }: { title: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  const id = `panel-${title.replace(/\s+/g, '-')}`
  return (
    <Card className={`p-5 print:break-inside-avoid print:rounded-xl print:p-3.5 print:shadow-none print:ring-navy-800/20 ${className}`} aria-labelledby={id}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:mb-2.5">
        <h2 id={id} className="font-display text-base font-semibold print:text-sm">
          {title}
        </h2>
        {actions && <div className="flex flex-wrap gap-2 print:hidden">{actions}</div>}
      </div>
      {children}
    </Card>
  )
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2 print:grid-cols-2 print:gap-x-4 print:gap-y-2">{children}</dl>
}

/** حقل للقراءة: القيمة الفارغة تظهر «—» وتُقرأ «غير مسجّل» */
export function Fact({ label, children, ltr = false, wide = false }: { label: string; children: ReactNode; ltr?: boolean; wide?: boolean }) {
  const empty = children === null || children === undefined || children === ''
  return (
    <div className={wide ? 'sm:col-span-2 print:col-span-2' : undefined}>
      <dt className="text-xs font-medium text-navy-800/60">{label}</dt>
      <dd className="mt-0.5 text-sm text-navy-800 print:text-[0.8rem]">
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

export function List({ items }: { items: { key: string; text: string | null; note?: string | null; ltr?: boolean }[] }) {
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

function birth(patient: SheetPatient) {
  if (!patient.birth_year) return null
  return patient.birth_month ? `${MONTH_NAMES[patient.birth_month - 1] ?? patient.birth_month} ${patient.birth_year}` : String(patient.birth_year)
}

function number(value: number | null | undefined, unit?: string) {
  if (value === null || value === undefined) return null
  const text = new Intl.NumberFormat('ar-SY-u-nu-latn', { maximumFractionDigits: 1 }).format(value)
  return unit ? `${text} ${unit}` : text
}
