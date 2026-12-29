import { useId, type ReactNode } from 'react'
import { inputClass } from '../../../components/form/formUtils'
import type { Lookups } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { NOTES_MAX, OTHER_DETAIL_HINT, type StopValues } from '../treatmentValues'

type Props = {
  values: StopValues
  errors: Partial<Record<keyof StopValues, string>>
  onChange: (key: keyof StopValues, value: string) => void
  lookups: Lookups
  startDate: string | null
  today: string
  disabled: boolean
}

/** حقول الإيقاف: التاريخ والسبب صريحان (لا قيمة افتراضية)، ونوع التبديل اختياري، والملاحظات. في نافذة الإيقاف وفي خطوة التبديل الأولى */
export function StopFields({ values, errors, onChange, lookups, startDate, today, disabled }: Props) {
  const id = useId()
  const otherReason = values.stop_reason === 'other'
  const describedBy = (key: keyof StopValues) =>
    [errors[key] ? `${id}-${key}-error` : '', key === 'stop_reason' && otherReason ? `${id}-stop_reason-hint` : ''].filter(Boolean).join(' ') || undefined
  const field = (key: keyof StopValues, label: string, control: ReactNode, required = false) => (
    <div>
      <label htmlFor={`${id}-${key}`} className="mb-1 block text-sm font-medium text-navy-800/85">
        {label}
        {required && (
          <span aria-hidden="true" className="ms-1 text-crimson-500">
            *
          </span>
        )}
      </label>
      {control}
      {key === 'stop_reason' && otherReason && (
        <p id={`${id}-stop_reason-hint`} className="mt-1 text-xs text-navy-800/60">
          {OTHER_DETAIL_HINT}
        </p>
      )}
      {errors[key] && (
        <p id={`${id}-${key}-error`} className="mt-1 text-xs text-crimson-600">
          {errors[key]}
        </p>
      )}
    </div>
  )
  const select = (key: 'stop_reason' | 'switch_type', placeholder: string, required: boolean) => (
    <select
      id={`${id}-${key}`}
      name={key}
      value={values[key]}
      onChange={(event) => onChange(key, event.target.value)}
      aria-required={required || undefined}
      aria-invalid={errors[key] ? true : undefined}
      aria-describedby={describedBy(key)}
      className={inputClass}
    >
      <option value="">{placeholder}</option>
      {lookupOptions(lookups, key).map((option) => (
        <option key={option.code} value={option.code}>
          {option.label_ar}
        </option>
      ))}
    </select>
  )

  return (
    <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
      <legend className="sr-only">معلومات الإيقاف</legend>
      {field(
        'stop_date',
        'تاريخ الإيقاف',
        <input
          id={`${id}-stop_date`}
          name="stop_date"
          type="date"
          dir="ltr"
          max={today}
          min={startDate ?? undefined}
          value={values.stop_date}
          onChange={(event) => onChange('stop_date', event.target.value)}
          aria-required="true"
          aria-invalid={errors.stop_date ? true : undefined}
          aria-describedby={describedBy('stop_date')}
          className={`${inputClass} text-left tabular-nums`}
        />,
        true,
      )}
      {field('stop_reason', 'سبب الإيقاف', select('stop_reason', 'اختر السبب', true), true)}
      {field('switch_type', 'نوع التبديل (إن انطبق)', select('switch_type', 'غير محدد', false))}
      <div className="sm:col-span-2">
        {field(
          'notes',
          'الملاحظات الطبية',
          <>
            <textarea
              id={`${id}-notes`}
              name="notes"
              rows={3}
              value={values.notes}
              onChange={(event) => onChange('notes', event.target.value)}
              aria-invalid={errors.notes ? true : undefined}
              aria-describedby={describedBy('notes')}
              className={`${inputClass} min-h-20 py-2 leading-relaxed`}
            />
            <p className="mt-1 text-end text-xs text-navy-800/55 tabular-nums">
              {values.notes.length} / {NOTES_MAX}
            </p>
          </>,
        )}
      </div>
    </fieldset>
  )
}
