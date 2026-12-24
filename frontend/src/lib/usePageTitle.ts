import { useEffect } from 'react'

/** عنوان التبويب لكل صفحة، ويعود السابق عند مغادرتها. */
export function usePageTitle(title: string) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} | عيادة التصلب المتعدد`
    return () => {
      document.title = previous
    }
  }, [title])
}
