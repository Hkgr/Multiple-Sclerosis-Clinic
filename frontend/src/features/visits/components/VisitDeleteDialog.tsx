import { useRef, useState } from 'react'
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

const ACTIVE = ['scheduled', 'waiting', 'with_doctor']

type Props = {
  /** الزيارة كما عُرضت لحظة فتح النافذة: بصمتها مجمّدة، فلا يُحذف ما تغيّر بعد ذلك */
  visit: Visit | null
  patient: { id: number; full_name: string; code: string }
  onClose: () => void
}

/**
 * حذف زيارة بتأكيد يذكر آثاره الفعلية (من بيانات الزيارة نفسها): يُحذف تقييمها العصبي، ويُلغى موعدها القادم إن كان نشطاً،
 * ويعود الموعد الذي أكملته إلى «مجدول». الخادم يرفض كل شيء (409) إن تغيّرت الزيارة أو مواعيدها منذ فتح النافذة.
 * نتيجة غير مؤكدة (انقطاع، 5xx) لا تُعلن نجاحاً ولا فشلاً قبل GET، ولا يُعاد الطلب تلقائياً.
 */
export function VisitDeleteDialog({ visit, patient, onClose }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const label = useLookupLabel()
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const sending = useRef(false)
  const mutation = useMutation({ retry: false, mutationFn: (target: Visit) => deleteVisit(patient.id, target.id, target.revision) })

  function done(message: string) {
    void refreshAfterVisit(queryClient, patient.id)
    // الزيارة لم تعد موجودة: لا يُعاد جلب ملخصها
    if (visit) queryClient.removeQueries({ queryKey: ['patients', patient.id, 'visits', visit.id] })
    toast.success(message)
    void navigate(`/patients/${patient.id}/visits`, { replace: true })
  }

  /** بعد نتيجة غير مؤكدة: هل ما زالت الزيارة موجودة؟ 404 = حُذفت. موجودة بالبصمة نفسها = لم تُحذف. ببصمة أخرى = تغيّرت */
  async function verify(target: Visit) {
    setChecking(true)
    try {
      const current = await fetchVisit(patient.id, target.id)
      if (current.revision === target.revision) setError('لم تُحذف الزيارة: تبيّن بعد التحقق أنها ما زالت كما هي. يمكنك إعادة الحذف.')
      else {
        setStale(true)
        setError('لم تُحذف الزيارة، وتبيّن أنها تغيّرت من مكان آخر. أغلق النافذة وراجع الزيارة قبل حذفها.')
        void queryClient.invalidateQueries({ queryKey: ['patients', patient.id, 'visits', target.id] })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) done('تبيّن بعد التحقق أن الزيارة حُذفت.')
      else setError('تعذّر التأكد من نتيجة الحذف (انقطع الاتصال). لا تُعِد الحذف قبل التحقق: «التحقق من النتيجة» يسأل الخادم فقط.')
    } finally {
      setChecking(false)
    }
  }

  const [unverified, setUnverified] = useState(false)

  function confirm() {
    if (!visit || sending.current || mutation.isPending) return
    if (unverified) {
      void verify(visit).then(() => setUnverified(false))
      return
    }
    sending.current = true
    setError(null)
    mutation.mutate(visit, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: () => done('حُذفت الزيارة الطبية.'),
      onError: (failure) => {
        const apiError = toApiError(failure)
        if (isUncertain(apiError)) {
          setUnverified(true)
          setError('لم يصل رد مؤكد من الخادم، وقد تكون الزيارة حُذفت. «التحقق من النتيجة» يسأل الخادم دون إعادة الحذف.')
          return
        }
        if (apiError.status === 404) {
          done('كانت الزيارة محذوفة من قبل.')
          return
        }
        if (apiError.kind === 'conflict') {
          setStale(true)
          void queryClient.invalidateQueries({ queryKey: ['patients', patient.id, 'visits'] })
          setError(
            apiError.reason === 'appointment_reopen_conflict'
              ? 'لم تُحذف الزيارة: الموعد الذي أكملته لا يمكن أن يعود «مجدولاً» لأن للمريض موعد متابعة نشطاً آخر في اليوم نفسه. راجع مواعيد المريض أولاً.'
              : 'لم تُحذف الزيارة: تغيّرت الزيارة أو مواعيدها من مكان آخر بعد فتح هذه النافذة. أغلقها وراجع آخر نسخة قبل الحذف.',
          )
          return
        }
        if (apiError.kind === 'forbidden') {
          setStale(true)
          setError('لم تُحذف الزيارة: حسابك لا يملك صلاحية حذف الزيارات.')
          return
        }
        setError(`لم تُحذف الزيارة. ${apiError.message}`)
      },
    })
  }

  function close() {
    if (mutation.isPending || checking) return
    setError(null)
    setStale(false)
    setUnverified(false)
    onClose()
  }

  const next = visit?.next_appointment
  const linked = visit?.appointment
  const when = (row: { appointment_date: string; appointment_time?: string | null }) => `${formatDay(row.appointment_date)}${row.appointment_time ? ` · ${formatTime(row.appointment_time)}` : ''}`

  return (
    <ConfirmDialog
      open={visit !== null}
      title="حذف الزيارة الطبية؟"
      confirmLabel={unverified ? 'التحقق من النتيجة' : 'حذف الزيارة'}
      pending={mutation.isPending || checking}
      error={error}
      confirmDisabled={stale}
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
                ? ACTIVE.includes(next.status)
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
