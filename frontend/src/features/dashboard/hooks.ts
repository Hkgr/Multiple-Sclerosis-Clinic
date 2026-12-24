import { useQuery } from '@tanstack/react-query'
import { usePermissions } from '../auth/hooks'
import { fetchAlertsSummary, fetchPatientsTotal, fetchTodayAppointments } from './api'

export const dashboardKeys = {
  todayAppointments: ['appointments', 'today'] as const,
  alertsSummary: ['alerts', 'summary'] as const,
  patientsTotal: ['patients', 'total'] as const,
}

/** غرفة الانتظار تتغير خلال اليوم: تحديث كل دقيقة. */
export function useTodayAppointments() {
  const { can } = usePermissions()
  return useQuery({
    queryKey: dashboardKeys.todayAppointments,
    queryFn: fetchTodayAppointments,
    enabled: can('patients.view'),
    refetchInterval: 60_000,
  })
}

/** مشترك بين جرس الإشعارات ولوحة التنبيهات (طلب واحد للاثنين). */
export function useAlertsSummary() {
  const { can } = usePermissions()
  return useQuery({
    queryKey: dashboardKeys.alertsSummary,
    queryFn: fetchAlertsSummary,
    enabled: can('patients.view'),
    // الجرس يطلبه قبل تحميل اللوحة أحياناً: لا يُعاد الطلب عند تركيب اللوحة بعد لحظات
    staleTime: 60_000,
    refetchInterval: 120_000,
  })
}

export function usePatientsTotal() {
  const { can } = usePermissions()
  return useQuery({
    queryKey: dashboardKeys.patientsTotal,
    queryFn: fetchPatientsTotal,
    enabled: can('patients.view'),
    staleTime: 5 * 60_000,
  })
}
