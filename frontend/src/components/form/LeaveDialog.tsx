import { useEffect, useRef } from 'react'
import type { Work } from '../../lib/useWorkGuard'

type Busy = Exclude<Work, 'clean'>

const COPY: Record<Busy, { title: string; stay: string; leave?: string }> = {
  dirty: { title: 'مغادرة دون حفظ؟', stay: 'متابعة التعديل', leave: 'مغادرة دون حفظ' },
  uncertain: { title: 'الحفظ غير مؤكد', stay: 'البقاء والتحقق', leave: 'المغادرة دون تحقق' },
  pending: { title: 'الحفظ جارٍ الآن', stay: 'البقاء حتى ينتهي' },
}

type GuardDialogProps = {
  open: boolean
  work: Work
  /** نص لكل حالة، يقول ما الذي سيُفقد بالضبط */
  messages: Record<Busy, string>
  onStay: () => void
  onLeave: () => void
}

/**
 * تأكيد قبل فقدان عمل لم يكتمل (ليس نموذجاً): البقاء هو الخيار الأول دائماً.
 * أثناء الإرسال لا يوجد خيار للمغادرة.
 */
export function GuardDialog({ open, work, messages, onStay, onLeave }: GuardDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const visible = open && work !== 'clean'

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (visible && !element.open) element.showModal()
    if (!visible && element.open) element.close()
  }, [visible])

  const state: Busy = work === 'clean' ? 'dirty' : work
  const copy = COPY[state]

  return (
    <dialog
      ref={dialog}
      aria-labelledby="leave-title"
      aria-describedby="leave-message"
      onCancel={(event) => {
        event.preventDefault()
        onStay()
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white p-6 text-navy-800 shadow-xl backdrop:bg-navy-950/50"
    >
      <h2 id="leave-title" className="font-display text-lg font-semibold">
        {copy.title}
      </h2>
      <p id="leave-message" className="mt-2 text-sm leading-relaxed text-navy-800/75">
        {messages[state]}
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          type="button"
          autoFocus
          onClick={onStay}
          className="inline-flex min-h-11 items-center rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
        >
          {copy.stay}
        </button>
        {copy.leave && (
          <button
            type="button"
            onClick={onLeave}
            className="inline-flex min-h-11 items-center rounded-xl border border-crimson-500/30 px-4 text-sm font-semibold text-crimson-600 hover:bg-crimson-500/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-500"
          >
            {copy.leave}
          </button>
        )}
      </div>
    </dialog>
  )
}
