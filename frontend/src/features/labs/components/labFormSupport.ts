import type { UseFormReturn } from 'react-hook-form'
import { toast } from 'sonner'
import type { ApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { formatDay } from '../../appointments/dates'
import type { InfusionListRow } from '../../infusions/api'
import type { Treatment } from '../../treatments/api'
import { asciiDigits, fieldLabel, formPathForServerKey, NOT_DONE, QUALITATIVE_LABELS, type LabBody, type LabFormValues, type LabTestDef } from '../labValues'

export type Banner = { kind: 'error'; title: string; message?: string; final?: boolean }
export type LinkChoice = { id: number; label: string; date: string | null; deleted: boolean }

type SavedTreatment = { id: number; medication_name?: string | null; start_date?: string | null; line_number?: number | null; deleted?: boolean }
type SavedInfusion = { id: number; infusion_date?: string | null; cycle_number?: number | null; deleted?: boolean }

/**
 * علاجات المريض للربط قبل العلاج: غير المحذوفة. العلاج المحفوظ للتحليل يبقى خياراً بمعرّفه ولو غاب عن القائمة
 * (لم تصل، أو فشل تحميلها، أو رُفضت قراءتها). «محذوف» من saved.deleted القادمة من الخادم وحدها، لا من غيابه عن القائمة
 */
export function treatmentChoices(list: readonly Treatment[] | undefined, saved: SavedTreatment | null | undefined): LinkChoice[] {
  const rows: LinkChoice[] = (list ?? []).map((row) => ({
    id: row.id,
    date: row.start_date ?? null,
    deleted: false,
    label: [row.medication_name, row.start_date ? `بدأ ${formatDay(row.start_date, { weekday: false })}` : 'بلا تاريخ بدء', row.line_number != null ? `الخط ${row.line_number}` : null, row.is_current ? 'حالي' : 'موقوف']
      .filter(Boolean)
      .join(' · '),
  }))
  if (saved && !rows.some((row) => row.id === saved.id)) {
    const deleted = saved.deleted === true
    const label = [saved.medication_name ?? 'علاج', saved.start_date ? `بدأ ${formatDay(saved.start_date, { weekday: false })}` : null, saved.line_number != null ? `الخط ${saved.line_number}` : null, deleted ? 'محذوف من السجل' : null]
    rows.push({ id: saved.id, date: saved.start_date ?? null, deleted, label: label.filter(Boolean).join(' · ') })
  }
  return rows
}

/** جلسات التسريب للربط: غير المحذوفة، والمحفوظة للتحليل تبقى خياراً، و«محذوفة» من saved.deleted وحدها */
export function infusionChoices(list: readonly InfusionListRow[] | undefined, saved: SavedInfusion | null | undefined): LinkChoice[] {
  const rows: LinkChoice[] = (list ?? []).map((row) => ({
    id: row.id,
    date: row.infusion_date,
    deleted: false,
    label: [`جلسة ${formatDay(row.infusion_date, { weekday: false })}`, row.cycle_number != null ? `الدورة ${row.cycle_number}` : null, row.dose_mg != null ? `${row.dose_mg} mg` : null].filter(Boolean).join(' · '),
  }))
  if (saved && !rows.some((row) => row.id === saved.id)) {
    const deleted = saved.deleted === true
    const label = [`جلسة ${saved.infusion_date ? formatDay(saved.infusion_date, { weekday: false }) : ''}`.trim(), saved.cycle_number != null ? `الدورة ${saved.cycle_number}` : null, deleted ? 'محذوفة من السجل' : null]
    rows.push({ id: saved.id, date: saved.infusion_date ?? null, deleted, label: label.filter(Boolean).join(' · ') })
  }
  return rows
}

/**
 * أخطاء الكتابة المشتركة: 422 على الحقول (results.2.value → التحليل المرسل في الموضع 2)، و401 و403 و404.
 * لا يُعرض مفتاح خام ولا رسالة تقنية. يعيد التنبيه أو null لغيرها.
 */
export function handleLabWriteError(
  apiError: ApiError,
  body: Readonly<LabBody> | null,
  form: UseFormReturn<LabFormValues>,
  tests: readonly LabTestDef[],
  reveal: (paths: string[]) => void,
  setGeneralErrors: (messages: string[]) => void,
): Banner | null {
  if (apiError.kind === 'validation') {
    const paths: string[] = []
    const general: string[] = []
    for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
      const path = formPathForServerKey(key, body)
      const message = localizeServerMessage(messages[0] ?? '', key, path ? fieldLabel(path, tests) : null)
      if (path === 'results') general.push(message)
      else if (path) {
        form.setError(path as keyof LabFormValues, { type: 'server', message })
        paths.push(path)
      } else if (key === 'revision') general.push('تعذّر التحقق من نسخة التحليل. أعد فتحه ثم احفظ.')
      else general.push(key === 'idempotency_key' ? 'تعارضت محاولة الحفظ مع محاولة سابقة. أعد الحفظ.' : message)
    }
    setGeneralErrors(general)
    reveal(paths.length ? paths : ['panel_date'])
    return { kind: 'error', title: 'لم يُحفظ التحليل. راجع الحقول المعلّمة، وبقية البيانات كما هي في النموذج.' }
  }
  if (apiError.kind === 'unauthenticated') {
    toast.error('انتهت الجلسة ولم يُحفظ التحليل. سجّل الدخول ثم أعد المحاولة.')
    return { kind: 'error', title: 'انتهت جلسة الدخول ولم يُحفظ التحليل.' }
  }
  if (apiError.kind === 'forbidden') return { kind: 'error', final: true, title: 'لم يُحفظ التحليل: حسابك لا يملك صلاحية إدارة التحاليل.' }
  if (apiError.kind === 'conflict' && apiError.reason === 'deleted')
    return { kind: 'error', title: 'تبيّن أن هذه المحاولة حفظت التحليل، ثم حُذف بعد ذلك، فلم يُحفظ من جديد.', message: 'بياناتك ما زالت في النموذج. احفظها مجدداً إن كانت مطلوبة.' }
  if (apiError.status === 404) return { kind: 'error', final: true, title: 'لم يعد السجل موجوداً (ربما حُذف)، فلم يُحفظ شيء.' }
  return null
}

/** وصف وحدة دمج للمراجعة، كما سُجّلت وبوحدتها */
export function describeLabUnit(
  key: string,
  value: unknown,
  tests: readonly LabTestDef[],
  contextLabel: (code: string) => string,
  links: { treatments: readonly LinkChoice[]; infusions: readonly LinkChoice[] },
): string {
  if (key.startsWith('result.')) {
    const code = key.slice('result.'.length)
    const raw = typeof value === 'string' ? value : ''
    if (raw === '') return 'لم يُسجّل (فارغ)'
    const def = tests.find((test) => test.code === code)
    if (def?.result_type === 'numeric' && raw !== NOT_DONE) return `${asciiDigits(raw)}${def.unit ? ` ${def.unit}` : ''}`
    return QUALITATIVE_LABELS[raw] ?? raw
  }
  const unit = (value ?? {}) as Record<string, string>
  switch (key) {
    case 'panel_date':
      return typeof value === 'string' && value ? formatDay(value) : 'لم يُسجّل'
    case 'link': {
      const context = unit.context ? contextLabel(unit.context) : 'بلا سياق'
      const treatment = unit.treatment_id ? links.treatments.find((row) => String(row.id) === unit.treatment_id)?.label : null
      const infusion = unit.infusion_id ? links.infusions.find((row) => String(row.id) === unit.infusion_id)?.label : null
      return [context, treatment, infusion].filter(Boolean).join(' · ')
    }
    case 'infection':
      return unit.recent_infection === 'true' ? `نعم${unit.details ? ` · ${unit.details}` : ''}` : unit.recent_infection === 'false' ? 'لا' : 'لم يُسجّل'
    default: {
      const text = typeof value === 'string' ? value : ''
      if (text === '') return 'لم يُسجّل'
      return text.length > 80 ? `${text.slice(0, 80)}…` : text
    }
  }
}
