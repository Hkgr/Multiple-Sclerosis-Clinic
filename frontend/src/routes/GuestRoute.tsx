import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useCurrentUser } from '../features/auth/hooks'
import { SessionLoader } from './SessionStatus'

const DEFAULT_REDIRECT = '/dashboard'

function redirectTarget(state: unknown) {
  if (typeof state === 'object' && state !== null && 'from' in state) {
    const { from } = state as { from: unknown }
    // مسار داخلي فقط، لا روابط خارجية
    if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')) return from
  }
  return DEFAULT_REDIRECT
}

/**
 * لصفحات الزائر (/login). المستخدم المسجّل يُنقل إلى /dashboard،
 * وهذا ما يحدث أيضاً فور نجاح تسجيل الدخول لأن useLogin يضع المستخدم في الكاش.
 */
export default function GuestRoute() {
  const location = useLocation()
  const { data: user, isPending } = useCurrentUser()

  if (isPending) return <SessionLoader />
  if (user) return <Navigate to={redirectTarget(location.state)} replace />

  // عند تعذّر الاتصال نعرض صفحة الدخول، وهي تُظهر خطأ الشبكة عند المحاولة
  return <Outlet />
}
