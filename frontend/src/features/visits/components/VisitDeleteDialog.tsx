import { useReducer, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import { formatEdss, formatTime } from '../../../lib/format'
import { formatDay } from '../../appointments/dates'
import { useLookupLabel } from '../../lookups/hooks'
import { isUncertain } from '../../patients/api'
import { deleteVisit, fetchVisit, refreshAfterVisit, type Visit } from '../api'

const ATTENDING = ['waiting', 'with_doctor']

type Props = {
  /** الزيارة كما عُرضت لحظة فتح النافذة: بصمتها مجمّدة، فلا يُحذف ما تغيّر بعد ذلك */
  visit: Visit | null
  patient: { id: number; full_name: string; code: string }
  onClose: () => void
  /** رفض الخادم قراءة الزيارة (403): الصفحة تُخفي بياناتها وتُغلق النافذة */
  onReadDenied: () => void
}

const UNCERTAIN = 'لم يصل رد مؤكد من الخادم، وقد تكون الزيارة حُذفت. «التحقق من النتيجة» يسأل الخادم دون إعادة الحذف.'
/**
 * محاولات الحذف التي لم يُعرف مصيرها، لكل مريض وزيارة: في ذاكرة الصفحة فقط (لا تخزين دائم)، فتبقى بعد إغلاق النافذة
 * أو الانتقال إلى زيارة أخرى والعودة، ولا تظهر إلا للزيارة نفسها. تُسجَّل قبل الإرسال، وتُمحى بنتيجة حاسمة فقط.
 */
const attempts = new Map<string, Visit>()
const attemptKey = (patientId: number, visitId: number) => `${patientId}:${visitId}`

const STILL_UNCERTAIN = 'تعذّر التأكد من نتيجة الحذف (انقطع الاتصال أو تعذّر رد الخادم). النتيجة ما زالت غير مؤكدة: «التحقق من النتيجة» يسأل الخادم فقط ولا يعيد الحذف.'

/**
 * حذف زيارة بتأكيد يذكر آثاره الفعلية (من بيانات الزيارة نفسها): يُحذف تقييمها العصبي، ويُلغى موعدها القادم إن كان «مجدولاً»،
 * ويعود الموعد الذي أكملته إلى «مجدول». الخادم يرفض كل شيء (409) إن تغيّرت الزيارة أو مواعيدها منذ فتح النافذة،
 * أو كان المريض حاضراً الآن لموعدها القادم.
 *
 * نتيجة غير مؤكدة (انقطاع، 5xx) لا تُعلن نجاحاً ولا فشلاً: تبقى «غير مؤكدة» ولا يُرسل DELETE آخر، حتى يعطي GET نتيجة حاسمة:
 * 404 = حُذفت. البصمة نفسها = لم تُحذف (وإعادة الحذف قرار صريح). بصمة أخرى = تغيّرت وتحتاج مراجعة. 403 = لا صلاحية قراءة.
 * فشل GET بالشبكة أو 5xx يبقيها غير مؤكدة، وإغلاق النافذة لا يمحو ذلك.
 */
export function VisitDeleteDialog({ visit, patient, onClose, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const [, rerender] = useReducer((count: number) => count + 1, 0)
  // النسخة التي أُرسل حذفها لهذه الزيارة ولم يُعرف مصيرها: التحقق يقارن بها هي، لا بما يُعرض لاحقاً
  const unverified = visit ? (attempts.get(attemptKey(patient.id, visit.id)) ?? null) : null
  const sending = useRef(false)

  function settle(target: Visit, uncertain: boolean) {
    const key = attemptKey(patient.id, target.id)
    if (uncertain) attempts.set(key, target)
    else attempts.delete(key)
    rerender()
  }
  const mutation = useMutation({ retry: false, mutationFn: (target: Visit) => deleteVisit(patient.id, target.id, target.revision) })

  function done(message: string, id: number) {
    // الزيارة لم تعد موجودة: تُزال من الذاكرة قبل التحديث، فلا يُعاد جلب ملخصها
    queryClient.removeQueries({ queryKey: ['patients', patient.id, 'visits', id] })
    void navigate(`/patients/${patient.id}/visits`, { replace: true })
    void refreshAfterVisit(queryClient, patient.id)
    toast.success(message)
  }

  function readDenied(target: Visit) {
    settle(target, false)
    setError(null)
    setStale(false)
    onReadDenied()
  }

  async function verify(target: Visit) {
    if (checking) return
    setChecking(true)
    try {
      const current = await fetchVisit(patient.id, target.id)
      settle(target, false)
      if (current.revision === target.revision) setError('لم تُحذف الزيارة: تبيّن بعد التحقق أنها ما زالت كما هي. يمكنك إعادة الحذف إن أردت.')
      else {
        setStale(true)
        setError('لم تُحذف الزيارة، وتبيّن أنها تغيّرت من مكان آخر. أغلق النافذة وراجع آخر نسخة قبل حذفها.')
        void queryClient.invalidateQueries({ queryKey: ['patients', patient.id, 'visits', target.id] })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        settle(target, false)
        done('تبيّن بعد التحقق أن الزيارة حُذفت.', target.id)
      } else if (apiError.status === 403) readDenied(target)
      else setError(STILL_UNCERTAIN)
    } finally {
      setChecking(false)
    }
  }

  function confirm() {
    if (!visit || sending.current || mutation.isPending || checking) return
    if (unverified) {
      void verify(unverified)
      return
    }
    sending.current = true
    setError(null)
    const target = visit
    // تُسجَّل قبل الإرسال: لو أُغلقت الصفحة قبل الرد تبقى غير مؤكدة، فلا يُرسل حذف ثانٍ قبل التحقق
    settle(target, true)
    mutation.mutate(target, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: () => {
        settle(target, false)
        done('حُذفت الزيارة الطبية.', target.id)
      },
      onError: (failure) => {
        const apiError = toApiError(failure)
        if (isUncertain(apiError)) {
          setError(UNCERTAIN)
          return
        }
        settle(target, false)
        if (apiError.status === 404) {
          done('كانت الزيارة محذوفة من قبل.', target.id)
          return
        }
        if (apiError.kind === 'conflict') {
          setStale(true)
          void queryClient.invalidateQueries({ queryKey: ['patients', patient.id, 'visits'] })
          setError(
            apiError.reason === 'appointment_reopen_conflict'
              ? 'لم تُحذف الزيارة: الموعد الذي أكملته لا يمكن أن يعود «مجدولاً» لأن للمريض موعد متابعة نشطاً آخر في اليوم نفسه. راجع مواعيد المريض أولاً.'
              : apiError.reason === 'next_appointment_in_progress'
                ? 'لم تُحذف الزيارة: المريض حاضر الآن لموعد المتابعة الذي حددته (في الانتظار أو عند الطبيب)، وحذفها يلغي هذا الموعد. أنهِ الموعد من الاستقبال أولاً.'
                : 'لم تُحذف الزيارة: تغيّرت الزيارة أو مواعيدها من مكان آخر بعد فتح هذه النافذة. أغلقها وراجع آخر نسخة قبل الحذف.',
          )
          return
        }
        if (apiError.kind === 'forbidden') {
          // رفض الكتابة وحدها لا يخفي ما يحق للمستخدم قراءته. تُعاد قراءة الزيارة: إن رُفضت القراءة أيضاً تُخفى الصفحة
          setStale(true)
          setError('لم تُحذف الزيارة: حسابك لا يملك صلاحية حذف الزيارات.')
          void queryClient.invalidateQueries({ queryKey: ['patients', patient.id, 'visits', target.id] })
          return
        }
        setError(`لم تُحذف الزيارة. ${apiError.message}`)
      },
    })
  }

  function close() {
    if (mutation.isPending || checking) return
    // ما دامت النتيجة غير مؤكدة تبقى كذلك عند إعادة الفتح: لا DELETE ثانٍ قبل تحقق حاسم
    if (!unverified) setError(null)
    setStale(false)
    onClose()
  }

  const next = visit?.next_appointment
  const attending = next ? ATTENDING.includes(next.status) : false
  const linked = visit?.appointment
  const when = (row: { appointment_date: string; appointment_time?: string | null }) => `${formatDay(row.appointment_date)}${row.appointment_time ? ` · ${formatTime(row.appointment_time)}` : ''}`

  return (
    <ConfirmDialog
      open={visit !== null}
      title="حذف الزيارة الطبية؟"
      confirmLabel={unverified ? 'التحقق من النتيجة' : 'حذف الزيارة'}
      pending={mutation.isPending || checking}
      error={error ?? (unverified ? UNCERTAIN : null)}
      confirmDisabled={stale || (unverified === null && attending)}
      onConfirm={confirm}
      onCancel={close}
    >
      {visit && (
        <>
          <p>
            <span className="font-semibold text-navy-800">{patient.full_name}</span> · <bdi className="tabular-nums">{patient.code}</bdi>
            <br />
            زيارة {formatDay(visit.visit_date)} · {label('visit_type', visit.visit_type) ?? visit.visit_type}
            {visit.doctor_name ? ` · ${visit.doctor_name}` : ''}
          </p>
          <ul className="list-disc space-y-1 ps-5">
            <li>تُحذف الزيارة من سجل المريض (يبقى أثرها في سجل التدقيق).</li>
            <li>
              {visit.assessment
                ? `يُحذف التقييم العصبي المسجّل ضمنها${typeof visit.assessment.edss === 'number' ? ` (EDSS ${formatEdss(visit.assessment.edss)})` : ''}. التقييمات المستقلة لا تتأثر.`
                : 'لا تقييم عصبي مسجّل ضمنها.'}
            </li>
            <li>{linked ? `يعود موعد ${when(linked)} الذي أكملته إلى «مجدول».` : 'زيارة مستقلة: لا موعد مكتمل يتغير.'}</li>
            <li>
              {next
                ? ATTENDING.includes(next.status)
                  ? `المريض حاضر الآن لموعد المتابعة ${when(next)} الذي حددته (${label('appointment_status', next.status) ?? next.status}): لا يمكن حذف الزيارة حتى ينتهي هذا الموعد.`
                  : next.status === 'scheduled'
                  ? `يُلغى موعد المتابعة القادم ${when(next)} الذي حددته.`
                  : `موعد المتابعة ${when(next)} (${label('appointment_status', next.status) ?? next.status}) يبقى كما هو.`
                : 'لم تحدد موعد متابعة قادماً.'}
            </li>
          </ul>
          <p className="font-medium text-navy-800">لا يمكن التراجع عن الحذف من هذه الشاشة.</p>
        </>
      )}
    </ConfirmDialog>
  )
}
