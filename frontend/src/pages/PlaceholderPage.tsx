import { Hourglass } from 'lucide-react'
import type { NavItem } from '../layouts/navigation'
import { Card } from '../components/ui/PageState'
import { usePageTitle } from '../lib/usePageTitle'

/** مكان صفحة لم تُبنَ بعد: يحجز المسار والصلاحية والعنوان حتى تُستبدل بالصفحة الفعلية. */
export default function PlaceholderPage({ item }: { item: NavItem & { description: string } }) {
  usePageTitle(item.label)
  const Icon = item.icon

  return (
    <div className="mx-auto max-w-6xl">
      <header className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
          <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <h1 className="font-display text-2xl font-semibold">{item.label}</h1>
      </header>

      <Card className="mt-6 flex flex-col items-center gap-3 border-2 border-dashed border-navy-800/10 px-6 py-16 text-center shadow-none ring-0">
        <Hourglass className="size-7 text-gold-500" strokeWidth={1.8} aria-hidden="true" />
        <p className="font-display text-lg font-semibold">هذه الصفحة قيد البناء</p>
        <p className="max-w-md text-sm leading-relaxed text-navy-800/65">{item.description}</p>
      </Card>
    </div>
  )
}
