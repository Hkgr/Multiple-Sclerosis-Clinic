import type { UseFormReturn } from 'react-hook-form'
import { toast } from 'sonner'
import type { ApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { formatDay } from '../../appointments/dates'
import type { Treatment } from '../../treatments/api'
import { isRituximab } from '../../treatments/treatmentValues'
import { fieldLabel, formPathForServerKey, type InfusionBody, type InfusionFormValues } from '../infusionValues'
import type { TreatmentChoice } from './sectionMeta'

export type Banner = { kind: 'error'; title: string; message?: string; final?: boolean }

/** علاجات Rituximab للمريض، الحالي أولاً، بتسمية تميّز بينها: البدء والخط والحالة */
export function rituximabChoices(list: readonly Treatment[] | undefined, saved: { id: number; label: string } | null = null): TreatmentChoice[] {
  const rows: TreatmentChoice[] = (list ?? []).filter(isRituximab).map((row) => ({
    id: row.id,
    is_current: row.is_current,
    start_date: row.start_date ?? null,
    stop_date: row.stop_date ?? null,
    stop_reason: row.stop_reason ?? null,
    label: [
      row.medication_name,
      row.start_date ? `بدأ ${formatDay(row.start_date, { weekday: false })}` : 'بلا تاريخ بدء',
      row.line_number != null ? `الخط ${row.line_number}` : null,
      row.is_current ? 'حالي' : row.stop_date ? `موقوف ${formatDay(row.stop_date, { weekday: false })}` : 'موقوف',
    ]
      .filter(Boolean)
      .join(' · '),
  }))
  // العلاج المحفوظ للجلسة يبقى ظاهراً ولو لم يعد في القائمة (حُذف بعد ذلك)
  if (saved && !rows.some((row) => row.id === saved.id)) rows.push({ id: saved.id, label: saved.label, is_current: false, start_date: null, stop_date: null, stop_reason: null })
  return rows
}

/** رسائل 409 الخاصة بموعد الجلسة الجديدة. لا يُحفظ شيء في أي منها */
export function appointmentConflict(reason: string | null): string | null {
  if (reason === 'appointment_changed') return 'تغيّر موعد التسريب من محطة أخرى بعد أن فتحت النموذج، فلم يُحفظ شيء. عُرضت آخر حالة للموعد: راجعه واختر من جديد ثم احفظ.'
  if (reason === 'appointment_done') return 'سُجّلت جلسة أو زيارة لهذا الموعد من محطة أخرى، فلم يُحفظ شيء. راجع جلسات المريض قبل الحفظ حتى لا تتكرر الجلسة.'
  if (reason === 'appointment_unavailable') return 'لم يعد هذا الموعد مفتوحاً (أُلغي أو سُجّل عدم الحضور)، فلم يُحفظ شيء. اختر موعداً آخر أو «جلسة مستقلة».'
  return null
}

/**
 * أخطاء الكتابة المشتركة: 422 على الحقول (بمفتاحها في الجسم المرسل: lab_results.0 → التحليل نفسه)، و401 و403 و404.
 * يعيد التنبيه أو null لغيرها.
 */
export function handleWriteError(
  apiError: ApiError,
  body: Readonly<InfusionBody> | null,
  form: UseFormReturn<InfusionFormValues>,
  reveal: (paths: string[]) => void,
  setGeneralErrors: (messages: string[]) => void,
): Banner | null {
  if (apiError.kind === 'validation') {
    const paths: string[] = []
    const general: string[] = []
    for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
      const path = formPathForServerKey(key, body)
      const message = localizeServerMessage(messages[0] ?? '', key, path ? fieldLabel(path) : null)
      if (path) {
        form.setError(path as keyof InfusionFormValues, { type: 'server', message })
        paths.push(path)
      } else general.push(key === 'idempotency_key' ? 'تعارضت محاولة الحفظ مع محاولة سابقة. أعد الحفظ.' : message)
    }
    setGeneralErrors(general)
    reveal(paths.length ? paths : ['treatment_id'])
    return { kind: 'error', title: 'لم تُحفظ الجلسة. راجع الحقول المعلّمة، وبقية البيانات كما هي في النموذج.' }
  }
  if (apiError.kind === 'unauthenticated') {
    toast.error('انتهت الجلسة ولم تُحفظ جلسة التسريب. سجّل الدخول ثم أعد المحاولة.')
    return { kind: 'error', title: 'انتهت جلسة الدخول ولم تُحفظ جلسة التسريب.' }
  }
  if (apiError.kind === 'forbidden') return { kind: 'error', final: true, title: 'لم تُحفظ الجلسة: حسابك لا يملك صلاحية تسجيل جلسات التسريب.' }
  if (apiError.kind === 'conflict' && apiError.reason === 'deleted')
    return { kind: 'error', title: 'تبيّن أن هذه المحاولة حفظت الجلسة، ثم حُذفت بعد ذلك، فلم تُحفظ من جديد.', message: 'بياناتك ما زالت في النموذج. احفظها مجدداً إن كانت مطلوبة.' }
  if (apiError.status === 404) return { kind: 'error', final: true, title: 'لم يعد السجل موجوداً (ربما حُذف)، فلم يُحفظ شيء.' }
  return null
}

/** وصف وحدة دمج للمراجعة بأسمائها العربية، كما سُجّلت */
export function describeUnit(key: string, value: unknown, label: (category: string, code: string | null | undefined) => string | null, treatments: readonly TreatmentChoice[]): string {
  const yes = (tri: unknown) => (tri === 'true' ? 'نعم' : tri === 'false' ? 'لا' : 'لم يُسجّل')
  const code = (category: string, raw: unknown) => (typeof raw === 'string' && raw !== '' ? (label(category, raw) ?? raw) : 'لم يُسجّل')
  const unit = (value ?? {}) as Record<string, unknown>
  const list = (category: string, rows: unknown) =>
    Array.isArray(rows) && rows.length
      ? rows.map((row) => (typeof row === 'string' ? code(category, row) : `${code(category, (row as { code: string }).code)}${(row as { details: string }).details ? ` (${(row as { details: string }).details})` : ''}`)).join('، ')
      : 'لا شيء'
  switch (key) {
    case 'session':
      return `${treatments.find((row) => String(row.id) === unit.treatment_id)?.label ?? 'علاج غير محدد'} · ${unit.infusion_date ? formatDay(String(unit.infusion_date)) : '—'}`
    case 'dose':
      return [
        unit.cycle_number ? `الدورة ${String(unit.cycle_number)}` : 'الدورة لم تُسجّل',
        unit.dose_mg ? `${String(unit.dose_mg)} mg` : 'الجرعة لم تُسجّل',
        code('infusion_timing', unit.timing),
        unit.delay_days ? `تأخير ${String(unit.delay_days)} يوم` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    case 'premedications':
      return list('premedication', value)
    case 'completion':
      return unit.dose_completed === 'false' ? `لا · ${code('incomplete_reason', unit.incomplete_reason)}` : yes(unit.dose_completed)
    case 'reaction':
      return unit.had_reaction === 'true'
        ? `نعم · ${code('severity', unit.reaction_severity)} · ${list('infusion_reaction', unit.reactions)} · الإجراءات: ${list('reaction_action', unit.actions)}`
        : yes(unit.had_reaction)
    case 'stop':
      return unit.was_stopped === 'true' ? `أُوقف · الاستئناف: ${yes(unit.was_resumed)}` : yes(unit.was_stopped)
    case 'effects':
      return unit.post_infusion_effects === 'true' ? `نعم${unit.details ? ` · ${String(unit.details)}` : ''}` : yes(unit.post_infusion_effects)
    case 'decision':
      return [
        code('next_dose_decision', unit.next_dose_decision),
        unit.postpone_stop_reason ? String(unit.postpone_stop_reason) : null,
        unit.next_date ? `الموعد القادم ${formatDay(String(unit.next_date))}${unit.next_time ? ` ${String(unit.next_time)}` : ''}` : 'بلا موعد قادم',
      ]
        .filter(Boolean)
        .join(' · ')
    case 'clinical_response':
      return code('clinical_response', value)
    case 'new_mri_activity':
      return code('no_yes_unavailable', value)
    case 'infection_screen':
      return code('infection_screen', value)
    case 'disease_activity_since_last':
    case 'relapse_since_last':
    case 'recent_infection':
      return yes(value)
    default: {
      const text = typeof value === 'string' ? value : ''
      if (text === '') return 'لم يُسجّل'
      return text.length > 80 ? `${text.slice(0, 80)}…` : text
    }
  }
}
