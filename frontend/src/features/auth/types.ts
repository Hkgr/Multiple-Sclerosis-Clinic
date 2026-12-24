import { z } from 'zod'

/** الصلاحيات المعرّفة حالياً في backend/app/Enums/Permission.php */
export const PERMISSIONS = [
  'users.manage',
  'audit.view',
  'patients.view',
  'patients.manage',
  'patients.delete',
  'clinical.manage',
  'care.manage',
  'alerts.handle',
  'reports.view',
  'data.export',
  'research.view',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export const roleSchema = z.object({
  code: z.string(),
  name_ar: z.string(),
  name_en: z.string(),
})

/** شكل UserResource في Laravel */
export const authUserSchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  is_active: z.boolean(),
  role: roleSchema.nullable(),
  // قائمة مفتوحة: الخادم هو مصدر الصلاحيات، وقد يضيف صلاحيات جديدة
  permissions: z.array(z.string()),
})

export const userEnvelopeSchema = z.object({ data: authUserSchema })

export type AuthUser = z.infer<typeof authUserSchema>
export type Role = z.infer<typeof roleSchema>

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'أدخل البريد الإلكتروني.')
    .max(254, 'البريد الإلكتروني أطول من المسموح.')
    .pipe(z.email('صيغة البريد الإلكتروني غير صحيحة.')),
  password: z.string().min(1, 'أدخل كلمة المرور.'),
})

export type LoginInput = z.input<typeof loginSchema>
export type LoginCredentials = z.output<typeof loginSchema>
