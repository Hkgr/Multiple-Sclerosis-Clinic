import { useCallback, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ALL_COLUMNS, EMPTY_FILTERS, fetchPatient, fetchPatientCard, fetchPatients, recordKeys, type ColumnKey, type PatientFilters } from './api'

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

/**
 * الأعمدة الظاهرة في الجدول وفي ملف التصدير: في ذاكرة الصفحة فقط كحالة القائمة.
 * نسخة محلية تتغير فوراً مع النقر (الكاش يُبلغ بعد لحظة)، والكاش يحفظها عند التنقل.
 */
export function useColumnState() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: recordKeys.columns,
    queryFn: () => ALL_COLUMNS,
    initialData: ALL_COLUMNS,
    staleTime: Infinity,
    gcTime: Infinity,
  })
  const [columns, setColumns] = useState(data)
  const save = useCallback(
    (next: ColumnKey[]) => {
      setColumns(next)
      queryClient.setQueryData(recordKeys.columns, next)
    },
    [queryClient],
  )
  // الترتيب ثابت كما في الجدول مهما كان ترتيب الاختيار
  const toggle = (key: ColumnKey) => save(ALL_COLUMNS.filter((column) => (column === key ? !columns.includes(key) : columns.includes(column))))
  const reset = () => save(ALL_COLUMNS)
  return { columns, toggle, reset }
}

/** بطاقة الطباعة تُطلب كل مرة تُفتح فيها الصفحة: كل طباعة تُسجَّل في الخادم */
export function usePatientCard(id: number | null) {
  return useQuery({
    queryKey: recordKeys.card(id ?? 0),
    queryFn: () => fetchPatientCard(id ?? 0),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
    // لا طلب ثانٍ تلقائي (عودة الاتصال): كل طلب يُسجَّل طباعة
    refetchOnReconnect: false,
  })
}
