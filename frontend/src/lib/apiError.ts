import { isAxiosError } from 'axios'

export type ApiErrorKind =
  | 'session-config'
  | 'unauthenticated'
  | 'forbidden'
  | 'csrf'
  | 'validation'
  | 'conflict'
  | 'throttled'
  | 'too-large'
  | 'server'
  | 'network'
  | 'invalid-response'
  | 'unknown'

const MESSAGES: Record<ApiErrorKind, string> = {
  'session-config': 'خطأ في إعدادات الاتصال بالجلسة.',
  unauthenticated: 'انتهت الجلسة أو المستخدم غير مسجل الدخول.',
  forbidden: 'المستخدم لا يمتلك الصلاحية المطلوبة.',
  csrf: 'انتهت صلاحية رمز الحماية، يرجى إعادة تحميل الصفحة والمحاولة مجدداً.',
  validation: 'تحقق من البيانات المدخلة ثم حاول مجدداً.',
  conflict: 'تعارض الطلب مع حالة السجل على الخادم.',
  throttled: 'تم تجاوز عدد محاولات تسجيل الدخول، يرجى المحاولة لاحقاً.',
  'too-large': 'حجم الطلب أكبر مما يقبله الخادم.',
  server: 'حدث خطأ في الخادم، يرجى المحاولة لاحقاً.',
  network: 'تعذر الاتصال بالخادم، تحقق من اتصالك بالشبكة.',
  'invalid-response': 'تعذّرت قراءة استجابة الخادم، يرجى المحاولة لاحقاً.',
  unknown: 'حدث خطأ غير متوقع، يرجى المحاولة مجدداً.',
}

/** خطأ موحّد للواجهة: رسالة عربية آمنة للعرض، دون تفاصيل تقنية من الخادم. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number | null
  /** أخطاء الحقول كما يرسلها Laravel في 422: { email: ['…'] } */
  readonly fieldErrors: Record<string, string[]>
  /** سبب 409 الآلي (مثل diagnosis_changed)، لا نصّه: الواجهة تكتب رسالتها */
  readonly reason: string | null

  constructor(kind: ApiErrorKind, status: number | null = null, fieldErrors: Record<string, string[]> = {}, reason: string | null = null) {
    super(MESSAGES[kind])
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
    this.fieldErrors = fieldErrors
    this.reason = reason
  }
}

function kindFromStatus(status: number): ApiErrorKind {
  if (status === 400) return 'session-config'
  if (status === 401) return 'unauthenticated'
  if (status === 403) return 'forbidden'
  if (status === 419) return 'csrf'
  if (status === 422) return 'validation'
  // 409 جواب نهائي: مثلاً محاولة حُفظت ثم حُذف سجلها
  if (status === 409) return 'conflict'
  if (status === 413) return 'too-large'
  if (status === 429) return 'throttled'
  if (status >= 500) return 'server'
  return 'unknown'
}

function readFieldErrors(data: unknown): Record<string, string[]> {
  if (typeof data !== 'object' || data === null || !('errors' in data)) return {}
  const { errors } = data as { errors: unknown }
  if (typeof errors !== 'object' || errors === null) return {}
  const result: Record<string, string[]> = {}
  for (const [field, messages] of Object.entries(errors)) {
    if (Array.isArray(messages)) {
      result[field] = messages.filter((message): message is string => typeof message === 'string')
    }
  }
  return result
}

function readReason(data: unknown): string | null {
  if (typeof data !== 'object' || data === null || !('reason' in data)) return null
  const { reason } = data as { reason: unknown }
  return typeof reason === 'string' && /^[a-z_]{1,40}$/.test(reason) ? reason : null
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  if (isAxiosError(error)) {
    if (!error.response) return new ApiError('network')
    const { status, data } = error.response
    return new ApiError(kindFromStatus(status), status, status === 422 ? readFieldErrors(data) : {}, status === 409 ? readReason(data) : null)
  }
  return new ApiError('unknown')
}

export function isUnauthenticated(error: unknown) {
  return toApiError(error).status === 401
}

/** أخطاء 4xx نهائية: لا فائدة من إعادة المحاولة تلقائياً. */
export function isClientError(error: unknown) {
  const { status } = toApiError(error)
  return status !== null && status >= 400 && status < 500
}
