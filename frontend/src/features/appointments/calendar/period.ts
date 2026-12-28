import { clinicToday } from '../../../lib/format'
import { MAX_RANGE_DAYS } from '../api'
import { addDays, addMonths, diffDays, formatDay, formatMonth, formatRange, isIsoDate, monthGrid, startOfWeek } from '../dates'

export const VIEWS = [
  { key: 'day', label: 'يومي' },
  { key: 'week', label: 'أسبوعي' },
  { key: 'month', label: 'شهري' },
  { key: 'list', label: 'قائمة' },
] as const

export type View = (typeof VIEWS)[number]['key']

/** حالة الصفحة كما في الرابط: العرض والتاريخ والفلاتر. لا اسم ولا معرّف مريض في الرابط */
export type CalendarState = { view: View; date: string; from: string; to: string; type: string; status: string }

/** المدة الافتراضية لعرض القائمة */
const LIST_DAYS = 30

export function readState(params: URLSearchParams): CalendarState {
  const today = clinicToday()
  const view = VIEWS.some((item) => item.key === params.get('view')) ? (params.get('view') as View) : 'day'
  const date = isIsoDate(params.get('date') ?? '') ? (params.get('date') as string) : today
  const from = isIsoDate(params.get('from') ?? '') ? (params.get('from') as string) : date
  const to = isIsoDate(params.get('to') ?? '') ? (params.get('to') as string) : addDays(from, LIST_DAYS)
  return { view, date, from, to, type: params.get('type') ?? '', status: params.get('status') ?? '' }
}

export function writeState(state: CalendarState): Record<string, string> {
  const today = clinicToday()
  return Object.fromEntries(
    Object.entries({
      view: state.view === 'day' ? '' : state.view,
      date: state.date === today ? '' : state.date,
      from: state.view === 'list' ? state.from : '',
      to: state.view === 'list' ? state.to : '',
      type: state.type,
      status: state.status,
    }).filter(([, value]) => value !== ''),
  )
}

/** الفترة المطلوبة من الخادم لكل عرض */
export function periodOf(state: CalendarState): { from: string; to: string } {
  if (state.view === 'day') return { from: state.date, to: state.date }
  if (state.view === 'week') return { from: startOfWeek(state.date), to: addDays(startOfWeek(state.date), 6) }
  if (state.view === 'month') {
    const grid = monthGrid(state.date)
    return { from: grid[0], to: grid[grid.length - 1] }
  }
  return { from: state.from, to: state.to }
}

/** فترة القائمة: من قبل إلى، وضمن حد الخادم */
export function rangeError(from: string, to: string): string | null {
  if (to < from) return 'تاريخ النهاية قبل تاريخ البداية.'
  if (diffDays(from, to) > MAX_RANGE_DAYS) return `الفترة أطول من ${MAX_RANGE_DAYS} يوماً، وهو أقصى ما يعرضه الخادم مرة واحدة. قصّر الفترة.`
  return null
}

export function shift(state: CalendarState, direction: 1 | -1): CalendarState {
  if (state.view === 'day') return { ...state, date: addDays(state.date, direction) }
  if (state.view === 'week') return { ...state, date: addDays(state.date, 7 * direction) }
  if (state.view === 'month') return { ...state, date: addMonths(state.date, direction) }
  const length = diffDays(state.from, state.to) + 1
  return { ...state, from: addDays(state.from, length * direction), to: addDays(state.to, length * direction) }
}

export function periodTitle(state: CalendarState) {
  if (state.view === 'day') return formatDay(state.date)
  if (state.view === 'week') {
    const { from, to } = periodOf(state)
    return formatRange(from, to)
  }
  if (state.view === 'month') return formatMonth(state.date)
  return formatRange(state.from, state.to)
}

export const STEP_LABELS: Record<View, { previous: string; next: string }> = {
  day: { previous: 'اليوم السابق', next: 'اليوم التالي' },
  week: { previous: 'الأسبوع السابق', next: 'الأسبوع التالي' },
  month: { previous: 'الشهر السابق', next: 'الشهر التالي' },
  list: { previous: 'الفترة السابقة', next: 'الفترة التالية' },
}
