import { useEffect, useRef } from 'react'
import type { Blocker } from 'react-router-dom'

/** نافذة تأكيد صغيرة (ليست نموذجاً): المتابعة في التعديل هي الخيار الأول */
export function LeaveDialog({ blocker, message }: { blocker: Blocker; message: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const blocked = blocker.state === 'blocked'

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (blocked && !element.open) element.showModal()
    if (!blocked && element.open) element.close()
  }, [blocked])

  return (
    <dialog
      ref={dialog}
      aria-labelledby="leave-title"
      aria-describedby="leave-message"
      onCancel={(event) => {
        event.preventDefault()
        if (blocker.state === 'blocked') blocker.reset()
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-navy-800 shadow-xl backdrop:bg-navy-950/50"
    >
      <h2 id="leave-title" className="font-display text-lg font-semibold">
        مغادرة دون حفظ؟
      </h2>
      <p id="leave-message" className="mt-2 text-sm leading-relaxed text-navy-800/75">
        {message}
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          type="button"
          autoFocus
          onClick={() => blocker.state === 'blocked' && blocker.reset()}
          className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
        >
          متابعة التعديل
        </button>
        <button
          type="button"
          onClick={() => blocker.state === 'blocked' && blocker.proceed()}
          className="inline-flex min-h-11 items-center rounded-xl border border-crimson-500/30 px-4 text-sm font-semibold text-crimson-600 hover:bg-crimson-500/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500"
        >
          مغادرة دون حفظ
        </button>
      </div>
    </dialog>
  )
}
