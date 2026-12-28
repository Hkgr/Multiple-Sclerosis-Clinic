import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import type { Work } from '../../../lib/useWorkGuard'
import { attachmentKeys, isUncertain, newAttemptKey, uploadAttachment } from '../api'

export type UploadStatus =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'uncertain' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; replayed: boolean }

/**
 * رفع مرفق واحد: تقدم، وإعادة محاولة آمنة بالمفتاح نفسه، ورسائل عربية دون تفاصيل الخادم.
 * المفتاح ثابت للملف والنوع نفسيهما: إعادة المحاولة بعد انقطاع لا تُنشئ مرفقاً ثانياً.
 * لوحة المرفقات في التسجيل وتبويب المرفقات في ملف المريض يستخدمانه.
 */
export function useAttachmentUpload(patientId: number, initialFile: File | null = null) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(initialFile)
  const [status, setStatus] = useState<UploadStatus>({ kind: 'idle' })
  const attempt = useRef<{ file: File; category: string; key: string } | null>(null)
  const busy = useRef(false)

  async function upload(chosen: File, category: string) {
    if (busy.current) return
    busy.current = true
    if (attempt.current?.file !== chosen || attempt.current.category !== category) attempt.current = { file: chosen, category, key: newAttemptKey() }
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
      } else if (apiError.kind === 'forbidden') {
        attempt.current = null
        setStatus({ kind: 'error', message: 'لا تملك صلاحية رفع هذا النوع من المرفقات.' })
      } else {
        setStatus({ kind: 'error', message: apiError.message })
      }
    } finally {
      busy.current = false
    }
  }

  function choose(picked: File | null) {
    setFile(picked)
    setStatus({ kind: 'idle' })
  }

  const uploading = status.kind === 'uploading'
  const work: Work = uploading ? 'pending' : status.kind === 'uncertain' ? 'uncertain' : file ? 'dirty' : 'clean'

  return { file, choose, status, upload, uploading, uncertain: status.kind === 'uncertain', work }
}
