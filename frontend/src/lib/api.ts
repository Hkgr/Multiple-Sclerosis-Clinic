import axios, { isAxiosError } from 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** طلب أُعيد بعد 419: لا يُعاد مرة أخرى */
    csrfRetried?: boolean
  }
}

/**
 * عميل الـ API المركزي: مصادقة Laravel Sanctum بالـ cookies.
 * لا يوجد Bearer token ولا تخزين محلي لبيانات الجلسة.
 * المسارات تُكتب دون البادئة /api لأنها موجودة في baseURL.
 */
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  withCredentials: true,
  withXSRFToken: true,
  headers: {
    Accept: 'application/json',
  },
})

const CSRF_COOKIE_PATH = '/sanctum/csrf-cookie'

/** يضبط cookie ‏XSRF-TOKEN قبل أي طلب يغيّر الحالة (مثل تسجيل الدخول). */
export function ensureCsrfCookie() {
  return api.get<void>(CSRF_COOKIE_PATH)
}

// 419 = انتهى رمز CSRF: نجدّده ونعيد الطلب نفسه مرة واحدة فقط.
// العلامة على الـ config نفسه لأن axios ينسخ الـ config عند إعادة الطلب.
api.interceptors.response.use(undefined, async (error: unknown) => {
  if (!isAxiosError(error) || error.response?.status !== 419 || !error.config) {
    return Promise.reject(error)
  }
  const { config } = error
  if (config.csrfRetried || config.url === CSRF_COOKIE_PATH) {
    return Promise.reject(error)
  }
  await ensureCsrfCookie()
  return api.request({ ...config, csrfRetried: true })
})
