import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useCurrentUser } from '../features/auth/hooks'
import { SessionError, SessionLoader } from './SessionStatus'

/** للمستخدم المسجّل فقط؛ الزائر يُنقل إلى /login مع حفظ الصفحة المطلوبة. */
export default function ProtectedRoute() {
  const location = useLocation()
  const { data: user, isPending, isError, error, refetch } = useCurrentUser()

  if (isPending) return <SessionLoader />
  if (isError) return <SessionError message={error.message} onRetry={() => void refetch()} />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />

  return <Outlet />
}
