import { z } from 'zod'
import { getParsed } from '../../lib/request'

const optionSchema = z.object({ code: z.string(), label_ar: z.string(), label_en: z.string() })
const hospitalSchema = z.object({ id: z.number(), code: z.string(), name_ar: z.string(), name_en: z.string() })
const doctorSchema = z.object({ id: z.number(), name: z.string() })

export const lookupsSchema = z.object({
  data: z.object({
    options: z.record(z.string(), z.array(optionSchema)),
    // اختياريان في التحقق حتى لا تنكسر الشاشات التي تحتاج options فقط
    hospitals: z.array(hospitalSchema).default([]),
    doctors: z.array(doctorSchema).default([]),
  }),
})

export type LookupOption = z.infer<typeof optionSchema>
export type LookupOptions = Record<string, LookupOption[]>
export type Hospital = z.infer<typeof hospitalSchema>
export type Doctor = z.infer<typeof doctorSchema>
export type Lookups = z.infer<typeof lookupsSchema>['data']

export async function fetchLookups(): Promise<Lookups> {
  const body = await getParsed('/lookups', lookupsSchema)
  return body.data
}
