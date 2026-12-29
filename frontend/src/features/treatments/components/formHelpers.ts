import type { UseFormReturn } from 'react-hook-form'
import { toast } from 'sonner'
import type { ApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { formatDay } from '../../appointments/dates'
import type { Treatment } from '../api'
import { FIELD_LABELS, formPathForServerKey, type TreatmentFormValues } from '../treatmentValues'
import type { PreviousCandidate } from './TreatmentFormSections'

/** علاجات المريض الأخرى التي تصلح «علاجاً سابقاً» لملف Rituximab، ومعها السابق المحفوظ ولو حُذف */
export function previousCandidates(list: readonly Treatment[] | undefined, selfId: number | null, saved: { id: number; name: string | null } | null): PreviousCandidate[] {
  const rows: PreviousCandidate[] = (list ?? [])
    .filter((row) => row.id !== selfId)
    .map((row) => ({ id: row.id, label: [row.medication_name, row.start_date ? `بدأ ${formatDay(row.start_date)}` : 'بلا تاريخ بدء', row.is_current ? 'حالي' : 'سابق'].join(' · ') }))
  if (saved && !rows.some((row) => row.id === saved.id)) rows.push({ id: saved.id, label: `${saved.name ?? `علاج رقم ${saved.id}`} · محذوف من السجل` })
  return rows
}

/** أخطاء الكتابة المشتركة بين الإضافة والتعديل والتبديل: 422 على الحقول، و401 و403 و404. يعيد التنبيه أو null لغيرها */
export function handleWriteError(
  apiError: ApiError,
  form: UseFormReturn<TreatmentFormValues>,
  reveal: (paths: string[]) => void,
  setGeneralErrors: (messages: string[]) => void,
): { kind: 'error'; title: string; message?: string } | null {
  if (apiError.kind === 'validation') {
    const paths: string[] = []
    const general: string[] = []
    for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
      const path = formPathForServerKey(key)
      const message = localizeServerMessage(messages[0] ?? '', key, path ? (FIELD_LABELS[path] ?? null) : null)
      if (path) {
        form.setError(path as keyof TreatmentFormValues, { type: 'server', message })
        paths.push(path)
      } else general.push(key === 'idempotency_key' ? 'تعارضت محاولة الحفظ مع محاولة سابقة. أعد الحفظ.' : message)
    }
    setGeneralErrors(general)
    reveal(paths)
    return { kind: 'error', title: 'لم يُحفظ العلاج. راجع الحقول المعلّمة، وبقية البيانات كما هي في النموذج.' }
  }
  if (apiError.kind === 'unauthenticated') {
    toast.error('انتهت الجلسة ولم يُحفظ العلاج. سجّل الدخول ثم أعد المحاولة.')
    return { kind: 'error', title: 'انتهت الجلسة ولم يُحفظ العلاج.' }
  }
  if (apiError.kind === 'forbidden') return { kind: 'error', title: 'لم يُحفظ العلاج: حسابك لا يملك صلاحية إدارة العلاجات.' }
  if (apiError.kind === 'conflict' && apiError.reason === 'deleted')
    return { kind: 'error', title: 'تبيّن أن هذه المحاولة حفظت العلاج، ثم حُذف بعد ذلك، فلم يُحفظ من جديد.', message: 'بياناتك ما زالت في النموذج. احفظها مجدداً إن كانت مطلوبة.' }
  if (apiError.status === 404) return { kind: 'error', title: 'لم يعد السجل موجوداً (ربما حُذف)، فلم يُحفظ شيء.' }
  return null
}

