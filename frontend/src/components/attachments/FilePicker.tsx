import { useId, useRef, useState } from 'react'
import { FileText, Paperclip, X } from 'lucide-react'
import type { AttachmentLimits } from '../../features/lookups/api'
import { FieldError } from '../form/fields'
import { acceptFor, fileProblem, formatSize, typesLabel } from './fileRules'

type FilePickerProps = {
  label: string
  limits: AttachmentLimits
  file: File | null
  onChange: (file: File | null) => void
  hint?: string
  /** خطأ من الخادم أو من النموذج */
  error?: string
  disabled?: boolean
}

/** اختيار ملف واحد مع فحص النوع والحجم قبل الرفع. الملف يبقى في ذاكرة الصفحة فقط. */
export function FilePicker({ label, limits, file, onChange, hint, error, disabled }: FilePickerProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const message = problem ?? error
  const describedBy = [`${id}-hint`, message ? `${id}-error` : ''].filter(Boolean).join(' ')

  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-navy-800/85" id={`${id}-label`}>
        {label}
      </p>
      {file ? (
        <div className="flex min-h-11 items-center gap-3 rounded-xl border border-navy-800/15 bg-white px-3 py-2">
          <FileText className="size-4 shrink-0 text-myelin-600" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
            {file.name}
          </span>
          <span className="shrink-0 text-xs text-navy-800/55 tabular-nums">{formatSize(file.size)}</span>
          <button
            type="button"
            onClick={() => {
              onChange(null)
              setProblem(null)
              if (input.current) input.current.value = ''
            }}
            disabled={disabled}
            aria-label={`إزالة الملف ${file.name}`}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-navy-800/55 hover:bg-crimson-500/10 hover:text-crimson-600 focus-visible:outline-2 focus-visible:outline-crimson-500 disabled:opacity-40"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <label
          htmlFor={id}
          className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed px-4 text-sm font-medium transition-colors has-focus-visible:outline-3 has-focus-visible:outline-myelin-500/40 ${
            message ? 'border-crimson-500 text-crimson-600' : 'border-navy-800/25 text-navy-800/80 hover:border-myelin-500 hover:text-myelin-600'
          } ${disabled ? 'pointer-events-none opacity-50' : ''}`}
        >
          <Paperclip className="size-4" aria-hidden="true" />
          اختيار ملف
          <input
            ref={input}
            id={id}
            type="file"
            accept={acceptFor(limits)}
            disabled={disabled}
            aria-labelledby={`${id}-label`}
            aria-describedby={describedBy}
            aria-invalid={message ? true : undefined}
            className="sr-only"
            onChange={(event) => {
              const picked = event.target.files?.[0] ?? null
              if (!picked) return
              const issue = fileProblem(picked, limits)
              setProblem(issue)
              if (issue) {
                event.target.value = ''
                return
              }
              onChange(picked)
            }}
          />
        </label>
      )}
      <p id={`${id}-hint`} className="mt-1.5 text-xs leading-relaxed text-navy-800/55">
        {hint ? `${hint} ` : ''}
        {typesLabel(limits)}
        {limits.max_kb > 0 ? `، حتى ${formatSize(limits.max_kb * 1024)}.` : '.'}
      </p>
      <FieldError id={`${id}-error`} message={message ?? undefined} />
    </div>
  )
}
