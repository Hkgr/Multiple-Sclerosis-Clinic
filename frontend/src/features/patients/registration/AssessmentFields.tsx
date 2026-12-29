import { useWatch } from 'react-hook-form'
import { CheckboxField, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { EDSS_VALUES, FS_SCORES, POWER_SCORES } from './assessmentValues'

/*
 * حقول التقييم العصبي (1.5)، مشتركة بين التقييم المستقل (AssessmentForm) والتقييم داخل الزيارة.
 * prefix مسار القيم في النموذج: '' للتقييم المستقل، و'assessment.' للزيارة.
 * كل جزء يُرسم داخل شبكة الحقول التي تضعه فيها الصفحة.
 */

type Options = (category: string) => Option[]
type PartProps = { prefix?: string }

export const assessmentGrid = 'grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4'
export const assessmentSubheading = 'col-span-full mt-2 border-t border-navy-800/[0.06] pt-5 text-sm font-semibold first:mt-0 first:border-0 first:pt-0'

const scoreOptions = (max: number): Option[] => Array.from({ length: max + 1 }, (_, value) => ({ value: String(value), label: String(value) }))
const edssOptions: Option[] = EDSS_VALUES.map((value) => ({ value, label: value === '0' ? '0' : Number(value).toFixed(1) }))

export function FsScoreFields({ prefix = '' }: PartProps) {
  return (
    <>
      <p className={assessmentSubheading}>درجات المنظومات الوظيفية (Kurtzke FS)</p>
      {FS_SCORES.map((score) => (
        <SelectField key={score.name} name={`${prefix}${score.name}`} label={`${score.label} (0–${score.max})`} options={scoreOptions(score.max)} ltrOptions />
      ))}
    </>
  )
}

export function EdssField({ prefix = '' }: PartProps) {
  return <RadioChips className="col-span-full" name={`${prefix}edss`} legend="EDSS (درجة واحدة، يحددها الفاحص)" options={edssOptions} allowClear ltrLabels />
}

export function WalkingFields({ prefix = '', options }: PartProps & { options: Options }) {
  return (
    <>
      <TextField name={`${prefix}walking_distance_m`} label="أقصى مسافة مشي بلا راحة أو مساعدة" ltr inputMode="numeric" unit="م" />
      <SelectField className="sm:col-span-1 lg:col-span-3" name={`${prefix}walking_aid`} label="وسيلة المساعدة" options={options('walking_aid')} />
    </>
  )
}

export function PowerFields({ prefix = '' }: PartProps) {
  return (
    <>
      {POWER_SCORES.map((score) => (
        <SelectField key={score.name} name={`${prefix}${score.name}`} label={`القوة: ${score.label} (من 5)`} options={scoreOptions(5)} ltrOptions />
      ))}
    </>
  )
}

export function VisionFields({ prefix = '', options }: PartProps & { options: Options }) {
  return (
    <>
      <TextField name={`${prefix}visual_acuity_right`} label="حدة البصر يمين (عشري)" ltr inputMode="decimal" hint="1.0 تعادل 6/6" />
      <TextField name={`${prefix}visual_acuity_left`} label="حدة البصر يسار (عشري)" ltr inputMode="decimal" />
      <SelectField name={`${prefix}color_vision_right`} label="رؤية الألوان يمين" options={options('color_vision')} />
      <SelectField name={`${prefix}color_vision_left`} label="رؤية الألوان يسار" options={options('color_vision')} />
      <RadioChips
        name={`${prefix}rapd`}
        legend="RAPD"
        options={[
          { value: 'yes', label: 'نعم' },
          { value: 'no', label: 'لا' },
        ]}
        allowClear
      />
    </>
  )
}

/** T25FW: «غير قادر» يستبعد الخطوات والأزمنة. ثم SDMT وPHQ-9 */
export function T25fwAndScales({ prefix = '', options }: PartProps & { options: Options }) {
  const unable = useWatch({ name: `${prefix}t25fw_unable` }) === true
  return (
    <>
      <div className="col-span-full">
        <CheckboxField name={`${prefix}t25fw_unable`} label="غير قادر على إجراء T25FW" hint="يُسجَّل كنتيجة، ولا تُرسل الخطوات والأزمنة معه." />
      </div>
      {!unable && (
        <>
          <TextField name={`${prefix}t25fw_steps`} label="عدد الخطوات" ltr inputMode="numeric" />
          <TextField name={`${prefix}t25fw_trial1_sec`} label="المحاولة 1" ltr inputMode="decimal" unit="ث" />
          <TextField name={`${prefix}t25fw_trial2_sec`} label="المحاولة 2" ltr inputMode="decimal" unit="ث" />
          <span className="hidden lg:block" aria-hidden="true" />
        </>
      )}
      <TextField name={`${prefix}sdmt_correct`} label="SDMT (إجابات صحيحة)" ltr inputMode="numeric" />
      <SelectField className="lg:col-span-2" name={`${prefix}phq9_severity`} label="PHQ-9: شدة الأعراض (إن أُجري)" options={options('phq9_severity')} ltrOptions />
    </>
  )
}
