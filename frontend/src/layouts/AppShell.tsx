import { Suspense, useCallback, useEffect, useRef } from 'react'
import { Outlet } from 'react-router-dom'
import { PageLoader } from '../components/ui/PageState'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

const DESKTOP = '(min-width: 64rem)'

/**
 * هيكل النظام بعد تسجيل الدخول: قائمة جانبية ثابتة على الشاشات الكبيرة،
 * وعلى الجوال تُفتح القائمة في <dialog> (حبس التركيز وEscape من المتصفح نفسه).
 */
export default function AppShell() {
  const drawer = useRef<HTMLDialogElement>(null)
  const openMenu = useCallback(() => drawer.current?.showModal(), [])
  const closeMenu = useCallback(() => drawer.current?.close(), [])

  // تكبير النافذة إلى حجم سطح المكتب يُغلق القائمة المنبثقة
  useEffect(() => {
    const media = window.matchMedia(DESKTOP)
    const onChange = () => media.matches && drawer.current?.close()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  return (
    <div className="min-h-svh bg-mist-50 text-navy-800 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only z-50 rounded-xl bg-navy-800 px-4 py-3 text-sm font-medium text-white focus:not-sr-only focus:fixed focus:top-3 focus:start-3"
      >
        انتقل إلى المحتوى
      </a>

      <aside className="sticky top-0 hidden h-svh lg:block">
        <Sidebar />
      </aside>

      <dialog
        ref={drawer}
        aria-label="القائمة الرئيسية"
        onClick={(event) => event.target === event.currentTarget && closeMenu()}
        className="m-0 h-svh max-h-none w-[min(18rem,86vw)] max-w-none bg-transparent p-0 backdrop:bg-navy-950/55 backdrop:backdrop-blur-[2px] lg:hidden"
      >
        <Sidebar onNavigate={closeMenu} onClose={closeMenu} />
      </dialog>

      <div className="flex min-w-0 flex-col">
        <Topbar onOpenMenu={openMenu} />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8">
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
