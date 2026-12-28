import { CircleAlert, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { UploadStatus } from './useAttachmentUpload'

/** حالة الرفع: التقدم، أو النجاح، أو الخطأ، أو رفع غير مؤكد يُعاد بأمان */
export function UploadFeedback({ status }: { status: UploadStatus }) {
  if (status.kind === 'uploading') {
    return (
      <div role="status" aria-live="polite" className="space-y-1.5">
        <div className="flex items-center gap-2 text-sm text-navy-800/70">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          جارٍ الرفع… <span className="tabular-nums">{status.percent}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-navy-800/10" aria-hidden="true">
          <div className="h-full rounded-full bg-myelin-500 transition-[width]" style={{ width: `${status.percent}%` }} />
        </div>
      </div>
    )
  }
  if (status.kind === 'done') {
    return (
      <p role="status" className="text-sm font-medium text-myelin-600">
        {status.replayed ? 'تبيّن أن الملف رُفع في المحاولة السابقة، ولم يُكرَّر.' : 'رُفع الملف.'}
      </p>
    )
  }
  if (status.kind === 'error') {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm text-crimson-600">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {status.message}
      </p>
    )
  }
  if (status.kind === 'uncertain') {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        انقطع الاتصال قبل تأكيد الرفع. إعادة المحاولة آمنة: إن كان الملف قد وصل فلن يُكرَّر.
      </div>
    )
  }
  return null
}
