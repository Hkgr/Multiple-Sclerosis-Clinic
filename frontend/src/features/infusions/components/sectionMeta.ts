import type { Option } from '../../../components/form/fields'
import type { Lookups } from '../../lookups/api'
import { lookupOptions } from '../../lookups/hooks'
import { NOTES_MAX, type SectionId } from '../infusionValues'

/*
 * أقسام نموذج الجلسة (3.3) من 01 إلى 09 وخياراتها المشتركة. الخيارات كلها من /lookups.
 */

export type InfusionSectionInfo = { id: SectionId; number: string; title: string; description: string; required?: boolean }

export const INFUSION_SECTIONS: InfusionSectionInfo[] = [
  { id: 'session', number: '01', title: 'بيانات الجلسة', description: 'العلاج والتاريخ والدورة والجرعة والتوقيت.', required: true },
  { id: 'before', number: '02', title: 'الحالة قبل التسريب', description: 'كما قيّمها الفريق اليوم، مع سياق للقراءة فقط.' },
  { id: 'assessment', number: '03', title: 'التقييم العصبي', description: 'EDSS يوم الجلسة إن قيس. لا يُنسخ من تقييم سابق.' },
  { id: 'labs', number: '04', title: 'تحاليل يوم التسريب', description: 'WBC وALC وANC، تُحفظ في سجل التحاليل.' },
  { id: 'premeds', number: '05', title: 'الأدوية المسبقة', description: 'ما أُعطي قبل التسريب.' },
  { id: 'during', number: '06', title: 'أثناء التسريب', description: 'اكتمال الجرعة، والتفاعلات وإجراءاتها.' },
  { id: 'after', number: '07', title: 'بعد التسريب', description: 'آثار لوحظت بعد انتهاء التسريب.' },
  { id: 'decision', number: '08', title: 'قرار الجرعة القادمة', description: 'كما قرره الطبيب، والموعد القادم إن حُجز.' },
  { id: 'notes', number: '09', title: 'الملاحظات', description: `حتى ${NOTES_MAX} حرف.` },
]

export const sectionAnchor = (id: string) => `infusion-${id}`

/** نعم / لا / لم يُسجّل: ثلاث حالات صريحة، و«لم يُسجّل» ليست «لا» */
export const TRI: Option[] = [
  { value: 'true', label: 'نعم' },
  { value: 'false', label: 'لا' },
  { value: '', label: 'لم يُسجّل' },
]

export const options = (lookups: Lookups, category: string): Option[] => lookupOptions(lookups, category).map((option) => ({ value: option.code, label: option.label_ar }))
export const withNone = (list: Option[]): Option[] => [...list, { value: '', label: 'لم يُسجّل' }]

export type TreatmentChoice = { id: number; label: string; is_current: boolean; start_date: string | null; stop_date: string | null; stop_reason: string | null }

