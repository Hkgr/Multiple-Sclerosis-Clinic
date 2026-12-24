// ثوابت ودوال مشتركة للنماذج (منفصلة عن المكوّنات من أجل Fast Refresh)

export const inputClass =
  'block w-full min-h-11 rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 placeholder:text-navy-800/35 transition-colors hover:border-navy-800/30 focus:border-myelin-500 focus:outline-3 focus:outline-myelin-500/25 aria-[invalid=true]:border-crimson-500 aria-[invalid=true]:bg-crimson-500/[0.03] disabled:cursor-not-allowed disabled:bg-mist-50 disabled:text-navy-800/45'

/** عند فشل الإرسال: الحقل الأول الخاطئ يستقبل التركيز ويظهر في الشاشة */
export function focusFirstInvalid(root: HTMLElement | null) {
  if (!root) return
  requestAnimationFrame(() => {
    const target = root.querySelector<HTMLElement>(
      'input[aria-invalid="true"]:not([type="radio"]), select[aria-invalid="true"], textarea[aria-invalid="true"], fieldset[aria-invalid="true"] input',
    )
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  })
}
