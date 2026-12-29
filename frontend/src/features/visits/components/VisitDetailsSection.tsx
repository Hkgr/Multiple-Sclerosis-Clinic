import { useId } from 'react'
import { CalendarCheck2, RefreshCw, TriangleAlert } from 'lucide-react'
import { useFormContext, type FieldValues } from 'react-hook-form'
import { FieldError, RadioChips, SelectField, TextField, type Option } from '../../../components/form/fields'
import { useFieldError } from '../../../components/form/useFieldError'
import { RetryButton, Skeleton } from '../../../components/ui/PageState'
import { formatTime } from '../../../lib/format'
import type { Appointment } from '../../appointments/api'
import type { Lookups } from '../../lookups/api'
import { lookupOptions, useLookupLabel } from '../../lookups/hooks'
import { INDEPENDENT } from '../visitValues'

const chip =
  'relative flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-navy-800/15 bg-white px-3 py-2.5 text-sm text-navy-800/85 transition-colors hover:border-navy-800/30 has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.06] has-focus-visible:outline-3 has-focus-visible:outline-myelin-500/40 has-disabled:cursor-not-allowed has-disabled:opacity-50'

export type AppointmentChoiceState = {
  /** مواعيد المتابعة النشطة للمريض في تاريخ الزيارة. null: لم تُحمَّل بعد أو تعذّر تحميلها */
  candidates: Appointment[] | null
  error: string | null
  onRetry: () => void
  /** الموعد كما اختاره الطبيب (بصمته مجمّدة) */
  linked: Appointment | null
  /** آخر نسخة محفوظة من الموعد المختار إن اختلفت عما اختاره الطبيب */
  changed: Appointment | null
  onChoose: (value: string) => void
  onAdopt: () => void
}

type Props = { lookups: Lookups; today: string; doctorDefault: string; choice: AppointmentChoiceState }

export function VisitDetailsSection({ lookups, today, doctorDefault, choice }: Props) {
  const hospitals: Option[] = lookups.hospitals.map((hospital) => ({ value: String(hospital.id), label: hospital.name_ar }))
  const doctors: Option[] = lookups.doctors.map((doctor) => ({ value: String(doctor.id), label: doctor.name }))
  const types: Option[] = lookupOptions(lookups, 'visit_type').map((option) => ({ value: option.code, label: option.label_ar }))

  return (
    <div className="space-y-5">
      <AppointmentChoice choice={choice} />
      <div className="grid grid-cols-1 gap-x-5 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField name="hospital_id" label="المستشفى" options={hospitals} required placeholder="اختر المستشفى" />
        <TextField name="visit_date" label="تاريخ الزيارة" type="date" required min="1950-01-02" max={today} />
        <SelectField className="sm:col-span-2" name="doctor_id" label="الطبيب" options={doctors} placeholder={doctorDefault} hint="يُترك فارغاً ليُسجَّل باسم الطبيب الذي يحفظ الزيارة." />
        <RadioChips className="col-span-full" name="visit_type" legend="نوع الزيارة" options={types} required />
      </div>
    </div>
  )
}

function AppointmentChoice({ choice }: { choice: AppointmentChoiceState }) {
  const label = useLookupLabel()
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError('appointment')
  const id = useId()
  const field = register('appointment', { onChange: (event: { target: { value: string } }) => choice.onChoose(event.target.value) })
  const describe = (appointment: Appointment) =>
    [
      label('appointment_type', appointment.appointment_type),
      appointment.visit_type ? `زيارة ${label('visit_type', appointment.visit_type)}` : null,
      formatTime(appointment.appointment_time) ?? 'بلا وقت',
      `الحالة: ${label('appointment_status', appointment.status)}`,
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-title`}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      className="rounded-xl bg-mist-50/80 p-3 ring-1 ring-navy-800/[0.06]"
    >
      <p id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold text-navy-800">
        <CalendarCheck2 className="size-4 text-myelin-600" aria-hidden="true" />
        الموعد الذي تكمله هذه الزيارة
      </p>
      <p className="mt-0.5 text-xs leading-relaxed text-navy-800/60">
        حفظ الزيارة ينشئ زيارة طبية في ملف المريض، ويجعل الموعد المختار هنا «تم». لا يُنشأ موعد ولا يُكمَل غيره.
      </p>

      {choice.candidates === null ? (
        choice.error ? (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            <p role="alert">تعذّر تحميل مواعيد المريض. {choice.error}</p>
            <RetryButton onRetry={choice.onRetry} />
          </div>
        ) : (
          <div role="status" aria-label="جارٍ تحميل مواعيد المريض" className="mt-2">
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        )
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {choice.candidates.map((appointment) => (
            <label key={appointment.id} className={chip}>
              <input type="radio" value={String(appointment.id)} {...field} className="mt-0.5 size-4 shrink-0 accent-myelin-500" />
              <span>
                <span className="block font-semibold text-navy-800">موعد في تاريخ الزيارة</span>
                <span className="block text-xs text-navy-800/65">{describe(appointment)}</span>
              </span>
            </label>
          ))}
          <label className={chip}>
            <input type="radio" value={INDEPENDENT} {...field} className="mt-0.5 size-4 shrink-0 accent-myelin-500" />
            <span>
              <span className="block font-semibold text-navy-800">زيارة مستقلة دون موعد</span>
              <span className="block text-xs text-navy-800/65">
                {choice.candidates.length === 0 ? 'لا موعد متابعة نشط للمريض في تاريخ الزيارة.' : 'لا يتغيّر أي موعد.'}
              </span>
            </span>
          </label>
        </div>
      )}

      {choice.changed && choice.linked && (
        <div role="alert" className="mt-3 space-y-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
          <p className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              تغيّر هذا الموعد من محطة أخرى بعد أن فُتح للزيارة. كان: {describe(choice.linked)}. صار: {describe(choice.changed)}. لن تُربط الزيارة به حتى
              تعتمده كما هو الآن.
            </span>
          </p>
          <button
            type="button"
            onClick={choice.onAdopt}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-navy-800 px-3.5 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            ربط الزيارة بالموعد كما هو الآن
          </button>
        </div>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}
