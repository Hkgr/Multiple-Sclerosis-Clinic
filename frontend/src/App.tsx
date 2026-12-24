import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import BrandPage from './pages/BrandPage'
import LaunchPage from './pages/LaunchPage'
import { SessionLoader } from './routes/SessionStatus'

// النظام (المصادقة والصفحات) يُحمَّل عند الحاجة، فلا تتأثر الصفحة الرئيسية بحجمه
const GuestRoute = lazy(() => import('./routes/GuestRoute'))
const ProtectedRoute = lazy(() => import('./routes/ProtectedRoute'))
const LoginPage = lazy(() => import('./features/auth/LoginPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<SessionLoader />}>
        <Routes>
          <Route path="/" element={<LaunchPage />} />
          <Route path="/brand" element={<BrandPage />} />
          <Route element={<GuestRoute />}>
            <Route path="/login" element={<LoginPage />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<DashboardPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <Toaster dir="rtl" position="top-center" richColors />
    </BrowserRouter>
  )
}
