import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { toApiError } from '../../../lib/apiError'
import { refreshPatient } from './api'

/**
 * حذف سجل بعد تأكيد صريح. أثناء الطلب لا تأكيد ثانٍ ولا إغلاق. سجل حُذف من قبل (404) يُعامل كمحذوف،
 * وتُحدَّث القائمة. الرسائل للمستخدم عربية وعامة، دون تفاصيل الخادم.
 */
export function useConfirmDelete<T extends { id: number }>(patientId: number, remove: (id: number) => Promise<void>, copy: { done: string; conflict?: string }) {
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mutation = useMutation({ retry: false, mutationFn: (id: number) => remove(id) })

  function confirm() {
    if (!target || mutation.isPending) return
    setError(null)
    mutation.mutate(target.id, {
      onSuccess: () => {
        setTarget(null)
        void refreshPatient(queryClient, patientId)
        toast.success(copy.done)
      },
      onError: (failure) => {
        const apiError = toApiError(failure)
        if (apiError.status === 404) {
          setTarget(null)
          void refreshPatient(queryClient, patientId)
          toast.info('كان السجل محذوفاً من قبل.')
          return
        }
        if (apiError.kind === 'conflict' && copy.conflict) {
          setError(copy.conflict)
          return
        }
        setError(`لم يُحذف السجل. ${apiError.message}`)
      },
    })
  }

  return {
    target,
    pending: mutation.isPending,
    error,
    ask: (record: T) => {
      setError(null)
      setTarget(record)
    },
    cancel: () => {
      if (!mutation.isPending) setTarget(null)
    },
    confirm,
  }
}
