import { Hourglass, Plus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui/PageState'
import { usePermissions } from '../features/auth/hooks'
import type { NavItem } from '../layouts/navigation'
import { usePageTitle } from '../lib/usePageTitle'

/** مكان صفحة لم تُبنَ بعد: يحجز المسار والصلاحية والعنوان حتى تُستبدل بالصفحة الفعلية. */
export default function PlaceholderPage({ item }: { item: NavItem & { description: string } }) {
  usePageTitle(item.label)
  const { can } = usePermissions()
  const Icon = item.icon
  const actions = (item.actions ?? []).filter((action) => action.permissions.every(can))

  return (
    <div className="mx-auto max-w-6xl">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl bg-myelin-500/10 text-myelin-600">
            <Icon className="size-5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <h1 className="font-display text-2xl font-semibold">{item.label}</h1>
        </div>
        {actions.map((action) => (
          <Link
            key={action.to}
            to={action.to}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
          >
            <Plus className="size-4" aria-hidden="true" />
            {action.label}
          </Link>
        ))}
      </header>

      <Card className="mt-6 flex flex-col items-center gap-3 border-2 border-dashed border-navy-800/10 px-6 py-16 text-center shadow-none ring-0">
        <Hourglass className="size-7 text-gold-500" strokeWidth={1.8} aria-hidden="true" />
        <p className="font-display text-lg font-semibold">هذه الصفحة قيد البناء</p>
        <p className="max-w-md text-sm leading-relaxed text-navy-800/65">{item.description}</p>
      </Card>
    </div>
  )
}
