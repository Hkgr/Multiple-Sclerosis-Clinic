import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchLookups, type LookupOption, type Lookups } from './api'

export const lookupKeys = { all: ['lookups'] as const }

/** القوائم شبه ثابتة: تُقرأ مرة لكل جلسة (وتُمسح مع الكاش عند تسجيل الخروج). */
export function useLookups() {
  return useQuery({
    queryKey: lookupKeys.all,
    queryFn: fetchLookups,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

/**
 * الخادم يرسل code دائماً والواجهة تعرض التسمية العربية.
 * إن لم تصل القوائم بعد (أو فشلت) يُعرض الرمز نفسه بدلاً من فراغ.
 */
export function useLookupLabel() {
  const { data } = useLookups()
  return useCallback(
    (category: string, code: string | null | undefined) => {
      if (!code) return null
      return data?.options[category]?.find((option) => option.code === code)?.label_ar ?? code
    },
    [data],
  )
}

/** خيارات قائمة واحدة بترتيب الخادم، أو قائمة فارغة قبل التحميل */
export function lookupOptions(data: Lookups | undefined, category: string): LookupOption[] {
  return data?.options[category] ?? []
}
