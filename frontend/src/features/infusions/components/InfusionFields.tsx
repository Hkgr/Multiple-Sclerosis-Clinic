import { useEffect } from 'react'
import { Info, TriangleAlert } from 'lucide-react'
import { useFormContext, useWatch } from 'react-hook-form'
import { CheckboxChips, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { formatDay } from '../../appointments/dates'
import type { Lookups } from '../../lookups/api'
import { DETAILS_MAX, EFFECTS_MAX, NOTES_MAX, visibility, type InfusionFormValues } from '../infusionValues'
import { options, TRI, withNone, type TreatmentChoice } from './sectionMeta'

/* حقول أقسام الجلسة التي تتبع إجابات سابقة. لا قيمة افتراضية لجرعة ولا لأي إجابة، ولا يُنسخ شيء من الجلسة السابقة. */

const grid = 'grid gap-4 sm:grid-cols-2'

type Label = (category: string, code: string | null | undefined) => string | null

export function TreatmentPicker({ treatments, label }: { treatments: TreatmentChoice[]; label: Label }) {
  const { control } = useFormContext<InfusionFormValues>()
  const id = useWatch({ control, name: 'treatment_id' })
  const chosen = treatments.find((row) => String(row.id) === id)
  return (
    <div className="space-y-2">
      <RadioChips name="treatment_id" legend="علاج Rituximab" required options={treatments.map((row) => ({ value: String(row.id), label: row.label }))} />
      {chosen && !chosen.is_current && (
        <p role="status" className="flex items-start gap-2 rounded-xl bg-gold-400/15 px-3 py-2.5 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            هذا العلاج موقوف{chosen.stop_date ? ` منذ ${formatDay(chosen.stop_date)}` : ''}
            {chosen.stop_reason ? ` (السبب: ${label('stop_reason', chosen.stop_reason) ?? chosen.stop_reason})` : ''}. تسجيل الجلسة عليه يناسب إدخال جلسة سابقة (سجل تاريخي)، ولا يعيد
            تفعيل العلاج.
          </span>
        </p>
      )}
    </div>
  )
}

export function TimingFields({ lookups }: { lookups: Lookups }) {
  const { control } = useFormContext<InfusionFormValues>()
  const timing = useWatch({ control, name: 'timing' })
  return (
    <div className={grid}>
      <RadioChips name="timing" legend="توقيت الجلسة" options={withNone(options(lookups, 'infusion_timing'))} />
      {visibility({ timing, dose_completed: '', had_reaction: '', was_stopped: '', post_infusion_effects: '', next_dose_decision: '' }).delay && (
        <TextField name="delay_days" label="أيام التأخير" ltr inputMode="numeric" unit="يوم" hint="من 1 إلى 3650، كما سُجّل." />
      )}
    </div>
  )
}

/** اختيار متعدد بتفاصيل لكل اختيار (حتى 255 حرفاً)، بمفتاح الرمز لا بالترتيب */
export function CodedList({ name, details, legend, choices }: { name: 'premedications' | 'reactions'; details: 'premedication_details' | 'reaction_details'; legend: string; choices: Option[] }) {
  const { control } = useFormContext<InfusionFormValues>()
  const picked = useWatch({ control, name }) ?? []
  const shown = choices.filter((choice) => picked.includes(choice.value))
  return (
    <CheckboxChips name={name} legend={legend} options={choices}>
      {shown.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {shown.map((choice) => (
            <TextField key={choice.value} name={`${details}.${choice.value}`} label={`تفاصيل: ${choice.label}`} hint={`اختياري، حتى ${DETAILS_MAX} حرف.`} />
          ))}
        </div>
      )}
    </CheckboxChips>
  )
}

export function DuringFields({ lookups }: { lookups: Lookups }) {
  const { control } = useFormContext<InfusionFormValues>()
  const [completed, reaction, stopped] = useWatch({ control, name: ['dose_completed', 'had_reaction', 'was_stopped'] })
  const shown = visibility({ timing: '', dose_completed: completed, had_reaction: reaction, was_stopped: stopped, post_infusion_effects: '', next_dose_decision: '' })
  return (
    <div className="space-y-4">
      <div className={grid}>
        <RadioChips name="dose_completed" legend="اكتملت الجرعة" options={TRI} />
        {shown.incomplete && <SelectField name="incomplete_reason" label="سبب عدم الاكتمال" options={options(lookups, 'incomplete_reason')} placeholder="لم يُسجّل" />}
      </div>
      <RadioChips name="had_reaction" legend="حدث تفاعل أثناء التسريب" options={TRI} />
      {shown.reaction && (
        <div className="space-y-4 rounded-xl p-4 ring-1 ring-navy-800/[0.08]">
          <RadioChips name="reaction_severity" legend="شدة التفاعل (كما قدّرها الفريق)" options={withNone(options(lookups, 'severity'))} />
          <CodedList name="reactions" details="reaction_details" legend="نوع التفاعل" choices={options(lookups, 'infusion_reaction')} />
          <CheckboxChips name="actions" legend="الإجراءات المتخذة" options={options(lookups, 'reaction_action')} />
          <div className={grid}>
            <RadioChips name="was_stopped" legend="أُوقف التسريب" options={TRI} />
            {shown.resumed && <RadioChips name="was_resumed" legend="استُؤنف التسريب" options={TRI} />}
          </div>
        </div>
      )}
    </div>
  )
}

export function AfterFields() {
  const { control } = useFormContext<InfusionFormValues>()
  const effects = useWatch({ control, name: 'post_infusion_effects' })
  return (
    <div className="space-y-4">
      <RadioChips name="post_infusion_effects" legend="آثار بعد التسريب" options={TRI} />
      {effects === 'true' && <TextField name="post_infusion_effects_details" label="تفاصيل الآثار" multiline hint={`اختياري، حتى ${EFFECTS_MAX} حرف.`} />}
    </div>
  )
}

export function DecisionFields({ lookups }: { lookups: Lookups }) {
  const { control, setValue, getValues } = useFormContext<InfusionFormValues>()
  const decision = useWatch({ control, name: 'next_dose_decision' })
  const shown = visibility({ timing: '', dose_completed: '', had_reaction: '', was_stopped: '', post_infusion_effects: '', next_dose_decision: decision })
  // وقت بلا تاريخ لا معنى له: يُمحى الوقت إن مُحي التاريخ، فلا يبقى خطأ «أدخل التاريخ» لحقل فارغ
  const date = useWatch({ control, name: 'next_date' })
  useEffect(() => {
    if (date === '' && getValues('next_time') !== '') setValue('next_time', '', { shouldDirty: true })
  }, [date, getValues, setValue])
  return (
    <div className="space-y-4">
      <RadioChips name="next_dose_decision" legend="قرار الجرعة القادمة" options={withNone(options(lookups, 'next_dose_decision'))} />
      {shown.reason && <TextField name="postpone_stop_reason" label={decision === 'stop' ? 'سبب الإيقاف' : 'سبب التأجيل'} hint={`اختياري، حتى ${DETAILS_MAX} حرف.`} />}
      {shown.next ? (
        <div className="space-y-2">
          <div className={grid}>
            <TextField name="next_date" label="تاريخ موعد التسريب القادم" type="date" />
            <TextField name="next_time" label="الوقت" type="time" />
          </div>
          <p className="flex items-start gap-1.5 text-xs text-navy-800/60">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            يُحجز موعد تسريب بالتاريخ الذي تدخله، ولا يُحسب تلقائياً. اتركه فارغاً إن لم يُحدَّد بعد.
          </p>
        </div>
      ) : (
        <p className="rounded-xl bg-mist-50 px-3 py-2.5 text-sm text-navy-800/70">لا يُحجز موعد قادم مع قرار الإيقاف. قرار الجلسة لا يوقف العلاج نفسه؛ إيقافه من صفحة العلاج.</p>
      )}
    </div>
  )
}

export function NotesField() {
  const { control } = useFormContext<InfusionFormValues>()
  const notes = useWatch({ control, name: 'notes' }) ?? ''
  const length = notes.trim().length
  return (
    <div>
      <TextField name="notes" label="ملاحظات الجلسة" multiline />
      <p aria-live="polite" className={`mt-1 text-xs tabular-nums ${length > NOTES_MAX ? 'font-semibold text-crimson-600' : 'text-navy-800/55'}`}>
        {length} / {NOTES_MAX}
      </p>
    </div>
  )
}
