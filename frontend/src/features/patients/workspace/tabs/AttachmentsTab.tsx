import { useCallback, useId, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Download, FileText, RotateCcw, Trash2, Upload } from 'lucide-react'
import { FilePicker } from '../../../../components/attachments/FilePicker'
import { formatSize } from '../../../../components/attachments/fileRules'
import { GuardDialog } from '../../../../components/form/LeaveDialog'
import { inputClass } from '../../../../components/form/formUtils'
import { ConfirmDialog } from '../../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../../lib/apiError'
import { useWorkGuard } from '../../../../lib/useWorkGuard'
import { usePermissions } from '../../../auth/hooks'
import { PERMISSIONS, type Permission } from '../../../auth/types'
import { lookupOptions, useLookups } from '../../../lookups/hooks'
import { attachmentKeys, deleteAttachment, downloadAttachment, fetchAttachments, type Attachment } from '../../api'
import { UploadFeedback } from '../../attachments/UploadFeedback'
import { useAttachmentUpload } from '../../attachments/useAttachmentUpload'
import { Panel } from '../../records/PatientSheet'
import { formatDateTime } from '../format'
import { useWorkspacePatient } from '../hooks'
import { iconDanger, primaryAction } from '../styles'
import { useConfirmDelete } from '../useConfirmDelete'
import { NotRecorded, SectionState } from '../ui'

const GUARD_MESSAGES = {
  dirty: 'اخترت ملفاً لم يُرفع بعد، وسيُفقد الاختيار إن غادرت.',
  uncertain: 'لم يتأكد رفع الملف. إن غادرت لن تتمكن من التحقق منه بأمان.',
  pending: 'يُرفع الملف الآن. انتظر حتى ينتهي.',
}

const TYPE_LABELS: Record<string, string> = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG' }
const isPermission = (value: string | undefined): value is Permission => value !== undefined && (PERMISSIONS as readonly string[]).includes(value)

/**
 * مرفقات المريض من كل الأنواع: تصفية بالنوع، وتنزيل بالجلسة (لا روابط مباشرة)، ورفع وحذف بصلاحية كل نوع كما يحددها الخادم.
 * الموافقة البحثية لا تُرفع إلا لمريض سُجّلت موافقته. تقارير MRI والتحاليل هنا ملفات فقط، دون إدارة نتائجها.
 */
export default function AttachmentsTab() {
  const patient = useWorkspacePatient()
  const lookups = useLookups()
  const { can } = usePermissions()
  const selectId = useId()
  const filterId = useId()
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState('')
  const [listError, setListError] = useState<string | null>(null)
  const { file, choose, status, upload, uploading, uncertain, work } = useAttachmentUpload(patient.id)
  const { dialog } = useWorkGuard({ page: work })
  const removal = useConfirmDelete<Attachment>(patient.id, (id) => deleteAttachment(patient.id, id), { done: 'حُذف المرفق.' })

  const list = useQuery({
    queryKey: [...attachmentKeys.patient(patient.id), 'all'],
    queryFn: () => fetchAttachments(patient.id),
  })

  const limits = lookups.data?.attachments
  const categories = useMemo(() => lookupOptions(lookups.data, 'attachment_category'), [lookups.data])
  const categoryLabel = useCallback((code: string) => categories.find((option) => option.code === code)?.label_ar ?? code, [categories])
  const canManage = useCallback(
    (code: string) => {
      const permission = limits?.manage[code]
      return isPermission(permission) && can(permission)
    },
    [limits, can],
  )
  const consentAllowed = patient.research_consent === true
  const uploadable = categories.filter((option) => canManage(option.code) && (option.code !== 'research_consent' || consentAllowed))
  const consentBlocked = canManage('research_consent') && !consentAllowed

  // النوع المختار لم يعد متاحاً (تغيّرت الصلاحيات أو الموافقة): لا يُرفع به
  const chosen = uploadable.some((option) => option.code === category) ? category : ''

  const attachments = list.data ?? []
  const shown = filter ? attachments.filter((attachment) => attachment.category === filter) : attachments
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const attachment of list.data ?? []) map.set(attachment.category, (map.get(attachment.category) ?? 0) + 1)
    return map
  }, [list.data])

  async function download(attachment: Attachment) {
    setListError(null)
    try {
      await downloadAttachment(patient.id, attachment)
    } catch (error) {
      setListError(`تعذّر تنزيل المرفق. ${toApiError(error).message}`)
    }
  }

  return (
    <div className="space-y-4">
      {limits && uploadable.length > 0 && (
        <Panel title="رفع مرفق">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={selectId} className="mb-1.5 block text-sm font-medium text-navy-800/85">
                  نوع المرفق <span className="text-crimson-600" aria-hidden="true">*</span>
                </label>
                <div className="relative">
                  <select
                    id={selectId}
                    value={chosen}
                    aria-required="true"
                    // الرفع غير المؤكد مرتبط بنوعه ومفتاحه: لا يتغير النوع قبل التحقق
                    disabled={uploading || uncertain}
                    onChange={(event) => setCategory(event.target.value)}
                    className={`${inputClass} appearance-none pe-9`}
                  >
                    <option value="">اختر النوع</option>
                    {uploadable.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label_ar}
                      </option>
                    ))}
                  </select>
                  <ChevronDown aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-navy-800/45" />
                </div>
              </div>
              <FilePicker label="الملف" limits={limits} file={file} disabled={uploading || uncertain} onChange={choose} />
            </div>
            {consentBlocked && (
              <p className="text-xs text-navy-800/60">الموافقة البحثية الموقّعة تُرفع بعد تسجيل موافقة المريض في بياناته الشخصية.</p>
            )}
            <UploadFeedback status={status} />
            {file && !uploading && (
              <button type="button" disabled={!chosen} onClick={() => void upload(file, chosen)} className={primaryAction}>
                {uncertain || status.kind === 'error' ? <RotateCcw className="size-4" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
                {uncertain || status.kind === 'error' ? 'إعادة المحاولة' : 'رفع الملف'}
              </button>
            )}
            {file && !chosen && !uploading && <p className="text-xs text-navy-800/60">اختر نوع المرفق قبل الرفع.</p>}
            <p className="text-xs text-navy-800/55">يُحفظ الملف على الخادم في مكان خاص، ولا يُفتح إلا من داخل النظام لمن يملك الصلاحية.</p>
          </div>
        </Panel>
      )}

      <Panel
        title="مرفقات المريض"
        actions={
          categories.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor={filterId} className="text-sm text-navy-800/70">
                النوع
              </label>
              <div className="relative">
                <select id={filterId} value={filter} onChange={(event) => setFilter(event.target.value)} className={`${inputClass} min-h-9 appearance-none py-1 pe-9`}>
                  <option value="">كل الأنواع ({attachments.length})</option>
                  {categories.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label_ar} ({counts.get(option.code) ?? 0})
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-navy-800/45" />
              </div>
            </div>
          )
        }
      >
        <SectionState pending={list.isPending} error={list.error} onRetry={() => void list.refetch()} label="المرفقات">
          {() =>
            shown.length === 0 ? (
              <p className="text-sm text-navy-800/65">{filter ? `لا توجد مرفقات من نوع «${categoryLabel(filter)}».` : 'لا توجد مرفقات لهذا المريض.'}</p>
            ) : (
              <div className="relative -mx-2 overflow-x-auto px-2">
                <table className="w-full min-w-[40rem] text-sm">
                  <caption className="sr-only">مرفقات المريض، الأحدث أولاً</caption>
                  <thead>
                    <tr className="border-b border-navy-800/10 text-xs text-navy-800/60">
                      <th scope="col" className="py-2 pe-3 text-start font-medium">الملف</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">النوع</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">الصيغة والحجم</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">تاريخ الرفع</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">رفعه</th>
                      <th scope="col" className="py-2 text-start font-medium">
                        <span className="sr-only">إجراءات</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((attachment) => (
                      <tr key={attachment.id} className="border-b border-navy-800/[0.06] align-middle last:border-0">
                        <th scope="row" className="max-w-72 py-2.5 pe-3 text-start font-medium">
                          <span className="flex min-w-0 items-center gap-2">
                            <FileText className="size-4 shrink-0 text-myelin-600" aria-hidden="true" />
                            <span className="truncate" dir="auto">
                              {attachment.original_name}
                            </span>
                          </span>
                        </th>
                        <td className="py-2.5 pe-3">{categoryLabel(attachment.category)}</td>
                        <td className="py-2.5 pe-3 whitespace-nowrap">
                          <bdi dir="ltr">{TYPE_LABELS[attachment.mime_type] ?? attachment.mime_type}</bdi> ·{' '}
                          <span className="tabular-nums">{formatSize(attachment.size_bytes)}</span>
                        </td>
                        <td className="py-2.5 pe-3 whitespace-nowrap">{formatDateTime(attachment.created_at) ?? <NotRecorded />}</td>
                        <td className="py-2.5 pe-3">{attachment.created_by?.name ?? <NotRecorded />}</td>
                        <td className="py-1.5">
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void download(attachment)}
                              aria-label={`تنزيل ${attachment.original_name}`}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-myelin-600 hover:bg-myelin-500/10 focus-visible:outline-2 focus-visible:outline-myelin-500"
                            >
                              <Download className="size-4" aria-hidden="true" />
                              تنزيل
                            </button>
                            {canManage(attachment.category) && (
                              <button type="button" className={iconDanger} aria-label={`حذف المرفق ${attachment.original_name}`} title="حذف" onClick={() => removal.ask(attachment)}>
                                <Trash2 className="size-4" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </SectionState>
        {listError && (
          <p role="alert" className="mt-3 text-sm text-crimson-600">
            {listError}
          </p>
        )}
      </Panel>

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
          سيُحذف الملف <bdi dir="auto">{removal.target?.original_name}</bdi> ({removal.target ? categoryLabel(removal.target.category) : ''}) من ملف المريض،
          ولن يمكن تنزيله بعد ذلك.
        </p>
      </ConfirmDialog>

      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}
