import { RotateCw } from 'lucide-react'
import { ClinicMark } from '../components/brand/ClinicMark'

/** شاشة استعادة الجلسة: تمنع ظهور صفحة الدخول أو الصفحات المحمية للحظة قبل معرفة حالة المستخدم. */
export function SessionLoader() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4 bg-mist-50 text-navy-800">
      <ClinicMark tone="light" className="size-16" />
      <p role="status" className="font-display text-sm text-navy-800/70">
        جارٍ التحقق من الجلسة…
      </p>
    </div>
  )
}

export function SessionError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-5 bg-mist-50 px-6 text-center text-navy-800">
      <ClinicMark tone="light" animated={false} className="size-14" />
      <p role="alert" className="max-w-sm text-sm leading-relaxed">
        {message}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-5 font-medium text-white transition hover:bg-navy-700 focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-myelin-500"
      >
        <RotateCw className="size-4" aria-hidden="true" />
        إعادة المحاولة
      </button>
    </div>
  )
}
