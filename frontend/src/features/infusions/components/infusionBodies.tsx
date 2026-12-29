import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { RadioChips, TextField } from '../../../components/form/fields'
import type { Lookups } from '../../lookups/api'
import { EdssField } from '../../patients/registration/AssessmentFields'
import { LAB_CODES, type SectionId } from '../infusionValues'
import { AfterFields, CodedList, DecisionFields, DuringFields, NotesField, TimingFields, TreatmentPicker } from './InfusionFields'
import { options, TRI, withNone, type TreatmentChoice } from './sectionMeta'

const grid = 'grid gap-4 sm:grid-cols-2'

export type Slots = Partial<Record<'session' | 'before' | 'assessment' | 'labs' | 'appointment', ReactNode>>

type BodiesProps = {
  lookups: Lookups
  treatments: TreatmentChoice[]
  slots: Slots
  label: (category: string, code: string | null | undefined) => string | null
}

/** محتوى كل قسم. القيم التابعة تظهر حسب جوابها السابق، ومخفيّها يُرسل null (مع تأكيد قبل الحفظ إن كان فيه ما أُدخل) */
export function useInfusionBodies({ lookups, treatments, slots, label }: BodiesProps): Record<SectionId, ReactNode> {
  const units = Object.fromEntries((lookups.lab_tests ?? []).map((test) => [test.code, test.unit ?? '']))
  return {
    session: (
      <div className="space-y-4">
        {slots.session}
        <TreatmentPicker treatments={treatments} label={label} />
        {slots.appointment}
        <div className={grid}>
          <TextField name="infusion_date" label="تاريخ التسريب" type="date" required />
          <TextField name="cycle_number" label="رقم الدورة" ltr inputMode="numeric" hint="من 1 إلى 200، كما يحدده الفريق." />
        </div>
        <RadioChips name="dose_mg" legend="الجرعة" options={withNone([{ value: '500', label: '500 mg' }, { value: '1000', label: '1000 mg' }])} ltrLabels hint="لا جرعة افتراضية: اختر ما أُعطي فعلاً." />
        <TimingFields lookups={lookups} />
      </div>
    ),
    before: (
      <div className="space-y-4">
        <div className={grid}>
          <RadioChips className="sm:col-span-2" name="clinical_response" legend="الاستجابة السريرية" options={withNone(options(lookups, 'clinical_response'))} />
          <RadioChips name="disease_activity_since_last" legend="نشاط المرض منذ آخر جرعة" options={TRI} />
          <RadioChips name="relapse_since_last" legend="انتكاسة منذ آخر جرعة" options={TRI} />
          <RadioChips name="new_mri_activity" legend="نشاط جديد في MRI" options={withNone(options(lookups, 'no_yes_unavailable'))} />
          <RadioChips name="infection_screen" legend="فحص العدوى" options={withNone(options(lookups, 'infection_screen'))} />
          <RadioChips name="recent_infection" legend="عدوى حديثة" options={TRI} />
        </div>
        {slots.before}
      </div>
    ),
    assessment: (
      <div className="space-y-3">
        {slots.assessment}
        <div className="grid">
          <EdssField />
        </div>
      </div>
    ),
    labs: (
      <div className="space-y-3">
        {slots.labs}
        <div className="grid gap-4 sm:grid-cols-3">
          {LAB_CODES.map((code) => (
            <TextField key={code} name={`labs.${code}`} label={code} ltr inputMode="decimal" unit={units[code] || undefined} hint={code === 'WBC' ? 'القيمة كما في التقرير.' : undefined} />
          ))}
        </div>
        <p className="flex items-start gap-1.5 text-xs text-navy-800/60">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          تُحفظ القيم كما أُدخلت في سجل التحاليل بتاريخ الجلسة، دون تفسير. الحقل الفارغ لا يُحفظ، والصفر قيمة مسجّلة.
        </p>
      </div>
    ),
    premeds: <CodedList name="premedications" details="premedication_details" legend="الأدوية المسبقة" choices={options(lookups, 'premedication')} />,
    during: <DuringFields lookups={lookups} />,
    after: <AfterFields />,
    decision: <DecisionFields lookups={lookups} />,
    notes: <NotesField />,
  }
}

