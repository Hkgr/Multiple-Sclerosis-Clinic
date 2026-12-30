import { useEffect, useRef } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useFieldArray, useFormContext, useWatch } from 'react-hook-form'
import { FilePicker } from '../../../components/attachments/FilePicker'
import { CheckboxChips, CheckboxField, FieldError, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { useFieldError } from '../../../components/form/useFieldError'
import { clinicToday, MONTH_NAMES } from '../../../lib/format'
import type { DiagnosticTestRule, Lookups } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { DIS_REGIONS_TOTAL, FINDING_OTHER, NOT_DONE, NUMERIC_TEST_FIELDS, type FindingCategory, type FormMode, type PatientFormValues } from './patientValues'

/** mode: edit = تعديل البيانات الأساسية بعد التسجيل (دون التشخيص ودون رفع ملف) */
/** statusLocked: الحالة الإنجابية للقراءة فقط (تغييرها يحتاج clinical.manage من أي مسار) */
type SectionProps = { lookups: Lookups; mode?: FormMode; statusLocked?: boolean }

const options = (lookups: Lookups, category: string): Option[] =>
  lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))

const MONTHS = MONTH_NAMES
const MONTH_OPTIONS: Option[] = MONTHS.map((name, index) => ({ value: String(index + 1), label: `${index + 1} · ${name}` }))
const YES_NO: Option[] = [
  { value: 'yes', label: 'نعم' },
  { value: 'no', label: 'لا' },
]

const grid = 'grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3'
const subheading = 'col-span-full mt-1 border-t border-navy-800/[0.06] pt-4 text-sm font-semibold text-navy-800 first:mt-0 first:border-0 first:pt-0'

/* ───────────── 01 البيانات الأساسية ───────────── */

/** التشخيص (والتشخيص الآخر): في القسم 01 عند التسجيل، وفي القسم 05 عند التعديل */
function DiagnosisChoice({ lookups }: SectionProps) {
  const { setValue } = useFormContext<PatientFormValues>()
  const diagnosis = useWatch<PatientFormValues, 'diagnosis'>({ name: 'diagnosis' })
  const previous = useRef(diagnosis)

  // تغيير التشخيص يمسح النمط والتشخيص الآخر السابقين، فلا تبقى قيمة لا تنطبق
  useEffect(() => {
    if (previous.current === diagnosis) return
    previous.current = diagnosis
    setValue('phenotype', '', { shouldDirty: true })
    setValue('diagnosis_other', '', { shouldDirty: true })
  }, [diagnosis, setValue])

  return (
    <>
      <SelectField name="diagnosis" label="التشخيص" required options={options(lookups, 'diagnosis')} placeholder="اختر التشخيص" />
      {diagnosis === 'other' && <TextField name="diagnosis_other" label="التشخيص الآخر" required className="sm:col-span-1 lg:col-span-2" />}
    </>
  )
}

export function CoreFields({ lookups, mode = 'create' }: SectionProps) {
  const precision = useWatch<PatientFormValues, 'registration_precision'>({ name: 'registration_precision' })
  const hospitals: Option[] = lookups.hospitals.map((hospital) => ({ value: String(hospital.id), label: hospital.name_ar }))

  return (
    <div className={grid}>
      <TextField name="national_id" label="الرقم الوطني" required ltr inputMode="numeric" hint="كود المريض المعتمد. تُحفظ الأصفار في البداية." />
      <TextField name="full_name" label="الاسم الكامل" required className="lg:col-span-2" />
      <RadioChips name="sex" legend="الجنس" required options={options(lookups, 'sex')} />
      {hospitals.length <= 3 ? (
        <RadioChips className="lg:col-span-2" name="hospital_id" legend="المستشفى" required options={hospitals} />
      ) : (
        <SelectField name="hospital_id" label="المستشفى" required options={hospitals} placeholder="اختر المستشفى" />
      )}

      <RadioChips name="registration_precision" legend="تاريخ التسجيل: ما المعروف منه؟" required options={options(lookups, 'date_precision')} />
      {precision === 'day' && <TextField name="registration_date" label="تاريخ التسجيل" type="date" required min="1950-01-02" max={clinicToday()} />}
      {precision !== 'day' && <TextField name="registration_year" label="سنة التسجيل" required ltr inputMode="numeric" placeholder="2024" />}
      {precision === 'month' && <SelectField name="registration_month" label="شهر التسجيل" required options={MONTH_OPTIONS} ltrOptions placeholder="اختر الشهر" />}
      {precision === 'year' && <span className="hidden lg:block" aria-hidden="true" />}

      {mode === 'create' && <DiagnosisChoice lookups={lookups} />}
    </div>
  )
}

/* ───────────── 02 المعلومات الشخصية والاجتماعية ───────────── */

export function PersonalSection({ lookups, mode = 'create', statusLocked = false }: SectionProps) {
  const sex = useWatch<PatientFormValues, 'sex'>({ name: 'sex' })
  const status = useWatch<PatientFormValues, 'reproductive_status'>({ name: 'reproductive_status' })
  return (
    <div className={grid}>
      <p className={subheading}>التواصل والسكن والميلاد</p>
      <TextField name="phone" label="رقم الهاتف" ltr inputMode="tel" />
      <TextField name="relative_phone" label="هاتف قريب للتواصل" ltr inputMode="tel" />
      <SelectField name="governorate" label="المحافظة" options={options(lookups, 'governorate')} />
      <RadioChips name="area_type" legend="مدينة أو ريف" options={options(lookups, 'area_type')} allowClear />
      <TextField name="birth_year" label="سنة الميلاد" ltr inputMode="numeric" placeholder="1990" />
      <SelectField name="birth_month" label="شهر الميلاد (اختياري مع السنة)" options={MONTH_OPTIONS} ltrOptions />

      <p className={subheading}>الوضع الاجتماعي والمهني</p>
      <RadioChips className="sm:col-span-2" name="marital_status" legend="الحالة الاجتماعية" options={options(lookups, 'marital_status')} allowClear />
      <SelectField name="education_level" label="المستوى التعليمي" options={options(lookups, 'education_level')} />
      <TextField name="occupation" label="المهنة" />
      <SelectField name="employment_status" label="الوضع الوظيفي" options={options(lookups, 'employment_status')} />

      <p className={subheading}>القياسات والعوامل المرتبطة</p>
      <RadioChips name="smoking_status" legend="التدخين" options={options(lookups, 'smoking_status')} allowClear />
      <TextField name="pack_years" label="علب-سنة (Pack-years)" ltr inputMode="decimal" />
      <span className="hidden lg:block" aria-hidden="true" />
      <TextField name="height_cm" label="الطول" ltr inputMode="decimal" unit="سم" />
      <TextField name="weight_kg" label="الوزن" ltr inputMode="decimal" unit="كغ" />
      <span className="hidden lg:block" aria-hidden="true" />
      <RadioChips name="family_history_ms" legend="قصة عائلية للتصلب المتعدد" options={options(lookups, 'yes_no_unknown')} allowClear />
      <RadioChips name="ebv_history" legend="قصة داء وحيدات النوى (EBV)" options={options(lookups, 'yes_no_unknown')} allowClear />
      {sex === 'female' &&
        (statusLocked ? (
          <p className="text-sm lg:col-span-2">
            <span className="text-navy-800/65">الحالة الإنجابية الحالية: </span>
            <span className="font-medium">{options(lookups, 'reproductive_status').find((option) => option.value === status)?.label ?? 'غير مسجّلة'}</span>
            <span className="block text-xs text-navy-800/55">يعدّلها من يملك صلاحية البيانات السريرية.</span>
          </p>
        ) : (
          <RadioChips name="reproductive_status" legend="الحالة الإنجابية الحالية" options={options(lookups, 'reproductive_status')} allowClear />
        ))}

      <p className={subheading}>حالة المتابعة</p>
      {mode === 'edit' ? (
        <SelectField name="follow_up_status" label="حالة المتابعة" required options={options(lookups, 'follow_up_status')} placeholder="اختر حالة المتابعة" />
      ) : (
        <SelectField name="follow_up_status" label="حالة المتابعة" options={options(lookups, 'follow_up_status')} placeholder="غير محدد (قيد المتابعة افتراضياً)" />
      )}
      <TextField name="follow_up_status_date" label="تاريخ حالة المتابعة" type="date" min="1950-01-02" max={clinicToday()} />
      <TextField name="notes" label="ملاحظات عامة" multiline className="col-span-full" />
    </div>
  )
}

/* ───────────── 03 السوابق المرضية والحساسية والأدوية ───────────── */

function RecordState({ none, count, noneLabel }: { none: boolean; count: number; noneLabel: string }) {
  const text = none ? noneLabel : count > 0 ? `${count} مسجّل` : 'لم يُسجّل بعد'
  return <span className="text-xs font-medium text-navy-800/55">{text}</span>
}

export function ListsSection({ lookups }: SectionProps) {
  const { control, register } = useFormContext<PatientFormValues>()
  const [noComorbidities, comorbidityCodes, noAllergies] = useWatch<PatientFormValues, ['no_comorbidities', 'comorbidity_codes', 'no_known_allergies']>({
    name: ['no_comorbidities', 'comorbidity_codes', 'no_known_allergies'],
  })
  const allergies = useFieldArray({ control, name: 'allergies' })
  const medications = useFieldArray({ control, name: 'medications' })
  const comorbidityOptions = options(lookups, 'comorbidity')

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">الأمراض المرافقة</h3>
          <RecordState none={noComorbidities} count={comorbidityCodes.length} noneLabel="لا يوجد (مؤكد)" />
        </div>
        <CheckboxField name="no_comorbidities" label="لا توجد أمراض مرافقة (سُئل المريض)" />
        <CheckboxChips name="comorbidity_codes" legend="الأمراض المرافقة الموجودة" options={comorbidityOptions} />
        {comorbidityCodes.length > 0 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {comorbidityOptions
              .filter((option) => comorbidityCodes.includes(option.value))
              .map((option) => (
                <TextField key={option.value} name={`comorbidity_details.${option.value}`} label={`تفاصيل: ${option.label}`} />
              ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">الحساسية الدوائية وردود الفعل</h3>
          <RecordState none={noAllergies} count={allergies.fields.length} noneLabel="لا يوجد (مؤكد)" />
        </div>
        <CheckboxField name="no_known_allergies" label="لا توجد حساسية دوائية معروفة (سُئل المريض)" />
        {allergies.fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-[1fr_auto] items-start gap-3 rounded-xl bg-mist-50 p-3 sm:grid-cols-[1fr_1fr_auto]">
            <TextField name={`allergies.${index}.allergen`} label="مادة الحساسية" required />
            <TextField name={`allergies.${index}.reaction`} label="رد الفعل" className="col-span-1 row-start-2 sm:row-start-auto" />
            <RemoveRow label={`حذف الحساسية ${index + 1}`} onRemove={() => allergies.remove(index)} />
          </div>
        ))}
        <AddRow onAdd={() => allergies.append({ allergen: '', reaction: '' })} disabled={noAllergies}>
          إضافة حساسية
        </AddRow>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">الأدوية الدائمة الأخرى وجرعاتها</h3>
          <RecordState none={false} count={medications.fields.length} noneLabel="" />
        </div>
        {medications.fields.map((field, index) => (
          <div key={field.id} className="grid grid-cols-[1fr_auto] items-start gap-3 rounded-xl bg-mist-50 p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
            <TextField name={`medications.${index}.drug_name`} label="اسم الدواء" required />
            <TextField name={`medications.${index}.dose`} label="الجرعة" className="row-start-2 sm:row-start-auto" />
            <label className="row-start-3 inline-flex min-h-11 items-center gap-2 self-end text-sm sm:row-start-auto">
              <input type="checkbox" {...register(`medications.${index}.is_current`)} className="size-5 accent-myelin-500" />
              يتناوله حالياً
            </label>
            <RemoveRow label={`حذف الدواء ${index + 1}`} onRemove={() => medications.remove(index)} />
          </div>
        ))}
        <AddRow onAdd={() => medications.append({ drug_name: '', dose: '', is_current: true })}>إضافة دواء</AddRow>
      </div>
    </div>
  )
}

function AddRow({ onAdd, disabled, children }: { onAdd: () => void; disabled?: boolean; children: string }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={disabled}
      className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-navy-800/25 px-4 text-sm font-medium text-navy-800/80 transition-colors hover:border-myelin-500 hover:text-myelin-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-45"
    >
      <Plus className="size-4" aria-hidden="true" />
      {children}
    </button>
  )
}

function RemoveRow({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={label}
      className="mt-7 grid size-11 place-items-center rounded-xl text-navy-800/55 transition-colors hover:bg-crimson-500/10 hover:text-crimson-600 focus-visible:outline-2 focus-visible:outline-crimson-500"
    >
      <Trash2 className="size-4" aria-hidden="true" />
    </button>
  )
}

/* ───────────── 04 تاريخ المرض ───────────── */

export function HistorySection({ lookups }: SectionProps) {
  const codes = useWatch<PatientFormValues, 'symptom_codes'>({ name: 'symptom_codes' })
  const symptomOptions = options(lookups, 'neuro_system')
  return (
    <div className={grid}>
      <TextField name="first_symptom_year" label="سنة أول عرض" ltr inputMode="numeric" hint="اختيارية، إلا إن أُدخل الشهر." />
      <SelectField name="first_symptom_month" label="شهر أول عرض" options={MONTH_OPTIONS} ltrOptions />
      <RadioChips name="prior_dmt" legend="علاج DMT قبل التسجيل" options={options(lookups, 'yes_no_unknown')} allowClear />
      <RadioChips className="sm:col-span-2 lg:col-span-1" name="first_attack_severity" legend="شدة النوبة الأولى" options={options(lookups, 'severity_unknown')} allowClear />
      <RadioChips className="sm:col-span-2" name="first_attack_recovery" legend="التعافي من النوبة الأولى" options={options(lookups, 'recovery')} allowClear />
      <TextField name="relapses_before_registration" label="عدد الانتكاسات الكلي قبل التسجيل" ltr inputMode="numeric" hint="الصفر قيمة صحيحة." />
      <TextField name="relapses_12m_before_registration" label="الانتكاسات في آخر 12 شهراً" ltr inputMode="numeric" hint="لا تتجاوز العدد الكلي." />
      <span className="hidden lg:block" aria-hidden="true" />
      <CheckboxChips className="col-span-full" name="symptom_codes" legend="نوع العرض الأول (يمكن اختيار أكثر من نوع)" options={symptomOptions} />
      {symptomOptions
        .filter((option) => codes.includes(option.value))
        .map((option) => (
          <TextField key={option.value} name={`symptom_details.${option.value}`} label={`تفاصيل: ${option.label}`} />
        ))}
    </div>
  )
}

/* ───────────── 05 التشخيص ونمط المرض ───────────── */

export function DiagnosisSection({ lookups, mode = 'create' }: SectionProps) {
  const [diagnosis, precision] = useWatch<PatientFormValues, ['diagnosis', 'date_precision']>({ name: ['diagnosis', 'date_precision'] })
  return (
    <div className={grid}>
      {mode === 'edit' && <DiagnosisChoice lookups={lookups} />}
      {diagnosis === 'ms' ? (
        <RadioChips className="col-span-full" name="phenotype" legend="نمط التصلب المتعدد (Lublin)" options={options(lookups, 'phenotype')} allowClear ltrLabels />
      ) : (
        <p className="col-span-full rounded-xl bg-mist-50 px-3 py-2 text-sm text-navy-800/65">
          نمط التصلب المتعدد يظهر عند اختيار التشخيص <bdi dir="ltr">MS</bdi> {mode === 'edit' ? 'أعلاه' : 'في القسم 01'}.
        </p>
      )}
      <RadioChips name="disease_activity" legend="نشاط المرض" options={options(lookups, 'disease_activity')} allowClear />
      <RadioChips
        className="sm:col-span-1 lg:col-span-2"
        name="date_precision"
        legend="تاريخ التشخيص: ما المعروف منه؟"
        options={options(lookups, 'date_precision')}
        allowClear
        hint="للشهر أو السنة فقط يُحفظ أول يوم منهما مع الدقة، ولا يُعرض كيوم معروف."
      />
      {precision === 'day' && <TextField name="date_day" label="تاريخ التشخيص" type="date" min="1900-01-02" max={clinicToday()} />}
      {(precision === 'month' || precision === 'year') && <TextField name="date_year" label="سنة التشخيص" ltr inputMode="numeric" />}
      {precision === 'month' && <SelectField name="date_month" label="شهر التشخيص" options={MONTH_OPTIONS} ltrOptions />}
    </div>
  )
}

/* ───────────── 06 أساس التشخيص والفحوص التشخيصية ───────────── */

function FindingGroup({ lookups, category, legend, hint, className = 'col-span-full' }: SectionProps & { category: FindingCategory; legend: string; hint?: string; className?: string }) {
  const selected = useWatch<PatientFormValues, `findings.${FindingCategory}`>({ name: `findings.${category}` })
  return (
    <CheckboxChips className={className} name={`findings.${category}`} legend={legend} options={options(lookups, category)} hint={hint} ltrLabels>
      {FINDING_OTHER[category] && selected.includes('other') && (
        <TextField className="mt-3 max-w-md" name={`finding_other.${category}`} label="حدّد «أخرى»" />
      )}
    </CheckboxChips>
  )
}

const NUMERIC_LABELS: Record<string, { label: string; unit?: string }> = {
  kflc_index: { label: 'قيمة مشعر KFLC' },
  rnfl_right_um: { label: 'RNFL يمين', unit: 'µm' },
  rnfl_left_um: { label: 'RNFL يسار', unit: 'µm' },
}

/** فحص واحد من 1.4. «لم يُجرَ» يخفي التاريخ والطريقة والقيم، وتبقى الملاحظات. في التسجيل وفي تبويب الفحوص */
export function DiagnosticTestCard({ lookups, rule }: SectionProps & { rule: DiagnosticTestRule }) {
  const result = useWatch<PatientFormValues, `tests.${string}.result`>({ name: `tests.${rule.code}.result` })
  const name = lookupOptions(lookups, 'diagnostic_test').find((option) => option.code === rule.code)?.label_ar ?? rule.code
  const results = options(lookups, 'diagnostic_test_result').filter((option) => rule.results.includes(option.value))
  const notDone = result === NOT_DONE
  const numeric = rule.fields.filter((field) => field in NUMERIC_TEST_FIELDS)
  const positives = results.filter((option) => rule.no_repeat_when.includes(option.value)).map((option) => option.label)

  return (
    <fieldset className="col-span-full grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl bg-mist-50 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <legend className="sr-only">{name}</legend>
      <div className="col-span-full flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-semibold" dir="auto">
          {name}
        </p>
        {positives.length > 0 && <p className="text-xs text-navy-800/55">لا يُعاد إذا كانت النتيجة: {positives.join(' أو ')}.</p>}
      </div>
      <RadioChips
        className={numeric.length > 0 ? '' : 'sm:col-span-2 lg:col-span-1'}
        name={`tests.${rule.code}.result`}
        legend={numeric.length > 0 ? 'الحالة' : 'النتيجة'}
        options={results}
        allowClear
      />
      {!notDone && (
        <>
          {numeric.map((field) => (
            <TextField
              key={field}
              name={`tests.${rule.code}.${field}`}
              label={NUMERIC_LABELS[field]?.label ?? field}
              unit={NUMERIC_LABELS[field]?.unit}
              ltr
              inputMode="decimal"
              hint={field === numeric[0] ? 'تُسجَّل القيمة كما هي، دون تفسيرها كإيجابي أو سلبي.' : undefined}
            />
          ))}
          {rule.fields.includes('method') && (
            <RadioChips name={`tests.${rule.code}.method`} legend="الطريقة" options={options(lookups, 'antibody_method')} allowClear ltrLabels />
          )}
          <TextField name={`tests.${rule.code}.test_date`} label="تاريخ الفحص" type="date" min="1950-01-02" max={clinicToday()} />
        </>
      )}
      <TextField className={notDone ? 'sm:col-span-1 lg:col-span-2' : 'col-span-full'} name={`tests.${rule.code}.notes`} label="ملاحظات الفحص" />
    </fieldset>
  )
}

export function BasisSection({ lookups, mode = 'create' }: SectionProps) {
  const regions = useWatch<PatientFormValues, 'findings.dis_region'>({ name: 'findings.dis_region' })
  const findingsError = useFieldError('findings_error')

  return (
    <div className={grid}>
      <p className={subheading}>أساس التشخيص وفق McDonald 2024 (يحدده الطبيب)</p>
      <FindingGroup lookups={lookups} category="dx_evidence" legend="الأدلة المتوفرة" hint="اختيار الدليل يعني توفره، ولا يحدد نتيجته." />
      <RadioChips name="mcdonald_2024_met" legend="استيفاء معايير McDonald 2024" options={options(lookups, 'yes_no_na')} allowClear />
      <RadioChips className="sm:col-span-1 lg:col-span-2" name="diagnostic_pathway" legend="المسار التشخيصي المعتمد" options={options(lookups, 'diagnostic_pathway')} allowClear />

      <RadioChips name="dis_met" legend="الانتشار في المكان (DIS)" options={YES_NO} allowClear />
      <CheckboxChips className="sm:col-span-1 lg:col-span-2" name="findings.dis_region" legend="المناطق النموذجية المصابة" options={options(lookups, 'dis_region')}>
        <p className="mt-2 text-xs text-navy-800/60" aria-live="polite">
          المناطق المحددة: <bdi dir="ltr" className="font-semibold tabular-nums">{regions.length} / {DIS_REGIONS_TOTAL}</bdi>
        </p>
      </CheckboxChips>

      <RadioChips name="dit_met" legend="الانتشار في الزمن (DIT)" options={options(lookups, 'dit_met')} allowClear />
      <FindingGroup lookups={lookups} category="dit_evidence" legend="الدليل المستخدم لـ DIT" className="sm:col-span-1 lg:col-span-2" />
      <FindingGroup lookups={lookups} category="dx_supportive" legend="أدلة مساندة" />
      <RadioChips name="alternatives_excluded" legend="استبعاد التشخيصات البديلة" options={options(lookups, 'alternatives_excluded')} allowClear />
      <FindingGroup lookups={lookups} category="exclusion_test" legend="فحوص الاستبعاد المُجراة" hint="يسجّل أن الفحص أُجري فقط. نتائج الدم لها شاشتها الخاصة لاحقاً." />

      {mode === 'create' && (
        <>
          <p className={subheading}>نتائج الفحوص التشخيصية</p>
          {lookups.diagnostic_tests.map((rule) => (
            <DiagnosticTestCard key={rule.code} lookups={lookups} rule={rule} />
          ))}
        </>
      )}
      <div className="col-span-full">
        <FieldError id="findings-error" message={findingsError} />
      </div>
      <TextField name="diagnosis_notes" label="ملاحظات تشخيصية" multiline className="col-span-full" />
    </div>
  )
}

/* ───────────── 07 الموافقة البحثية والمرفقات ───────────── */

export function ConsentSection({ lookups, mode = 'create' }: SectionProps) {
  const { setValue } = useFormContext<PatientFormValues>()
  const [consent, file] = useWatch<PatientFormValues, ['research_consent', 'consent_file']>({ name: ['research_consent', 'consent_file'] })
  const fileError = useFieldError('consent_file')

  return (
    <div className={grid}>
      <RadioChips
        className="sm:col-span-2 lg:col-span-1"
        name="research_consent"
        legend="موافقة المريض على استخدام بياناته في البحث العلمي"
        options={YES_NO}
        allowClear
        hint="«غير محدد» = لم تُسجَّل. لا تُفترض الموافقة."
      />
      {consent === 'yes' && (
        <>
          <TextField name="consent_date" label="تاريخ الموافقة" type="date" min="1950-01-02" max={clinicToday()} />
          {mode === 'create' && (
            <FilePicker
              label="نسخة الموافقة الموقّعة (اختياري)"
              limits={lookups.attachments}
              file={file}
              error={fileError}
              hint="تُرفع بعد حفظ المريض."
              onChange={(picked) => setValue('consent_file', picked, { shouldDirty: true })}
            />
          )}
        </>
      )}
      <p className="col-span-full text-xs leading-relaxed text-navy-800/60">
        التسجيل السريري لا يتوقف على الموافقة. والموافقة وحدها لا تُدخل المريض في الدراسة: يدخلها فقط إذا شُخّص بالمرض.
      </p>
    </div>
  )
}
