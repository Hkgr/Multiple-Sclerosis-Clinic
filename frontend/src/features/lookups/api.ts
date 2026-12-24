import { z } from 'zod'
import { getParsed } from '../../lib/request'

const optionSchema = z.object({ code: z.string(), label_ar: z.string(), label_en: z.string() })

export const lookupsSchema = z.object({
  data: z.object({
    options: z.record(z.string(), z.array(optionSchema)),
  }),
})

export type LookupOption = z.infer<typeof optionSchema>
export type LookupOptions = Record<string, LookupOption[]>

export async function fetchLookups(): Promise<LookupOptions> {
  const body = await getParsed('/lookups', lookupsSchema)
  return body.data.options
}
