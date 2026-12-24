import { api, ensureCsrfCookie } from '../../lib/api'
import { ApiError, isUnauthenticated, toApiError } from '../../lib/apiError'
import { userEnvelopeSchema, type AuthUser, type LoginCredentials } from './types'

/** بيانات المستخدم تأتي دائماً في response.data.data */
function parseUser(body: unknown): AuthUser {
  const parsed = userEnvelopeSchema.safeParse(body)
  if (!parsed.success) throw new ApiError('invalid-response')
  return parsed.data.data
}

/** الجلسة الحالية، أو null لزائر غير مسجّل (401 ليس خطأً هنا). */
export async function fetchCurrentUser(): Promise<AuthUser | null> {
  try {
    const { data } = await api.get<unknown>('/user')
    return parseUser(data)
  } catch (error) {
    if (isUnauthenticated(error)) return null
    throw toApiError(error)
  }
}

export async function login(credentials: LoginCredentials): Promise<AuthUser> {
  try {
    await ensureCsrfCookie()
    const { data } = await api.post<unknown>('/login', credentials)
    return parseUser(data)
  } catch (error) {
    throw toApiError(error)
  }
}

export async function logout(): Promise<void> {
  try {
    await api.post('/logout')
  } catch (error) {
    // جلسة منتهية أصلاً = النتيجة المطلوبة
    if (isUnauthenticated(error)) return
    throw toApiError(error)
  }
}
