import { useCallback, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { toApiError } from '../../lib/apiError'
import { usePermissions } from '../auth/hooks'
import { appointmentError } from './actions'
import { appointmentKeys, changeStatus, fetchAppointments, refreshAfterChange, type Appointment, type AppointmentQuery } from './api'

/** فترة من التقويم أو القائمة. الفترة الجديدة تُظهر التحميل، لا بيانات فترة سابقة */
export function useAppointments(query: AppointmentQuery, enabled = true) {
  const { can } = usePermissions()
  return useQuery({
    queryKey: appointmentKeys.query(query),
    queryFn: () => fetchAppointments(query),
    enabled: enabled && can('patients.view'),
    staleTime: 15_000,
  })
}

/** فترة التحديث التلقائي لشاشة الاستقبال */
export const RECEPTION_REFRESH_MS = 30_000

/**
 * مواعيد اليوم للاستقبال: الخادم يحدد اليوم بتوقيت دمشق. تتحدّث كل 30 ثانية ما دامت الشاشة ظاهرة
 * (لا طلبات والتبويب مخفي)، وعند العودة إليها. فشل التحديث في الخلفية يُبقي آخر بيانات ناجحة.
 */
export function useReceptionDay() {
  const { can } = usePermissions()
  return useQuery({
    queryKey: appointmentKeys.today,
    queryFn: () => fetchAppointments(),
    enabled: can('patients.view'),
    refetchInterval: RECEPTION_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    // التحديث الدوري نفسه هو إعادة المحاولة: لا محاولات متتالية تؤخر ظهور تحذير البيانات القديمة
    retry: false,
  })
}

/** كل مواعيد المريض (بلا فترة)، بمفتاح معرّفه */
export function usePatientAppointments(patientId: number) {
  return useQuery({
    queryKey: appointmentKeys.patient(patientId),
    queryFn: () => fetchAppointments({ patient_id: patientId }),
    staleTime: 15_000,
  })
}

/**
 * تغيير حالة موعد من أي شاشة. طلب واحد لكل موعد في وقت واحد: الضغط المتكرر لا يرسل شيئاً حتى يعود الجواب.
 * بعد النجاح أو الرفض تُحدَّث كل الجداول: الرفض غالباً يعني أن غيرك غيّر الموعد.
 */
export function useStatusChange() {
  const queryClient = useQueryClient()
  // عبر useMutation: 401 ينهي الجلسة من MutationCache كبقية الطلبات
  // البصمة المرسلة هي بصمة الموعد كما يُعرض للمستخدم لحظة النقر
  const mutation = useMutation({ mutationFn: ({ id, status, revision }: { id: number; status: string; revision: string }) => changeStatus(id, status, revision), retry: false })
  const { mutateAsync } = mutation
  const inFlight = useRef(new Set<number>())
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set())

  const run = useCallback(
    async (appointment: Appointment, status: string, labels: { done: string }): Promise<Appointment | null> => {
      if (inFlight.current.has(appointment.id)) return null
      inFlight.current.add(appointment.id)
      setPending(new Set(inFlight.current))
      try {
        const saved = await mutateAsync({ id: appointment.id, status, revision: appointment.revision })
        toast.success(labels.done)
        return saved
      } catch (error) {
        // انتهاء الجلسة يعيد إلى الدخول من queryClient، فلا رسالة إضافية
        if (toApiError(error).kind !== 'unauthenticated') toast.error(appointmentError(error))
        return null
      } finally {
        inFlight.current.delete(appointment.id)
        setPending(new Set(inFlight.current))
        void refreshAfterChange(queryClient, appointment.patient.id)
      }
    },
    [queryClient, mutateAsync],
  )

  return { run, isPending: (id: number) => pending.has(id) }
}
