import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLookupLabel, useLookups } from '../lookups/hooks'
import { fetchLabs, labKeys } from './api'
import { sortTests, type LabTestDef } from './labValues'

/** تعريفات التحاليل من /lookups (lab_tests) بترتيبها: المصدر الوحيد للأسماء والوحدات والأنواع والمجموعات */
export function useLabTests(): { tests: LabTestDef[]; lookups: ReturnType<typeof useLookups> } {
  const lookups = useLookups()
  const tests = useMemo(() => sortTests(lookups.data?.lab_tests ?? []), [lookups.data])
  return { tests, lookups }
}

/** كل تحاليل المريض (القائمة الخفيفة بلا بصمة) */
export function usePatientLabs(patientId: number, enabled = true) {
  return useQuery({ queryKey: labKeys.list(patientId), queryFn: () => fetchLabs(patientId), enabled })
}

/** تسمية السياق من قائمة lab_context */
export function useContextLabel() {
  const label = useLookupLabel()
  return (code: string | null | undefined) => (code ? (label('lab_context', code) ?? code) : '')
}
