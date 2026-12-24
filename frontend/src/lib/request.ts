import type { AxiosRequestConfig } from 'axios'
import type { z } from 'zod'
import { api } from './api'
import { ApiError, toApiError } from './apiError'

/**
 * GET مع التحقق من شكل الجواب: أي اختلاف عن العقد يصبح invalid-response
 * بدلاً من أن تنكسر الواجهة لاحقاً بقيمة غير متوقعة.
 */
export async function getParsed<S extends z.ZodType>(
  url: string,
  schema: S,
  config?: AxiosRequestConfig,
): Promise<z.output<S>> {
  try {
    const { data } = await api.get<unknown>(url, config)
    const parsed = schema.safeParse(data)
    if (!parsed.success) throw new ApiError('invalid-response')
    return parsed.data
  } catch (error) {
    throw toApiError(error)
  }
}
