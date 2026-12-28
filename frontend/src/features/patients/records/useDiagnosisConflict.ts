import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { patientKeys } from '../api'
import { fetchPatient, recordKeys, type PatientRecord } from './api'

export type Conflict = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; latest: PatientRecord }

/**
 * تصحيح رُفض بـ 409: عدّل غيرك التشخيص، أو سجّل تشخيصاً حالياً جديداً، بعد فتح النموذج.
 * يجلب آخر نسخة محفوظة للمراجعة، وقيم الطبيب تبقى في النموذج حتى يختار.
 */
export function useDiagnosisConflict(patientId: number) {
  const queryClient = useQueryClient()
  const [conflict, setConflict] = useState<Conflict | null>(null)

  async function review() {
    setConflict({ status: 'loading' })
    try {
      // جلب مستقل عن استعلام الصفحة: فشله يبقى هنا («تعذّر جلب آخر نسخة»)، ولا يحوّل ملف المريض
      // المعروض إلى حالة خطأ تستبدل النموذج وما فيه من قيم غير محفوظة. النجاح وحده يحدّث الكاش
      const latest = await fetchPatient(patientId)
      queryClient.setQueryData(recordKeys.patient(patientId), latest)
      // الملخص وبقية أقسام المريض تُعلَّم قديمة دون جلب فوري
      void queryClient.invalidateQueries({ queryKey: [...patientKeys.all, patientId], refetchType: 'none' })
      setConflict({ status: 'ready', latest })
    } catch {
      setConflict({ status: 'failed' })
    }
  }

  return { conflict, review, clear: () => setConflict(null) }
}
