import { ClinicMark } from './ClinicMark'

type ClinicLockupProps = {
  tone?: 'dark' | 'light'
  layout?: 'horizontal' | 'stacked'
  animated?: boolean
  className?: string
}

/** الشعار الكامل: الرمز + الاسم العربي + الاسم اللاتيني */
export function ClinicLockup({
  tone = 'dark',
  layout = 'horizontal',
  animated = false,
  className = '',
}: ClinicLockupProps) {
  const stacked = layout === 'stacked'
  const text = tone === 'dark' ? 'text-mist-50' : 'text-navy-800'
  const sub = tone === 'dark' ? 'text-myelin-300' : 'text-myelin-600'

  return (
    <div
      className={`flex ${stacked ? 'flex-col text-center' : 'items-center'} gap-[0.6em] ${text} ${className}`}
    >
      <ClinicMark
        tone={tone}
        animated={animated}
        className={stacked ? 'mx-auto size-[4.2em]' : 'size-[3.2em] shrink-0'}
      />
      <div className="leading-tight">
        <div className="font-display text-[1.15em] font-semibold">عيادة التصلب المتعدد</div>
        <div className={`text-[0.78em] font-medium ${sub}`}>وأمراض إزالة الميالين</div>
        <div dir="ltr" className="mt-[0.3em] font-display text-[0.5em] tracking-[0.2em] uppercase opacity-60">
          MS &amp; Demyelinating Diseases Clinic
        </div>
      </div>
    </div>
  )
}
