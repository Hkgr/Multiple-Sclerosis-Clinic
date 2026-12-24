import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isClientError } from '../../lib/apiError'
import { fetchCurrentUser, login, logout } from './api'
import { authKeys } from './keys'
import type { AuthUser, Permission } from './types'

/**
 * المصدر الوحيد لحالة المصادقة: كاش TanStack Query لـ GET /user.
 * data = المستخدم، أو null لزائر، و isPending أثناء استعادة الجلسة.
 */
export function useCurrentUser() {
  return useQuery({
    queryKey: authKeys.user,
    queryFn: fetchCurrentUser,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => !isClientError(error) && failureCount < 2,
  })
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: login,
    onSuccess: (user) => {
      // بيانات مستخدم سابق (إن وُجدت) لا تبقى في الكاش
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== authKeys.all[0] })
      queryClient.setQueryData<AuthUser | null>(authKeys.user, user)
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData<AuthUser | null>(authKeys.user, null)
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== authKeys.all[0] })
    },
  })
}

/** الصلاحيات تأتي من الخادم؛ الواجهة تستخدمها للإظهار فقط والخادم يتحقق دائماً. */
export function usePermissions() {
  const { data: user } = useCurrentUser()
  const permissions = user?.permissions
  const can = useCallback((permission: Permission) => permissions?.includes(permission) ?? false, [permissions])
  return { permissions: permissions ?? [], can }
}
