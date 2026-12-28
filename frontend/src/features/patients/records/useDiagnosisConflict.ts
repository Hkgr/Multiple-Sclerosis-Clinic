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
      const latest = await queryClient.fetchQuery({ queryKey: recordKeys.patient(patientId), queryFn: () => fetchPatient(patientId), staleTime: 0 })
      void queryClient.invalidateQueries({ queryKey: [...patientKeys.all, patientId] })
      setConflict({ status: 'ready', latest })
    } catch {
      setConflict({ status: 'failed' })
    }
  }

  return { conflict, review, clear: () => setConflict(null) }
}
