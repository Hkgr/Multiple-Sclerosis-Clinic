import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, Download, FileText, LoaderCircle, RotateCcw, Trash2, TriangleAlert, Upload } from 'lucide-react'
import { FilePicker } from '../../../components/attachments/FilePicker'
import { formatSize } from '../../../components/attachments/fileRules'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import type { Work } from '../../../lib/useWorkGuard'
import type { AttachmentLimits } from '../../lookups/api'
import { attachmentKeys, deleteAttachment, downloadAttachment, fetchAttachments, isUncertain, newAttemptKey, uploadAttachment, type Attachment } from '../api'

type Status =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'uncertain' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; replayed: boolean }

type AttachmentPanelProps = {
  patientId: number
  /** نوع المرفق كما في attachment_category، مثل research_consent */
  category: string
  title: string
  limits: AttachmentLimits
  /** ملف اختير قبل حفظ المريض: يُرفع تلقائياً مرة واحدة */
  initialFile?: File | null
  canManage: boolean
  hint?: string
  /** حالة العمل لحماية الصفحة: ملف اختير ولم يُرفع، أو رفع جارٍ، أو رفع غير مؤكد */
  onWorkChange?: (work: Work) => void
}

/**
 * مرفقات المريض من نوع واحد: رفع مع تقدم، وإعادة محاولة آمنة بالمفتاح نفسه، وتنزيل وحذف.
 * مكوّن عام: يُستخدم لاحقاً لتقارير MRI والتحاليل بتغيير category فقط.
 */
export function AttachmentPanel({ patientId, category, title, limits, initialFile = null, canManage, hint, onWorkChange }: AttachmentPanelProps) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(initialFile)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [listError, setListError] = useState<string | null>(null)
  const attempt = useRef<{ file: File; key: string } | null>(null)
  const busy = useRef(false)
  const autoStarted = useRef(false)

  const list = useQuery({
    queryKey: [...attachmentKeys.patient(patientId), category],
    queryFn: () => fetchAttachments(patientId, category),
  })

  async function upload(chosen: File) {
    if (busy.current) return
    busy.current = true
    // المفتاح ثابت للملف نفسه: إعادة المحاولة بعد انقطاع لا تُنشئ مرفقاً ثانياً
    if (attempt.current?.file !== chosen) attempt.current = { file: chosen, key: newAttemptKey() }
    setStatus({ kind: 'uploading', percent: 0 })
    try {
      const { replayed } = await uploadAttachment(patientId, { file: chosen, category }, attempt.current.key, (percent) =>
        setStatus({ kind: 'uploading', percent }),
      )
      attempt.current = null
      setFile(null)
      setStatus({ kind: 'done', replayed })
      void queryClient.invalidateQueries({ queryKey: attachmentKeys.patient(patientId) })
    } catch (error) {
      const apiError = toApiError(error)
      if (isUncertain(apiError)) {
        setStatus({ kind: 'uncertain' })
      } else if (apiError.kind === 'validation') {
        const [key, messages] = Object.entries(apiError.fieldErrors)[0] ?? ['file', []]
        attempt.current = null
        setStatus({ kind: 'error', message: localizeServerMessage(messages[0] ?? '', key, key === 'category' ? 'نوع المرفق' : 'الملف') })
      } else if (apiError.kind === 'too-large') {
        attempt.current = null
        setStatus({ kind: 'error', message: 'الملف أكبر مما يقبله الخادم. اختر ملفاً أصغر.' })
      } else if (apiError.kind === 'conflict') {
        // المحاولة رفعت الملف فعلاً ثم حُذف: لا يُعرض نجاح ولا يُرفع من جديد بالمفتاح نفسه
        attempt.current = null
        setStatus({ kind: 'error', message: 'تبيّن أن هذا الملف رُفع في المحاولة السابقة ثم حُذف بعد ذلك، فلم يُرفع من جديد. ارفعه مجدداً إن كان مطلوباً.' })
      } else if (apiError.kind === 'throttled') {
        setStatus({ kind: 'error', message: 'رُفعت ملفات كثيرة خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة.' })
      } else {
        setStatus({ kind: 'error', message: apiError.message })
      }
    } finally {
      busy.current = false
    }
  }

  useEffect(() => {
    if (initialFile && canManage && !autoStarted.current) {
      autoStarted.current = true
      void upload(initialFile)
    }
    // مرة واحدة عند الظهور: الملف المختار قبل الحفظ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function remove(attachment: Attachment) {
    setListError(null)
    try {
      await deleteAttachment(patientId, attachment.id)
      void queryClient.invalidateQueries({ queryKey: attachmentKeys.patient(patientId) })
    } catch (error) {
      setListError(`تعذّر حذف المرفق. ${toApiError(error).message}`)
    }
  }

  async function download(attachment: Attachment) {
    setListError(null)
    try {
      await downloadAttachment(patientId, attachment)
    } catch (error) {
      setListError(`تعذّر تنزيل المرفق. ${toApiError(error).message}`)
    }
  }

  const uploading = status.kind === 'uploading'
  const attachments = list.data ?? []
  const work: Work = uploading ? 'pending' : status.kind === 'uncertain' ? 'uncertain' : file ? 'dirty' : 'clean'

  useEffect(() => onWorkChange?.(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange?.('clean'), [onWorkChange])

  return (
    <section aria-labelledby={`attachments-${category}`} className="space-y-4 rounded-2xl bg-white p-5 ring-1 ring-navy-800/[0.07]">
      <div>
        <h3 id={`attachments-${category}`} className="font-display text-base font-semibold">
          {title}
        </h3>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-navy-800/55">{hint}</p>}
      </div>

      {list.isError && <p className="text-sm text-crimson-600">تعذّر تحميل المرفقات. {list.error.message}</p>}
      {attachments.length > 0 && (
        <ul className="divide-y divide-navy-800/[0.06] rounded-xl ring-1 ring-navy-800/[0.07]">
          {attachments.map((attachment) => (
            <li key={attachment.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <FileText className="size-4 shrink-0 text-myelin-600" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
                {attachment.original_name}
              </span>
              <span className="text-xs text-navy-800/55 tabular-nums">{formatSize(attachment.size_bytes)}</span>
              <button
                type="button"
                onClick={() => void download(attachment)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
              >
                <Download className="size-4" aria-hidden="true" />
                تنزيل
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => void remove(attachment)}
                  aria-label={`حذف المرفق ${attachment.original_name}`}
                  className="grid size-9 place-items-center rounded-lg text-navy-800/55 hover:bg-crimson-500/10 hover:text-crimson-600 focus-visible:outline-2 focus-visible:outline-crimson-500"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {listError && (
        <p role="alert" className="text-sm text-crimson-600">
          {listError}
        </p>
      )}

      {canManage && (
        <div className="space-y-3">
          <FilePicker
            label={attachments.length > 0 ? 'إرفاق ملف آخر' : 'الملف'}
            limits={limits}
            file={file}
            // رفع غير مؤكد مرتبط بملفه ومفتاحه: لا يُستبدل الملف قبل التحقق
            disabled={uploading || status.kind === 'uncertain'}
            onChange={(picked) => {
              setFile(picked)
              setStatus({ kind: 'idle' })
            }}
          />

          {uploading && (
            <div role="status" aria-live="polite" className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm text-navy-800/70">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                جارٍ الرفع… <span className="tabular-nums">{status.percent}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-navy-800/10" aria-hidden="true">
                <div className="h-full rounded-full bg-myelin-500 transition-[width]" style={{ width: `${status.percent}%` }} />
              </div>
            </div>
          )}
          {status.kind === 'done' && (
            <p role="status" className="text-sm font-medium text-myelin-600">
              {status.replayed ? 'تبيّن أن الملف رُفع في المحاولة السابقة، ولم يُكرَّر.' : 'رُفع الملف.'}
            </p>
          )}
          {status.kind === 'error' && (
            <p role="alert" className="flex items-start gap-2 text-sm text-crimson-600">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {status.message}
            </p>
          )}
          {status.kind === 'uncertain' && (
            <div role="alert" className="flex items-start gap-2 rounded-xl bg-gold-400/15 p-3 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              انقطع الاتصال قبل تأكيد الرفع. إعادة المحاولة آمنة: إن كان الملف قد وصل فلن يُكرَّر.
            </div>
          )}

          {file && !uploading && (
            <button
              type="button"
              onClick={() => void upload(file)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
            >
              {status.kind === 'uncertain' || status.kind === 'error' ? <RotateCcw className="size-4" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
              {status.kind === 'uncertain' || status.kind === 'error' ? 'إعادة المحاولة' : 'رفع الملف'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
