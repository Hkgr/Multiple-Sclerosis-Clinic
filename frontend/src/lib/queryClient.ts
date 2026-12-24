import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { authKeys } from '../features/auth/keys'
import type { AuthUser } from '../features/auth/types'
import { isClientError, isUnauthenticated } from './apiError'

/** أي 401 من طلب محمي يعني أن الجلسة انتهت: نُفرغ المستخدم فتعيد المسارات المحمية التوجيه إلى /login. */
function endSessionOn401(error: unknown) {
  if (isUnauthenticated(error)) {
    queryClient.setQueryData<AuthUser | null>(authKeys.user, null)
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: endSessionOn401 }),
  mutationCache: new MutationCache({ onError: endSessionOn401 }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => !isClientError(error) && failureCount < 2,
    },
  },
})
