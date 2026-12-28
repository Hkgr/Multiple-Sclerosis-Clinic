import type { AttachmentLimits } from '../../features/lookups/api'

/** الأنواع التي يقبلها الخادم، بامتداداتها لحقل اختيار الملف */
const EXTENSIONS: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
}

export function acceptFor(limits: AttachmentLimits): string {
  return limits.types.flatMap((type) => [type, ...(EXTENSIONS[type] ?? [])]).join(',')
}

export function typesLabel(limits: AttachmentLimits): string {
  return limits.types.map((type) => (EXTENSIONS[type]?.[0] ?? type).replace('.', '').toUpperCase()).join(' أو ')
}

/** فحص مبدئي قبل الرفع: الخادم يفحص المحتوى نفسه أيضاً */
export function fileProblem(file: File, limits: AttachmentLimits): string | null {
  const extension = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`
  const knownType = limits.types.includes(file.type) || limits.types.some((type) => EXTENSIONS[type]?.includes(extension))
  if (!knownType) return `نوع الملف غير مقبول. المقبول: ${typesLabel(limits)}.`
  if (file.size === 0) return 'الملف فارغ.'
  if (limits.max_kb > 0 && file.size > limits.max_kb * 1024) return `حجم الملف أكبر من الحد المسموح (${formatSize(limits.max_kb * 1024)}).`
  return null
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`
  return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`
}
