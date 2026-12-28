import { useEffect, useId, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ExternalLink, LoaderCircle, Lock, Search, UserPlus, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { getParsed } from '../../../lib/request'
import { usePermissions } from '../../auth/hooks'
import { useLookupLabel } from '../../lookups/hooks'
import { iconButton } from '../ui'

/** المريض المختار: المعرّف الداخلي والرمز والاسم فقط */
export type PickedPatient = { id: number; code: string; full_name: string }

const SEARCH_DELAY_MS = 300
const MIN_CHARS = 2
const LIMIT = 8

const resultSchema = z.object({
  data: z.array(
    z.object({
      id: z.number(),
      code: z.string(),
      full_name: z.string(),
      // القائمة لا تحمل الرقم الوطني: آخر 3 محارف فقط، كما في سجل المرضى
      national_id_tail: z.string().nullish(),
      sex: z.string(),
      birth_year: z.number().nullish(),
    }),
  ),
  meta: z.object({ total: z.number() }),
})

/**
 * البحث في سجل المرضى من الخادم (الاسم، الرمز، بداية الرقم الوطني أو الهاتف)، أول 8 نتائج فقط مع العدد الكلي:
 * لا يُنزَّل السجل كاملاً. الطلب السابق يُلغى عند تغيّر النص، ولا تظهر نتائج نص قديم.
 */
export function PatientPicker({ value, onChange, locked = false, error, label = 'المريض', filter = false }: {
  value: PickedPatient | null
  onChange: (patient: PickedPatient | null) => void
  locked?: boolean
  error?: string
  label?: string
  /** للفلترة: ليس حقلاً مطلوباً */
  filter?: boolean
}) {
  const id = useId()
  const lookupLabel = useLookupLabel()
  const { can } = usePermissions()
  const [text, setText] = useState('')
  const [term, setTerm] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [text])

  const searching = term.length >= MIN_CHARS
  const results = useQuery({
    queryKey: ['patients', 'picker', term],
    queryFn: ({ signal }) => getParsed('/patients', resultSchema, { params: { search: term, per_page: LIMIT }, signal }),
    enabled: searching && !value,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })
  // نتائج نص سابق لا تُعرض كأنها نتائج النص الحالي
  const current = results.data && !results.isPlaceholderData ? results.data : null
  const rows = current?.data ?? []
  const typing = text.trim() !== term || (searching && results.isFetching)

  if (value) {
    return (
      <div>
        <p id={`${id}-label`} className="mb-1.5 text-sm font-medium text-navy-800/85">
          {label}
        </p>
        <div aria-labelledby={`${id}-label`} role="group" className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-myelin-500/40 bg-myelin-500/[0.06] px-3 py-2">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{value.full_name}</span>
            <bdi className="text-xs text-navy-800/65 tabular-nums">{value.code}</bdi>
          </span>
          {locked ? (
            <span className="inline-flex items-center gap-1 text-xs text-navy-800/60">
              <Lock className="size-3.5" aria-hidden="true" />
              لا يتغير
            </span>
          ) : (
            <button type="button" className={iconButton} aria-label={`تغيير المريض: ${value.code}`} onClick={() => onChange(null)}>
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    )
  }

  function choose(index: number) {
    const row = rows[index]
    if (!row) return
    onChange({ id: row.id, code: row.code, full_name: row.full_name })
    setText('')
    setTerm('')
    setOpen(false)
  }

  const listOpen = open && searching
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-navy-800/85">
        {label}
        {!filter && (
          <span aria-hidden="true" className="ms-1 text-crimson-500">
            *
          </span>
        )}
      </label>
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-navy-800/40" />
        <input
          id={id}
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={listOpen && rows[active] ? `${id}-option-${active}` : undefined}
          aria-required={filter ? undefined : true}
          aria-invalid={error ? true : undefined}
          aria-describedby={[`${id}-hint`, error ? `${id}-error` : ''].filter(Boolean).join(' ')}
          autoComplete="off"
          spellCheck={false}
          value={text}
          placeholder="اسم المريض أو رمزه أو رقمه الوطني"
          onChange={(event) => {
            setText(event.target.value)
            setOpen(true)
            setActive(0)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setOpen(true)
              setActive((index) => Math.min(index + 1, Math.max(rows.length - 1, 0)))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((index) => Math.max(index - 1, 0))
            } else if (event.key === 'Enter' && listOpen && rows.length > 0) {
              event.preventDefault()
              choose(active)
            } else if (event.key === 'Escape' && listOpen) {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            }
          }}
          className="block min-h-11 w-full rounded-xl border border-navy-800/15 bg-white ps-9 pe-9 text-sm text-navy-800 placeholder:text-navy-800/35 hover:border-navy-800/30 focus:border-myelin-500 focus:outline-3 focus:outline-myelin-500/25 aria-[invalid=true]:border-crimson-500"
        />
        {typing && searching && (
          <LoaderCircle aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 animate-spin text-navy-800/45" />
        )}
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-xs text-navy-800/55">
        {filter ? 'يُطلب من الخادم كل مواعيد المريض المختار في الفترة.' : `اكتب حرفين على الأقل. تظهر أول ${LIMIT} نتائج من سجل المرضى.`}
      </p>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-crimson-600">
          {error}
        </p>
      )}

      {listOpen && (
        <div className="absolute inset-x-0 top-[4.75rem] z-30 rounded-xl bg-white p-1.5 shadow-lg ring-1 ring-navy-800/10">
          <p role="status" className="px-2 py-1 text-xs text-navy-800/60">
            {results.isError
              ? 'تعذّر البحث. تحقق من الاتصال ثم اكتب مجدداً.'
              : typing && !current
                ? 'جارٍ البحث…'
                : rows.length === 0
                  ? 'لا مرضى مطابقون.'
                  : current && current.meta.total > rows.length
                    ? `أول ${rows.length} من ${current.meta.total} نتيجة. أضف كلمة أو الرمز لتضييق البحث.`
                    : `${rows.length} ${rows.length === 1 ? 'نتيجة' : 'نتائج'}`}
          </p>
          <ul id={`${id}-list`} role="listbox" aria-label="نتائج البحث عن مريض" className="max-h-72 overflow-y-auto">
            {rows.map((row, index) => (
              <li
                key={row.id}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
                onMouseEnter={() => setActive(index)}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-sm ${index === active ? 'bg-myelin-500/10' : ''}`}
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{row.full_name}</span>
                  <span className="block text-xs text-navy-800/60">
                    <bdi className="tabular-nums">{row.code}</bdi>
                    {row.national_id_tail && (
                      <>
                        {' · '}
                        <bdi dir="ltr" className="tabular-nums">
                          •••{row.national_id_tail}
                        </bdi>
                      </>
                    )}
                    {' · '}
                    {[lookupLabel('sex', row.sex), row.birth_year ? String(row.birth_year) : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {!typing && rows.length === 0 && can('patients.manage') && can('clinical.manage') && (
            <Link
              to="/patients/new"
              target="_blank"
              rel="noopener"
              className="mt-1 flex min-h-10 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
            >
              <UserPlus className="size-4" aria-hidden="true" />
              تسجيل مريض جديد
              <ExternalLink className="size-3.5" aria-hidden="true" />
              <span className="sr-only">(في تبويب جديد، والنموذج هنا يبقى كما هو)</span>
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
