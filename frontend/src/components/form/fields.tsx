import { useId, type ReactNode } from 'react'
import { ChevronDown, CircleAlert } from 'lucide-react'
import { useFormContext, type FieldValues } from 'react-hook-form'
import { inputClass } from './formUtils'
import { useFieldError } from './useFieldError'

/*
 * حقول النماذج: تسمية ظاهرة، وخطأ مربوط بـ aria-describedby، و aria-invalid للتركيز على أول خطأ.
 * القيم الرقمية والهواتف والمختصرات تُكتب LTR داخل صفحة RTL.
 */

export type Option = { value: string; label: string }

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-crimson-600">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  )
}

function Label({ htmlFor, children, required }: { htmlFor?: string; children: ReactNode; required?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-navy-800/85">
      {children}
      {/* النجمة بصرية فقط؛ الحقل نفسه يحمل aria-required */}
      {required && (
        <span aria-hidden="true" className="ms-1 text-crimson-500">
          *
        </span>
      )}
    </label>
  )
}

type TextFieldProps = {
  name: string
  label: string
  required?: boolean
  hint?: string
  /** LTR للأرقام والهواتف والرموز */
  ltr?: boolean
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel'
  type?: 'text' | 'date' | 'month' | 'time'
  min?: string
  max?: string
  autoComplete?: string
  placeholder?: string
  className?: string
  /** وحدة تظهر بجانب الحقل، مثل «سم» */
  unit?: string
  multiline?: boolean
  disabled?: boolean
}

export function TextField({
  name,
  label,
  required,
  hint,
  ltr,
  inputMode,
  type = 'text',
  min,
  max,
  autoComplete = 'off',
  placeholder,
  className = '',
  unit,
  multiline,
  disabled,
}: TextFieldProps) {
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError(name)
  const id = useId()
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined
  const common = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
    'aria-required': required || undefined,
    disabled,
    ...register(name),
  }

  return (
    <div className={className}>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      {multiline ? (
        <textarea {...common} rows={3} placeholder={placeholder} className={`${inputClass} min-h-24 py-2.5 leading-relaxed`} />
      ) : (
        <div className="relative">
          <input
            {...common}
            type={type}
            dir={ltr || type !== 'text' ? 'ltr' : undefined}
            inputMode={inputMode}
            min={min}
            max={max}
            autoComplete={autoComplete}
            spellCheck={ltr ? false : undefined}
            placeholder={placeholder}
            className={`${inputClass} ${ltr || type !== 'text' ? 'text-left tabular-nums' : ''} ${unit ? 'pe-12' : ''}`}
          />
          {unit && (
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-xs text-navy-800/50">
              {unit}
            </span>
          )}
        </div>
      )}
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs leading-relaxed text-navy-800/55">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}

type SelectFieldProps = {
  name: string
  label: string
  options: Option[]
  required?: boolean
  placeholder?: string
  hint?: string
  className?: string
  ltrOptions?: boolean
}

export function SelectField({ name, label, options, required, placeholder = 'غير محدد', hint, className = '', ltrOptions }: SelectFieldProps) {
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError(name)
  const id = useId()
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined

  return (
    <div className={className}>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          {...register(name)}
          className={`${inputClass} appearance-none pe-9 ${ltrOptions ? 'tabular-nums' : ''}`}
        >
          <option value="">{placeholder}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-navy-800/45" />
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-navy-800/55">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}

const chipClass =
  'relative inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-3 py-2 text-sm text-navy-800/85 transition-colors select-none hover:border-navy-800/30 has-checked:border-myelin-500 has-checked:bg-myelin-500/[0.08] has-checked:font-semibold has-checked:text-myelin-600 has-focus-visible:outline-3 has-focus-visible:outline-myelin-500/40 has-disabled:cursor-not-allowed has-disabled:opacity-50'

type ChoiceProps = {
  name: string
  legend: string
  options: Option[]
  required?: boolean
  hint?: string
  className?: string
  /** خيار صريح لـ «غير محدد» حتى يمكن التراجع عن الاختيار */
  allowClear?: boolean
  ltrLabels?: boolean
}

/** اختيار مفرد ظاهر (أسرع من القائمة المنسدلة للخيارات القليلة) */
export function RadioChips({ name, legend, options, required, hint, className = '', allowClear, ltrLabels }: ChoiceProps) {
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError(name)
  const id = useId()
  const all = allowClear ? [{ value: '', label: 'غير محدد' }, ...options] : options

  return (
    <fieldset
      role="radiogroup"
      className={className}
      aria-required={required || undefined}
      aria-invalid={error ? true : undefined}
      aria-describedby={[hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined}
    >
      <legend className="mb-1.5 text-sm font-medium text-navy-800/85">
        {legend}
        {required && (
          <span aria-hidden="true" className="ms-1 text-crimson-500">
            *
          </span>
        )}
      </legend>
      <div className="flex flex-wrap gap-2">
        {all.map((option) => (
          <label key={option.value} className={`${chipClass} ${option.value === '' ? 'text-navy-800/55' : ''}`}>
            <input
              type="radio"
              value={option.value}
              aria-invalid={error ? true : undefined}
              {...register(name)}
              className="size-4 accent-myelin-500"
            />
            <span dir={ltrLabels && option.value ? 'ltr' : undefined}>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-navy-800/55">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </fieldset>
  )
}

/** اختيار متعدد: القيمة مصفوفة أكواد بلا تكرار */
export function CheckboxChips({ name, legend, options, hint, className = '', ltrLabels, children }: Omit<ChoiceProps, 'allowClear' | 'required'> & { children?: ReactNode }) {
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError(name)
  const id = useId()

  return (
    <fieldset
      className={className}
      aria-invalid={error ? true : undefined}
      aria-describedby={[hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined}
    >
      <legend className="mb-1.5 text-sm font-medium text-navy-800/85">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className={chipClass}>
            <input type="checkbox" value={option.value} aria-invalid={error ? true : undefined} {...register(name)} className="size-4 accent-myelin-500" />
            <span dir={ltrLabels ? 'auto' : undefined}>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-navy-800/55">
          {hint}
        </p>
      )}
      {children}
      <FieldError id={`${id}-error`} message={error} />
    </fieldset>
  )
}

/** مربع اختيار مفرد صريح، مثل «لا توجد حساسية دوائية معروفة» */
export function CheckboxField({ name, label, hint, disabled }: { name: string; label: string; hint?: string; disabled?: boolean }) {
  const { register } = useFormContext<FieldValues>()
  const error = useFieldError(name)
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-navy-800/85">
        <input
          id={id}
          type="checkbox"
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined}
          {...register(name)}
          className="size-5 rounded accent-myelin-500"
        />
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-navy-800/55">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  )
}
