import type { Option } from '../../../components/form/fields'
import { QUALITATIVE, QUALITATIVE_LABELS, TEXT_MAX, type SectionId } from '../labValues'

/*
 * أقسام نموذج التحليل من 01 إلى 06 وخياراتها الثابتة. التحاليل نفسها وأسماؤها ووحداتها ومجموعاتها من /lookups.
 */

export type LabSectionInfo = { id: SectionId; number: string; title: string; description: string; required?: boolean }

export const LAB_SECTIONS: LabSectionInfo[] = [
  { id: 'info', number: '01', title: 'بيانات التحليل والارتباط', description: 'التاريخ والسياق، والعلاج أو جلسة التسريب المرتبطة.', required: true },
  { id: 'blood', number: '02', title: 'الدم والمناعة', description: 'أدخل ما أُجري فقط. الفارغ لا يُرسل ولا يُحفظ صفراً.' },
  { id: 'organs', number: '03', title: 'وظائف الأعضاء والفيتامينات', description: 'الكبد والكلى والفيتامينات والغدة الدرقية.' },
  { id: 'infection', number: '04', title: 'العدوى والمناعة النوعية', description: 'سلبي أو إيجابي أو «لم يُجرَ». «لم يُسجّل» لا يُرسل.' },
  { id: 'other', number: '05', title: 'العدوى الحديثة ونتائج أخرى', description: `العدوى الحديثة، وتحاليل أخرى نصاً حتى ${TEXT_MAX} حرف.` },
  { id: 'review', number: '06', title: 'التفسير والمراجعة', description: `ملاحظة الطبيب كما يكتبها، حتى ${TEXT_MAX} حرف. لا تفسير تلقائي.` },
]

export const sectionAnchor = (id: string) => `lab-${id}`

/** نعم / لا / لم يُسجّل: ثلاث حالات صريحة، و«لم يُسجّل» ليست «لا» */
export const TRI: Option[] = [
  { value: 'true', label: 'نعم' },
  { value: 'false', label: 'لا' },
  { value: '', label: 'لم يُسجّل' },
]

/** النتائج الوصفية كما يقبلها الخادم. «لم يُجرَ» قيمة محفوظة، و«لم يُسجّل» (الفارغ) لا يُرسل */
export const QUALITATIVE_OPTIONS: Option[] = QUALITATIVE.map((value) => ({ value, label: QUALITATIVE_LABELS[value] }))
