import { useCallback } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { EMPTY_FILTERS, fetchPatient, fetchPatients, recordKeys, type PatientFilters } from './api'

/**
 * البحث والفلاتر والصفحة في ذاكرة التطبيق فقط: تبقى عند فتح ملف مريض والرجوع،
 * ولا تظهر في الرابط ولا في سجل المتصفح، وتُمسح عند تسجيل الدخول أو الخروج مع بقية الكاش.
 */
export function usePatientListState() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: recordKeys.listState,
    queryFn: () => EMPTY_FILTERS,
    initialData: EMPTY_FILTERS,
    staleTime: Infinity,
    gcTime: Infinity,
  })
  /** أي تغيير في البحث أو الفلاتر يعيد إلى الصفحة الأولى */
  const update = useCallback(
    (change: Partial<PatientFilters>) =>
      queryClient.setQueryData<PatientFilters>(recordKeys.listState, (current = EMPTY_FILTERS) => ({
        ...current,
        page: 1,
        ...change,
      })),
    [queryClient],
  )
  return [data, update] as const
}

export function usePatients(filters: PatientFilters) {
  return useQuery({
    queryKey: recordKeys.list(filters),
    queryFn: () => fetchPatients(filters),
    // الصفحة السابقة تبقى ظاهرة أثناء تحميل التالية أو نتيجة بحث جديد
    placeholderData: keepPreviousData,
  })
}

export function usePatient(id: number | null) {
  return useQuery({
    queryKey: recordKeys.patient(id ?? 0),
    queryFn: () => fetchPatient(id ?? 0),
    enabled: id !== null,
  })
}
