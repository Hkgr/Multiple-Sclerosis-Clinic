import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import BrandPage from './pages/BrandPage'
import LaunchPage from './pages/LaunchPage'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LaunchPage />} />
        <Route path="/brand" element={<BrandPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
