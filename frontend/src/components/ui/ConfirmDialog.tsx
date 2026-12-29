import { useEffect, useRef, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'

type ConfirmDialogProps = {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  /** أثناء الطلب: لا إغلاق ولا تأكيد ثانٍ */
  pending?: boolean
  /** رسالة الخطأ بعد فشل الطلب، والنافذة تبقى مفتوحة لإعادة المحاولة */
  error?: string | null
  /** التأكيد لم يعد صالحاً (تغيّر ما يُؤكَّد عليه): الإلغاء وحده متاح */
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * تأكيد إجراء لا يُتراجع عنه بسهولة (حذف). الإلغاء هو الخيار الأول والمركّز عليه،
 * والتأكيد بلون الخطر. Escape يلغي، إلا أثناء الطلب.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, pending = false, error, confirmDisabled = false, onConfirm, onCancel }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  return (
    <dialog
      ref={dialog}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-navy-800 shadow-xl backdrop:bg-navy-950/50"
    >
      <h2 id="confirm-title" className="font-display text-lg font-semibold">
        {title}
      </h2>
      <div id="confirm-message" className="mt-2 space-y-2 text-sm leading-relaxed text-navy-800/75">
        {children}
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-crimson-500/[0.07] p-3 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
          {error}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          type="button"
          autoFocus
          disabled={pending}
          onClick={onCancel}
          className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:opacity-60"
        >
          إلغاء
        </button>
        <button
          type="button"
          disabled={pending || confirmDisabled}
          onClick={onConfirm}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-crimson-500/30 px-4 text-sm font-semibold text-crimson-600 hover:bg-crimson-500/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500 disabled:cursor-wait disabled:opacity-70"
        >
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
          {confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
