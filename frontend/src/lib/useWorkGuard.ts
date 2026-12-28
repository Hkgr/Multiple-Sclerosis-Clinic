import { useEffect, useState } from 'react'
import { useLeaveGuard } from './useLeaveGuard'

/**
 * حالة عمل لم يكتمل في الصفحة، من الأخف إلى الأشد:
 * - dirty: قيم لم تُحفظ. المغادرة بتأكيد.
 * - uncertain: طلب أُرسل ولم يتأكد حفظه. المغادرة تُضيّع مفتاح المحاولة، فتحتاج تحذيراً صريحاً.
 * - pending: طلب قيد الإرسال الآن. لا مغادرة حتى ينتهي.
 */
export type Work = 'clean' | 'dirty' | 'uncertain' | 'pending'

const RANK: Record<Work, number> = { clean: 0, dirty: 1, uncertain: 2, pending: 3 }

export const strongestWork = (...works: Work[]): Work => works.reduce<Work>((current, work) => (RANK[work] > RANK[current] ? work : current), 'clean')

export type GuardRequest<Scope extends string> = { scope: Scope; next: () => void }

/**
 * حماية واحدة لكل ما يُفقد العمل: التنقل داخل النظام، وإعادة التحميل أو إغلاق التبويب،
 * والتغييرات الداخلية في الصفحة (مثل «تسجيل مريض آخر» أو إغلاق نموذج).
 *
 * works: حالة كل نطاق. التنقل وإعادة التحميل يتبعان النطاق page.
 * guard(scope, next): ينفذ next فوراً إن كان النطاق نظيفاً، وإلا يطلب التأكيد.
 */
export function useWorkGuard<Scope extends string>(works: Record<'page' | Scope, Work>) {
  const blocker = useLeaveGuard(works.page !== 'clean')
  const [request, setRequest] = useState<GuardRequest<'page' | Scope> | null>(null)

  // انتهى العمل والنافذة مفتوحة (مثلاً اكتمل الحفظ): تُغلق ولا يُنفَّذ شيء، ويعيد المستخدم ما أراد.
  // تعديل الحالة أثناء العرض لا في effect: لا يظهر الطلب القديم إن عاد العمل لاحقاً
  if (request !== null && works[request.scope] === 'clean') setRequest(null)

  useEffect(() => {
    if (blocker.state === 'blocked' && works.page === 'clean') blocker.reset()
  }, [blocker, works.page])

  const scope: 'page' | Scope = request?.scope ?? 'page'
  const work = works[scope]
  const open = request !== null || blocker.state === 'blocked'

  function guard(target: 'page' | Scope, next: () => void) {
    if (works[target] === 'clean') next()
    else setRequest({ scope: target, next })
  }

  function stay() {
    if (blocker.state === 'blocked') blocker.reset()
    setRequest(null)
  }

  function leave() {
    if (work === 'pending') return
    if (blocker.state === 'blocked') {
      blocker.proceed()
      return
    }
    const next = request?.next
    setRequest(null)
    next?.()
  }

  return { guard, dialog: { open, work, scope, stay, leave } }
}
