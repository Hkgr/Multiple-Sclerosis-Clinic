import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CalendarClock, Droplets, Eye, FolderOpen, LoaderCircle, MoreHorizontal, Pencil, Stethoscope } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { usePermissions } from '../../auth/hooks'
import { useLookupLabel } from '../../lookups/hooks'
import { canEdit, canStartInfusion, canStartVisit, infusionStart, staleConfirmation, statusActions, visitStart, type StatusAction } from '../actions'
import type { Appointment } from '../api'
import { formatDay } from '../dates'
import type { useStatusChange } from '../hooks'
import { DONE } from '../shared'
import { rowButton, rowPrimary } from '../ui'

export type OpenPanel = (kind: 'details' | 'edit' | 'reschedule', appointment: Appointment) => void

type StatusChange = ReturnType<typeof useStatusChange>

/**
 * إجراءات موعد في صف أو بطاقة: الإجراء الأساسي زر مباشر، والباقي في «المزيد».
 * تغيير الحالة لمن يملك care.manage فقط، والإلغاء وعدم الحضور بتأكيد.
 */
export function AppointmentActions({ appointment, today, statusChange, onOpen, showPatientLink = true }: {
  appointment: Appointment
  today: string
  statusChange: StatusChange
  onOpen: OpenPanel
  showPatientLink?: boolean
}) {
  const { can } = usePermissions()
  const label = useLookupLabel()
  const manage = can('care.manage')
  // التأكيد على الموعد كما كان حين فُتح: الإجراء والبصمة مجمّدان، فلا يُطبَّق ما أُكّد على نسخة وصلت بعده
  const [confirming, setConfirming] = useState<{ action: StatusAction; snapshot: Appointment } | null>(null)
  const changed = confirming !== null && confirming.snapshot.revision !== appointment.revision
  const pending = statusChange.isPending(appointment.id)
  const actions = manage ? statusActions(appointment, today) : []
  // موعد متابعة اليوم والمريض عند الطبيب: الإجراء الأساسي للطبيب بدء الزيارة. فتحها لا يغيّر حالة الموعد
  const visit = canStartVisit(appointment, today) && can('patients.view') && can('clinical.manage')
  // موعد تسريب اليوم والمريض حاضر: الإجراء الأساسي تسجيل الجلسة. فتح النموذج لا يغيّر حالة الموعد، والحفظ يكمله
  const infusion = canStartInfusion(appointment, today) && can('patients.view') && can('care.manage')
  const primary = visit || infusion ? undefined : actions.find((action) => action.primary)
  const rest = actions.filter((action) => action !== primary)
  const name = `${appointment.patient.code}، ${formatDay(appointment.appointment_date, { year: false })}`

  function apply(action: StatusAction) {
    if (action.confirm) setConfirming({ action, snapshot: appointment })
    else void statusChange.run(appointment, action.status, { done: DONE[action.status] ?? 'حُفظت الحالة.' })
  }

  const items: MenuItem[] = [
    { key: 'details', label: 'عرض التفاصيل', icon: Eye, onSelect: () => onOpen('details', appointment) },
    ...(manage && canEdit(appointment)
      ? [
          { key: 'edit', label: 'تعديل الموعد', icon: Pencil, onSelect: () => onOpen('edit', appointment) },
          { key: 'reschedule', label: 'إعادة جدولة الموعد', icon: CalendarClock, onSelect: () => onOpen('reschedule', appointment) },
        ]
      : []),
    ...rest.map((action) => ({ key: action.status, label: action.label, danger: action.danger, onSelect: () => apply(action) })),
    ...(showPatientLink ? [{ key: 'patient', label: 'فتح ملف المريض', icon: FolderOpen, href: `/patients/${appointment.patient.id}` }] : []),
  ]

  return (
    <div className="flex items-center justify-end gap-1.5" role="group" aria-label={`إجراءات موعد ${name}`}>
      {visit && (
        <Link
          to={`/patients/${appointment.patient.id}/visits/new?appointment=${appointment.id}`}
          state={{ from: 'reception', appointment: visitStart(appointment) }}
          className={rowPrimary}
        >
          <Stethoscope className="size-3.5" aria-hidden="true" />
          بدء زيارة
        </Link>
      )}
      {infusion && (
        <Link
          to={`/patients/${appointment.patient.id}/infusions/new?appointment=${appointment.id}`}
          state={{ from: 'reception', appointment: infusionStart(appointment) }}
          className={rowPrimary}
        >
          <Droplets className="size-3.5" aria-hidden="true" />
          تسجيل تسريبة
        </Link>
      )}
      {primary && (
        <button type="button" className={rowPrimary} disabled={pending} onClick={() => apply(primary)}>
          {pending && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}
          {primary.label}
        </button>
      )}
      <ActionMenu label={`المزيد: ${name}`} items={items} disabled={pending} />
      {confirming?.action.confirm && (
        <ConfirmDialog
          open
          title={confirming.action.confirm.title}
          confirmLabel={confirming.action.confirm.confirmLabel}
          pending={pending}
          confirmDisabled={changed}
          error={changed ? staleConfirmation(appointment.status, label) : null}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            if (changed) return
            // البصمة المرسلة هي بصمة ما أُكّد عليه: تغيّرٌ لم تصل به القائمة بعد يرفضه الخادم (409)
            const { action, snapshot } = confirming
            void statusChange.run(snapshot, action.status, { done: DONE[action.status] ?? 'حُفظت الحالة.' }).then(() => setConfirming(null))
          }}
        >
          <p>
            {confirming.snapshot.patient.full_name} (<bdi>{confirming.snapshot.patient.code}</bdi>)، {formatDay(confirming.snapshot.appointment_date)}.
          </p>
          <p>{confirming.action.confirm.body}</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export type MenuItem = {
  key: string
  label: string
  icon?: typeof Eye
  danger?: boolean
  onSelect?: () => void
  href?: string
}

const MENU_WIDTH = 224

/**
 * قائمة إجراءات (role=menu): الأسهم تتنقل، وEscape يغلق ويعيد التركيز إلى الزر، والنقر خارجها يغلق.
 * موضعها ثابت بالنسبة للشاشة، فلا يقصّها جدول قابل للتمرير، وتتبع زرها عند التمرير، وتنقلب للأعلى قرب أسفل الشاشة.
 */
export function ActionMenu({ label, items, disabled, children }: { label: string; items: MenuItem[]; disabled?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()

  /** يضع القائمة عند زرها، ويعيد false إن خرج الزر من الشاشة */
  function place() {
    if (!button.current || !menu.current) return false
    const anchor = button.current.getBoundingClientRect()
    if (anchor.bottom < 0 || anchor.top > window.innerHeight) return false
    const height = menu.current.offsetHeight
    const below = anchor.bottom + 4
    const top = below + height > window.innerHeight - 8 && anchor.top - height - 4 > 8 ? anchor.top - height - 4 : below
    // RTL: طرف القائمة الأيسر عند طرف الزر الأيسر، داخل الشاشة
    const left = Math.min(Math.max(8, anchor.left), window.innerWidth - MENU_WIDTH - 8)
    setPosition({ top, left })
    return true
  }

  useLayoutEffect(() => {
    if (!open) return
    place()
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    // التمرير يُبقي القائمة ملاصقة لزرها، وتُغلق إن خرج الزر من الشاشة
    const follow = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return
      if (!place()) close()
    }
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !button.current?.contains(event.target)) close()
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', follow, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', follow, true)
    }
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
    const entries = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const index = entries.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      setOpen(false)
      button.current?.focus()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      entries[(index + 1) % entries.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      entries[(index - 1 + entries.length) % entries.length]?.focus()
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      entries[event.key === 'Home' ? 0 : entries.length - 1]?.focus()
    }
  }

  const itemClass = (danger?: boolean) =>
    `flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 text-start text-sm outline-none focus-visible:bg-myelin-500/10 hover:bg-mist-100 ${danger ? 'text-crimson-600' : 'text-navy-800'}`

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={rowButton}
      >
        {children ?? (
          <>
            <MoreHorizontal className="size-4" aria-hidden="true" />
            <span className="max-sm:sr-only">المزيد</span>
          </>
        )}
      </button>
      {open && (
        <div
          ref={menu}
          id={`${id}-menu`}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          style={{ position: 'fixed', top: position?.top ?? -9999, left: position?.left ?? -9999, width: MENU_WIDTH }}
          className="z-50 rounded-xl bg-white p-1.5 shadow-lg ring-1 ring-navy-800/10"
        >
          {items.map(({ key, label: text, icon: Icon, danger, onSelect, href }) =>
            href ? (
              <Link key={key} to={href} role="menuitem" className={itemClass(danger)} onClick={() => setOpen(false)}>
                {Icon && <Icon className="size-4 text-navy-800/55" aria-hidden="true" />}
                {text}
              </Link>
            ) : (
              <button
                key={key}
                type="button"
                role="menuitem"
                className={itemClass(danger)}
                onClick={() => {
                  setOpen(false)
                  onSelect?.()
                }}
              >
                {Icon ? <Icon className="size-4 text-navy-800/55" aria-hidden="true" /> : <span className="size-4" aria-hidden="true" />}
                {text}
              </button>
            ),
          )}
        </div>
      )}
    </>
  )
}
