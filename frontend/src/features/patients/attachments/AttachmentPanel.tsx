import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, FileText, RotateCcw, Trash2, Upload } from 'lucide-react'
import { FilePicker } from '../../../components/attachments/FilePicker'
import { formatSize } from '../../../components/attachments/fileRules'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import type { Work } from '../../../lib/useWorkGuard'
import type { AttachmentLimits } from '../../lookups/api'
import { attachmentKeys, deleteAttachment, downloadAttachment, fetchAttachments, type Attachment } from '../api'
import { useConfirmDelete } from '../workspace/useConfirmDelete'
import { UploadFeedback } from './UploadFeedback'
import { useAttachmentUpload } from './useAttachmentUpload'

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
 * مرفقات المريض من نوع واحد: رفع مع تقدم، وإعادة محاولة آمنة بالمفتاح نفسه، وتنزيل وحذف بعد تأكيد.
 * في آخر التسجيل (الموافقة البحثية). تبويب المرفقات في ملف المريض يعرض كل الأنواع بالمنطق نفسه (useAttachmentUpload).
 */
export function AttachmentPanel({ patientId, category, title, limits, initialFile = null, canManage, hint, onWorkChange }: AttachmentPanelProps) {
  const { file, choose, status, upload, uploading, uncertain, work } = useAttachmentUpload(patientId, initialFile)
  const [listError, setListError] = useState<string | null>(null)
  const autoStarted = useRef(false)
  const removal = useConfirmDelete<Attachment>(patientId, (id) => deleteAttachment(patientId, id), { done: 'حُذف المرفق.' })

  const list = useQuery({
    queryKey: [...attachmentKeys.patient(patientId), category],
    queryFn: () => fetchAttachments(patientId, category),
  })

  useEffect(() => {
    if (initialFile && canManage && !autoStarted.current) {
      autoStarted.current = true
      void upload(initialFile, category)
    }
    // مرة واحدة عند الظهور: الملف المختار قبل الحفظ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function download(attachment: Attachment) {
    setListError(null)
    try {
      await downloadAttachment(patientId, attachment)
    } catch (error) {
      setListError(`تعذّر تنزيل المرفق. ${toApiError(error).message}`)
    }
  }

  const attachments = list.data ?? []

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
                  onClick={() => removal.ask(attachment)}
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
            disabled={uploading || uncertain}
            onChange={choose}
          />
          <UploadFeedback status={status} />

          {file && !uploading && (
            <button
              type="button"
              onClick={() => void upload(file, category)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
            >
              {status.kind === 'uncertain' || status.kind === 'error' ? <RotateCcw className="size-4" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
              {status.kind === 'uncertain' || status.kind === 'error' ? 'إعادة المحاولة' : 'رفع الملف'}
            </button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={removal.target !== null}
        title="حذف المرفق"
        confirmLabel="حذف المرفق"
        pending={removal.pending}
        error={removal.error}
        onConfirm={removal.confirm}
        onCancel={removal.cancel}
      >
        <p>
          سيُحذف الملف <bdi dir="auto">{removal.target?.original_name}</bdi> من ملف المريض، ولن يمكن تنزيله بعد ذلك.
        </p>
      </ConfirmDialog>
    </section>
  )
}
