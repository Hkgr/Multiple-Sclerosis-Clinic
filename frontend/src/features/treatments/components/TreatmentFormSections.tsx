import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { useWatch, type Control } from 'react-hook-form'
import { RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { formatDay } from '../../appointments/dates'
import type { Lookups, Medication } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { medicationKind, NOTES_MAX, OTHER_DETAIL_HINT, type SectionId, type TreatmentFormValues } from '../treatmentValues'

/*
 * أقسام نموذج العلاج (3.1) وملف Rituximab (3.2)، مشتركة بين الإضافة والتعديل وخطوة العلاج الجديد في التبديل.
 * الخيارات كلها من /lookups (لا قوائم طبية في الواجهة)، والأدوية من data.medications.
 */

const grid = 'grid gap-4 sm:grid-cols-2'

export type TreatmentSectionInfo = { id: SectionId; number: string; title: string; description: string; required?: boolean }

export const TREATMENT_SECTIONS: TreatmentSectionInfo[] = [
  { id: 'drug', number: '01', title: 'معلومات العلاج', description: 'الدواء والخط العلاجي والجرعة والبدء، وهل العلاج حالي.', required: true },
  { id: 'rituximab', number: '02', title: 'ملف ريتوكسيماب — Rituximab', description: 'يظهر مع Rituximab فقط، وهو إلزامي معه.', required: true },
  { id: 'before', number: '03', title: 'الحالة قبل بدء العلاج', description: 'قيم تاريخية تخص لحظة البدء، ولا تُنسخ من آخر قيم المريض.' },
  { id: 'follow', number: '04', title: 'متابعة العلاج', description: 'الالتزام والفعالية كما سجّلهما الطبيب، والأثر الجانبي الرئيسي.' },
  { id: 'stop', number: '05', title: 'الإيقاف والتبديل', description: 'للعلاج السابق فقط.' },
  { id: 'notes', number: '06', title: 'الملاحظات الطبية', description: `حتى ${NOTES_MAX} حرف.` },
]

export const sectionAnchor = (id: string) => `treatment-${id}`

export function optionsOf(lookups: Lookups, category: string): Option[] {
  return lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))
}

/** الأدوية الفعالة، ومعها الدواء المحفوظ إن لم يعد فعالاً (فلا يضيع اختيار قديم) */
export function medicationOptions(medications: readonly Medication[], saved: string | null): Option[] {
  return medications
    .filter((medication) => medication.is_active || String(medication.id) === saved)
    .map((medication) => ({ value: String(medication.id), label: medication.name_en === medication.name_ar ? medication.name_en : `${medication.name_en} — ${medication.name_ar}` }))
}

/** علاج آخر للمريض نفسه يصلح «علاجاً سابقاً» في ملف Rituximab */
export type PreviousCandidate = { id: number; label: string }

type Props = {
  /** يُمرَّر صراحةً: الهوك يُستدعى في الصفحة، خارج FormProvider الذي في TreatmentFormFrame */
  control: Control<TreatmentFormValues>
  lookups: Lookups
  /** الدواء المحفوظ (التعديل): يبقى خياراً ولو لم يعد فعالاً */
  savedMedication: string | null
  /** الخادم يرفض تغيير دواء علاج له تاريخ تسريبات (ولو حُذفت) */
  medicationLocked: boolean
  previousCandidates: PreviousCandidate[]
  /** خطوة العلاج الجديد في التبديل: العلاج حالي دائماً ولا إيقاف له */
  fixedCurrent?: boolean
}

/** محتوى كل قسم. القسم 02 يُعرض فقط مع Rituximab (anchor ثابت لملخص الأخطاء) */
export function useTreatmentBodies({ control, lookups, savedMedication, medicationLocked, previousCandidates, fixedCurrent }: Props): Record<SectionId, ReactNode> {
  const [medicationId, isCurrent, regimen, startDate, notes, savedSwitch, startReason, sideEffect, stopReason] = useWatch({
    control,
    name: ['medication_id', 'is_current', 'rituximab.initial_regimen', 'start_date', 'notes', 'switch_type', 'start_reason', 'main_side_effect', 'stop_reason'],
  })
  const otherHint = (value: string) => (value === 'other' ? OTHER_DETAIL_HINT : undefined)
  const kind = medicationKind(lookups.medications, medicationId)
  const current = isCurrent === 'true'

  return {
    drug: (
      <div className={grid}>
        <SelectField
          name="medication_id"
          label="اسم الدواء"
          required
          options={medicationOptions(lookups.medications, savedMedication)}
          placeholder="اختر الدواء"
          hint={medicationLocked ? 'سُجّلت تسريبات لهذا العلاج (ولو حُذفت)، فلا يتغير دواؤه. لتسجيل دواء آخر استخدم «تبديل العلاج».' : undefined}
          className="sm:col-span-2"
        />
        {kind === 'other' && <TextField name="medication_other" label="اسم الدواء الآخر" required hint="حتى 150 حرفاً." className="sm:col-span-2" />}
        <TextField name="line_number" label="الخط العلاجي" ltr inputMode="numeric" hint="من 1 إلى 20." />
        <TextField name="dose_regimen" label="الجرعة والنظام العلاجي" hint="نص حر كما وصفه الطبيب، حتى 150 حرفاً." />
        <TextField name="start_date" label="تاريخ بدء العلاج" type="date" />
        <SelectField name="drug_source" label="مصدر الدواء" options={optionsOf(lookups, 'drug_source')} />
        <SelectField name="start_reason" label="سبب بدء العلاج" options={optionsOf(lookups, 'start_reason')} hint={otherHint(startReason)} />
        {fixedCurrent ? (
          <p className="self-end rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/70">العلاج الجديد يُسجَّل علاجاً حالياً.</p>
        ) : (
          <RadioChips
            name="is_current"
            legend="هل العلاج حالي؟"
            required
            options={[
              { value: 'true', label: 'نعم، علاج حالي' },
              { value: 'false', label: 'لا، علاج سابق' },
            ]}
            hint="العلاج السابق يُسجَّل للتوثيق التاريخي، ولو بمعلومات إيقاف ناقصة."
          />
        )}
      </div>
    ),
    rituximab:
      kind === 'rituximab' ? (
        <div className={grid}>
          <p className="flex items-start gap-2 rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/75 sm:col-span-2">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              تاريخ بدء Rituximab هو تاريخ بدء العلاج في القسم 01: {startDate ? <bdi className="font-semibold">{formatDay(startDate)}</bdi> : 'لم يُسجَّل بعد'}. لا تُحسب جرعة من الوزن،
              والنظام الابتدائي كما اختاره الطبيب.
            </span>
          </p>
          <SelectField name="rituximab.target_disease" label="المرض المستهدف" required options={optionsOf(lookups, 'rituximab_target')} />
          <SelectField
            name="rituximab.previous_treatment_id"
            label="العلاج السابق"
            options={previousCandidates.map((candidate) => ({ value: String(candidate.id), label: candidate.label }))}
            placeholder="لا علاج سابق محدد"
            hint="من علاجات المريض نفسه المسجّلة."
          />
          <TextField name="rituximab.weight_at_start_kg" label="الوزن عند البدء" ltr inputMode="decimal" unit="كغ" hint="قيمة تاريخية لحظة البدء، من 1 إلى 400." />
          <SelectField name="rituximab.start_reason" label="سبب بدء Rituximab" options={optionsOf(lookups, 'rituximab_reason')} />
          <SelectField name="rituximab.initial_regimen" label="النظام العلاجي الابتدائي" options={optionsOf(lookups, 'rituximab_regimen')} ltrOptions />
          {regimen === 'other' && <TextField name="rituximab.initial_regimen_other" label="تفاصيل النظام الآخر" required hint="حتى 150 حرفاً." />}
          <SelectField name="rituximab.hbv_prophylaxis" label="الوقاية من إعادة تنشيط HBV" options={optionsOf(lookups, 'yes_no_na')} hint="كما سجّلها الطبيب، دون توصية." />
        </div>
      ) : null,
    before: (
      <div className={grid}>
        <TextField name="relapses_1y_before" label="الانتكاسات خلال السنة السابقة للبدء" ltr inputMode="numeric" hint="من 0 إلى 100. الصفر قيمة مسجّلة." />
        <TextField name="relapses_2y_before" label="الانتكاسات خلال السنتين السابقتين للبدء" ltr inputMode="numeric" hint="لا تقل عن انتكاسات السنة." />
        <TextField name="edss_at_start" label="EDSS عند بدء العلاج" ltr inputMode="decimal" hint="صفر، أو من 1 إلى 10 بخطوة 0.5." />
        <SelectField name="gd_lesions_before" label="آفات Gd+ في MRI قبل البدء" options={optionsOf(lookups, 'no_yes_unavailable')} />
      </div>
    ),
    follow: (
      <div className={grid}>
        <SelectField name="adherence" label="الالتزام بالعلاج" options={optionsOf(lookups, 'adherence')} />
        <SelectField name="effectiveness" label="الفعالية" options={optionsOf(lookups, 'effectiveness')} hint="كما قيّمها الطبيب." />
        <SelectField name="main_side_effect" label="الأثر الجانبي الرئيسي" options={optionsOf(lookups, 'main_side_effect')} hint={otherHint(sideEffect)} />
      </div>
    ),
    stop:
      current || fixedCurrent ? (
        <div className="space-y-4">
          <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/70">
            العلاج الحالي ليس له تاريخ إيقاف ولا سببه. لإيقافه استخدم «إيقاف العلاج» أو «تبديل العلاج» من صفحة العلاج.
          </p>
          {/* قيمة محفوظة سابقاً تبقى ظاهرة وقابلة للتعديل، فلا تُمحى بصمت */}
          {savedSwitch !== '' && !fixedCurrent && <SelectField name="switch_type" label="نوع التبديل" options={optionsOf(lookups, 'switch_type')} className="sm:max-w-sm" />}
        </div>
      ) : (
        <div className={grid}>
          <TextField name="stop_date" label="تاريخ الإيقاف" type="date" />
          <SelectField name="stop_reason" label="سبب الإيقاف" options={optionsOf(lookups, 'stop_reason')} hint={otherHint(stopReason)} />
          <SelectField name="switch_type" label="نوع التبديل" options={optionsOf(lookups, 'switch_type')} />
          <p className="self-end text-xs text-navy-800/55 sm:col-span-2">للتوثيق التاريخي يمكن ترك معلومات الإيقاف ناقصة إن لم تكن معروفة.</p>
        </div>
      ),
    notes: (
      <div>
        <TextField name="notes" label="الملاحظات الطبية" multiline />
        <p className={`mt-1 text-xs tabular-nums ${notes.length > NOTES_MAX ? 'text-crimson-600' : 'text-navy-800/55'}`} aria-live="polite">
          {notes.length} / {NOTES_MAX}
        </p>
      </div>
    ),
  }
}
