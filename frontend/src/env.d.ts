/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** عنوان الـ API كاملاً مع /api، مثل http://localhost:8000/api. بدونه يُستخدم /api على نفس النطاق. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
