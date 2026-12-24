import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'

/**
 * تحذير قبل مغادرة نموذج معدّل لم يُحفظ:
 * التنقل داخل النظام عبر useBlocker، وإغلاق التبويب أو إعادة التحميل عبر beforeunload.
 */
export function useLeaveGuard(when: boolean) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    if (!when) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [when])

  return blocker
}
