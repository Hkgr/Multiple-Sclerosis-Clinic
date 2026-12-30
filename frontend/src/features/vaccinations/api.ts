import { z } from 'zod'
import { api } from '../../lib/api'
import { ApiError, toApiError } from '../../lib/apiError'
import { getParsed } from '../../lib/request'
import { patientKeys } from '../patients/api'
import type { VaccinesBody } from './vaccineValues'

/*
 * اللقاحات (2.2): docs/api/labs-vaccines-pregnancy.md.
 * المفتاح تحت ['patients', id]: يُمسح مع بقية بيانات المريض، ولا شيء منه يُخزَّن خارج ذاكرة الصفحة.
 */

const vaccineSchema = z.object({
  vaccine: z.string(),
  vaccine_other: z.string().nullish().transform((value) => value ?? null),
  /** تفاصيل تاريخية تُعرض للقراءة ولا تُرسل: الخادم يبقيها ما دام اللقاح مختاراً */
  last_dose_date: z.string().nullish().transform((value) => value ?? null),
  dose_number: z.number().nullish().transform((value) => value ?? null),
  reaction_notes: z.string().nullish().transform((value) => value ?? null),
})

/** القائمة كاملة مع بصمتها (PatientVaccine::revision): الحفظ يرسلها */
const listSchema = z.object({ data: z.array(vaccineSchema), revision: z.string() })

export type SavedVaccine = z.infer<typeof vaccineSchema>
export type VaccineList = z.infer<typeof listSchema>

export const vaccineKeys = { list: (patientId: number) => [...patientKeys.all, patientId, 'vaccines'] as const }

export async function fetchVaccines(patientId: number): Promise<VaccineList> {
  return getParsed(`/patients/${patientId}/vaccines`, listSchema)
}

/** القائمة كاملة على البصمة التي رآها المستخدم. إعادة الطلب نفسه بعد انقطاع آمنة: الخادم يقبله إن كان المحفوظ هو المطلوب */
export async function saveVaccines(patientId: number, body: Readonly<VaccinesBody>): Promise<VaccineList> {
  try {
    // الجسم كاملاً: الاختيار وقرار تغيير اسم «أخرى» في الأسطر، وتأكيد الإزالة إن وُجد
    const { data } = await api.put<unknown>(`/patients/${patientId}/vaccines`, {
      revision: body.revision,
      vaccines: body.vaccines.map((row) => ({ ...row })),
      ...(body.confirm_removals ? { confirm_removals: [...body.confirm_removals] } : {}),
    })
    const parsed = listSchema.safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data
  } catch (error) {
    throw toApiError(error)
  }
}

export const isVaccinesChanged = (error: ApiError) => error.status === 409 && error.reason === 'vaccines_changed'
