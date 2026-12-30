import { z } from 'zod'
import { getParsed } from '../../lib/request'

const optionSchema = z.object({ code: z.string(), label_ar: z.string(), label_en: z.string() })
const hospitalSchema = z.object({ id: z.number(), code: z.string(), name_ar: z.string(), name_en: z.string() })
const doctorSchema = z.object({ id: z.number(), name: z.string() })
/** قواعد فحوص 1.4 كما في الخادم: النتائج الممكنة، والحقول الخاصة بالفحص، ونتائج تمنع إعادته */
const diagnosticTestRuleSchema = z.object({
  code: z.string(),
  results: z.array(z.string()),
  fields: z.array(z.string()),
  no_repeat_when: z.array(z.string()),
})
/** أدوية 3.1 كما في الخادم (جدول medications): الاسم والحالة. الدواء يُعرف بمعرّفه، و«Rituximab» و«Other» باسمهما الإنجليزي كما في Medication */
const medicationSchema = z.object({
  id: z.number(),
  name_en: z.string(),
  name_ar: z.string(),
  is_active: z.union([z.boolean(), z.number()]).transform(Boolean).default(true),
})
/** التحاليل المعتمدة ووحداتها (lab_tests)، وmax: أكبر قيمة تقبلها الوحدة (LabPanel::MAX، لكشف خطأ الوحدة لا حدّاً طبياً) */
const labTestSchema = z.object({
  id: z.number(),
  code: z.string(),
  name_ar: z.string(),
  name_en: z.string(),
  unit: z.string().nullish(),
  result_type: z.string(),
  sort_order: z.number().nullish(),
  max: z.number().nullish(),
  /** قسم التحليل في النموذج والجدول (LabTest::GROUPS): blood | organs | infection | other */
  group: z.string().nullish(),
  /** أوقفت العيادة إدخاله (LabTest::RETIRED، IgG الكلي): يُعرض المحفوظ فقط */
  retired: z.boolean().default(false),
  /** تحليل رقمي يقبل «لم يُجرَ» (LabTest::NOT_DONE، فيتامين D) */
  allows_not_done: z.boolean().default(false),
})
/** manage: صلاحية رفع كل نوع مرفق وحذفه، من الخادم (Attachment::MANAGE) */
const attachmentLimitsSchema = z.object({ max_kb: z.number(), types: z.array(z.string()), manage: z.record(z.string(), z.string()).default({}) })

export const lookupsSchema = z.object({
  data: z.object({
    options: z.record(z.string(), z.array(optionSchema)),
    // اختياريان في التحقق حتى لا تنكسر الشاشات التي تحتاج options فقط
    hospitals: z.array(hospitalSchema).default([]),
    doctors: z.array(doctorSchema).default([]),
    diagnostic_tests: z.array(diagnosticTestRuleSchema).default([]),
    medications: z.array(medicationSchema).default([]),
    lab_tests: z.array(labTestSchema).default([]),
    attachments: attachmentLimitsSchema.default({ max_kb: 0, types: [], manage: {} }),
  }),
})

export type LookupOption = z.infer<typeof optionSchema>
export type LookupOptions = Record<string, LookupOption[]>
export type Hospital = z.infer<typeof hospitalSchema>
export type Doctor = z.infer<typeof doctorSchema>
export type DiagnosticTestRule = z.infer<typeof diagnosticTestRuleSchema>
export type Medication = z.infer<typeof medicationSchema>
export type LabTest = z.infer<typeof labTestSchema>
export type AttachmentLimits = z.infer<typeof attachmentLimitsSchema>
export type Lookups = z.infer<typeof lookupsSchema>['data']

export async function fetchLookups(): Promise<Lookups> {
  const body = await getParsed('/lookups', lookupsSchema)
  return body.data
}
