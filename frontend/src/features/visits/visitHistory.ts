/*
 * منطق سجل الزيارات دون واجهة ولا استيراد (يُختبر مباشرة في tests/visit-logic.test.mjs).
 * لا استنتاج سريري: أرقام كما سُجّلت، وفروق حسابية فقط حين توجد القيمتان.
 */

export type HistoryRow = {
  id: number
  visit_date: string
  visit_type: string
  doctor_id?: number | null
  disease_status?: string | null
  edss?: number | null
}

export type HistoryFilters = { from: string; to: string; type: string; doctor: string; status: string }

export const NO_FILTERS: HistoryFilters = { from: '', to: '', type: '', doctor: '', status: '' }

export const hasFilters = (filters: HistoryFilters) => Object.values(filters).some((value) => value !== '')

/** الأحدث أولاً، ثم الأحدث تسجيلاً (رقماً) في اليوم نفسه: الترتيب نفسه الذي يعيده الخادم */
export function newestFirst<T extends HistoryRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.visit_date.localeCompare(a.visit_date) || b.id - a.id)
}

/** التصفية محلياً على القائمة الكاملة. الفترة شاملة لطرفيها. «بلا طبيب» و«بلا حالة» قيمتان صريحتان */
export function filterVisits<T extends HistoryRow>(rows: readonly T[], filters: HistoryFilters): T[] {
  return rows.filter(
    (row) =>
      (filters.from === '' || row.visit_date >= filters.from) &&
      (filters.to === '' || row.visit_date <= filters.to) &&
      (filters.type === '' || row.visit_type === filters.type) &&
      (filters.doctor === '' || (filters.doctor === 'none' ? row.doctor_id == null : String(row.doctor_id) === filters.doctor)) &&
      (filters.status === '' || (filters.status === 'none' ? row.disease_status == null : row.disease_status === filters.status)),
  )
}

/** فرق حسابي بين قيمتين مسجّلتين، أو null إن غابت إحداهما. لا تُعامل القيمة الغائبة صفراً */
export function difference(older: number | null | undefined, newer: number | null | undefined): number | null {
  if (typeof older !== 'number' || typeof newer !== 'number' || !Number.isFinite(older) || !Number.isFinite(newer)) return null
  return Math.round((newer - older) * 100) / 100
}

/** «+1.0» أو «−0.5» أو «0.0»، بعدد المنازل المطلوب، ودون كلمة تفسير */
export function signed(value: number, digits = 1): string {
  const fixed = Math.abs(value).toFixed(digits)
  if (value > 0) return `+${fixed}`
  if (value < 0) return `−${fixed}`
  return fixed
}

/**
 * آخر EDSS سُجّل ضمن الزيارات (لا كل التقييمات: قد توجد تقييمات مستقلة أحدث)، والذي قبله ضمن الزيارات،
 * والفرق بينهما. زيارة بلا EDSS لا تُحسب، ولا يُفترض لها صفر.
 */
export function visitEdssSummary(rows: readonly HistoryRow[]) {
  const scored = newestFirst(rows).filter((row) => typeof row.edss === 'number')
  const latest = scored[0] ?? null
  const previous = scored[1] ?? null
  return { latest, previous, change: latest && previous ? difference(previous.edss, latest.edss) : null }
}

/** الزيارة السابقة والتالية زمنياً (بترتيب السجل نفسه) */
export function neighbours<T extends HistoryRow>(rows: readonly T[], id: number): { previous: T | null; next: T | null } {
  const ordered = newestFirst(rows)
  const index = ordered.findIndex((row) => row.id === id)
  if (index === -1) return { previous: null, next: null }
  return { previous: ordered[index + 1] ?? null, next: ordered[index - 1] ?? null }
}

/** زيارتان للمقارنة: الأقدم ثم الأحدث (التاريخ، ثم ترتيب التسجيل في اليوم نفسه دون اختراع وقت) */
export function olderFirst<T extends HistoryRow>(a: T, b: T): [T, T] {
  return a.visit_date < b.visit_date || (a.visit_date === b.visit_date && a.id < b.id) ? [a, b] : [b, a]
}
