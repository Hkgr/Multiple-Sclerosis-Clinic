import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { iconButton } from '../ui'

/**
 * لوحة جانبية (dialog أصلي): التركيز محصور فيها، وEscape وزر الإغلاق يطلبان الإغلاق من الأب،
 * فيقرر هو (نموذج فيه قيم لم تُحفظ يطلب التأكيد داخل اللوحة نفسها، لا في نافذة فوقها).
 * على الجوال تملأ الشاشة.
 */
export function Drawer({ open, title, description, onRequestClose, children, footer }: {
  open: boolean
  title: string
  description?: ReactNode
  onRequestClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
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
      aria-labelledby="drawer-title"
      onCancel={(event) => {
        event.preventDefault()
        onRequestClose()
      }}
      // قد يغلق المتصفح النافذة دون إلغاء قابل للمنع (Escape مكرر بلا تفاعل بينهما):
      // تُعاد فتحها ويُسأل الأب، فإما يغلقها أو يعرض سؤال القيم غير المحفوظة
      onClose={() => {
        if (!open) return
        dialog.current?.showModal()
        onRequestClose()
      }}
      className="fixed inset-y-0 end-0 start-auto m-0 h-dvh max-h-dvh w-full max-w-full bg-mist-50 p-0 text-navy-800 shadow-2xl backdrop:bg-navy-950/40 sm:w-[30rem] sm:rounded-s-2xl"
    >
      {open && (
        <div className="flex h-full flex-col">
          <header className="flex items-start justify-between gap-3 border-b border-navy-800/[0.08] bg-white px-5 py-4">
            <div className="min-w-0">
              <h2 id="drawer-title" className="font-display text-lg font-semibold">
                {title}
              </h2>
              {description && <div className="mt-0.5 text-sm text-navy-800/65">{description}</div>}
            </div>
            <button type="button" onClick={onRequestClose} aria-label="إغلاق" className={`-me-2 ${iconButton}`}>
              <X className="size-5" aria-hidden="true" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="border-t border-navy-800/[0.08] bg-white px-5 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}
