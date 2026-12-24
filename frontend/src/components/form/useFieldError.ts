import { get, useFormState, type FieldValues } from 'react-hook-form'

/** رسالة خطأ الحقل (بما فيها المسارات المتداخلة مثل allergies.0.allergen) */
export function useFieldError(name: string): string | undefined {
  const { errors } = useFormState<FieldValues>({ name })
  const error: unknown = get(errors, name)
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : undefined
}
