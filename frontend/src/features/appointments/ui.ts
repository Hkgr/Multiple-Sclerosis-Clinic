// أصناف الأزرار والحقول كما في صفحة المرضى وملف المريض، لشاشات المواعيد والاستقبال

export const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

export const primaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`

export const secondaryButton = `inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-navy-800/15 bg-white px-3.5 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`

/** أزرار الصف: أصغر لكثافة الجدول، وهدف لمس 36px على الأقل */
export const rowButton = `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-navy-800/15 bg-white px-2.5 text-[13px] font-medium whitespace-nowrap text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 disabled:cursor-wait disabled:opacity-60 ${focusRing}`

export const rowPrimary = `inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-navy-800 px-2.5 text-[13px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-navy-700 disabled:cursor-wait disabled:opacity-60 ${focusRing}`

export const iconButton = `grid size-9 shrink-0 place-items-center rounded-lg text-navy-800/65 transition-colors hover:bg-myelin-500/10 hover:text-myelin-600 ${focusRing}`

export const field =
  'min-h-11 w-full rounded-xl border border-navy-800/15 bg-white px-3 text-sm text-navy-800 transition-colors hover:border-navy-800/30 focus-visible:border-myelin-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-myelin-500/40'

export const th = 'px-3 py-2.5 text-start font-medium'
