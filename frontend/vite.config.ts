import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    devtools: {
      // Remove this `apply` property to enable devtools for build as well
      apply: 'serve',
    },
    plugins: [react(), tailwindcss()],
    server: {
      // في التطوير تُمرَّر /api إلى Laravel، فتبقى الـ cookies على نفس النطاق (localhost:5173)
      proxy: {
        '/api': { target: env.API_PROXY_TARGET || 'http://localhost:8000' },
      },
    },
  }
})
