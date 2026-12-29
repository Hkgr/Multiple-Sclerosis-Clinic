import { useRef, useState } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import { formatCount } from '../../../lib/format'
import { formatDay } from '../../appointments/dates'
import { isUncertain } from '../../patients/api'
import { deleteTreatment, fetchTreatment, refreshAfterTreatment, treatmentKeys, type Treatment } from '../api'

/**
 * محاولة حذف لم يُعرف مصيرها: المعرّف والبصمة فقط (لا بيانات سريرية)، لكل مريض وعلاج.
 * في ذاكرة TanStack Query تحت مفتاح خاص بها: تبقى بعد إغلاق النافذة والتنقل بين العلاجات، ولا تظهر إلا للعلاج نفسه،
 * وتُمحى مع الكاش كله عند تسجيل الخروج أو دخول مستخدم آخر (useLogin/useLogout). لا تخزين دائم.
 */
type Attempt = { id: number; revision: string }
const ATTEMPTS = ['pending-deletes', 'treatment'] as const
const attemptKey = (patientId: number, treatmentId: number) => [...ATTEMPTS, patientId, treatmentId] as const

function setAttempt(queryClient: QueryClient, patientId: number, attempt: Attempt, uncertain: boolean) {
  // بلا مراقب تبقى المحاولة حتى تُحسم أو تنتهي الجلسة، لا خمس دقائق
  queryClient.setQueryDefaults(ATTEMPTS, { gcTime: Infinity })
  if (uncertain) queryClient.setQueryData(attemptKey(patientId, attempt.id), attempt)
  else queryClient.removeQueries({ queryKey: attemptKey(patientId, attempt.id), exact: true })
}

const UNCERTAIN = 'لم يصل رد مؤكد من الخادم، وقد يكون العلاج حُذف. «التحقق من النتيجة» يسأل الخادم دون إعادة الحذف.'
const STILL_UNCERTAIN = 'تعذّر التأكد من نتيجة الحذف (انقطع الاتصال أو تعذّر رد الخادم). النتيجة ما زالت غير مؤكدة: «التحقق من النتيجة» يسأل الخادم فقط ولا يعيد الحذف.'

type Props = {
  /** العلاج كما عُرض لحظة فتح النافذة: بصمته مجمّدة */
  treatment: Treatment | null
  patient: { id: number; full_name: string; code: string }
  onClose: () => void
  /** رفض الخادم قراءة العلاج (403): الصفحة تُخفي بياناته */
  onReadDenied: () => void
}

/**
 * حذف علاج (حذف منطقي) بتأكيد يذكر آثاره. الخادم يرفض (409) إن تغيّر العلاج منذ فتح النافذة، أو كانت له تسريبات قائمة.
 * نتيجة غير مؤكدة لا تُعلن نجاحاً ولا فشلاً، ولا يُرسل DELETE آخر حتى يعطي GET نتيجة حاسمة:
 * 404 = حُذف. البصمة نفسها = لم يُحذف. بصمة أخرى = تغيّر. 403 = لا صلاحية قراءة. فشل GET يبقيها غير مؤكدة.
 */
export function TreatmentDeleteDialog({ treatment, patient, onClose, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const sending = useRef(false)
  const pending = useQuery<Attempt>({ queryKey: treatment ? attemptKey(patient.id, treatment.id) : [...ATTEMPTS, 'none'], queryFn: skipToken, gcTime: Infinity })
  const unverified = treatment && pending.data?.id === treatment.id ? pending.data : null
  const mutation = useMutation({ retry: false, mutationFn: (target: Attempt) => deleteTreatment(patient.id, target.id, target.revision) })

  function done(message: string, id: number) {
    queryClient.removeQueries({ queryKey: treatmentKeys.one(patient.id, id) })
    void navigate(`/patients/${patient.id}/treatments`, { replace: true })
    void refreshAfterTreatment(queryClient, patient.id)
    toast.success(message)
  }

  async function verify(target: Attempt) {
    if (checking) return
    setChecking(true)
    try {
      const current = await fetchTreatment(patient.id, target.id)
      setAttempt(queryClient, patient.id, target, false)
      if (current.revision === target.revision) setError('لم يُحذف العلاج: تبيّن بعد التحقق أنه ما زال كما هو. يمكنك إعادة الحذف إن أردت.')
      else {
        setStale(true)
        setError('لم يُحذف العلاج، وتبيّن أنه تغيّر من مكان آخر. أغلق النافذة وراجع آخر نسخة قبل حذفه.')
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.one(patient.id, target.id) })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        setAttempt(queryClient, patient.id, target, false)
        done('تبيّن بعد التحقق أن العلاج حُذف.', target.id)
      } else if (apiError.status === 403) {
        setAttempt(queryClient, patient.id, target, false)
        setError(null)
        onReadDenied()
      } else setError(STILL_UNCERTAIN)
    } finally {
      setChecking(false)
    }
  }

  function confirm() {
    if (!treatment || sending.current || mutation.isPending || checking) return
    if (unverified) {
      void verify(unverified)
      return
    }
    sending.current = true
    setError(null)
    const target: Attempt = { id: treatment.id, revision: treatment.revision }
    // تُسجَّل قبل الإرسال: لو أُغلقت الصفحة قبل الرد تبقى غير مؤكدة، فلا يُرسل حذف ثانٍ قبل التحقق
    setAttempt(queryClient, patient.id, target, true)
    mutation.mutate(target, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: () => {
        setAttempt(queryClient, patient.id, target, false)
        done('حُذف العلاج من السجل.', target.id)
      },
      onError: (failure) => {
        const apiError = toApiError(failure)
        if (isUncertain(apiError)) {
          setError(UNCERTAIN)
          return
        }
        setAttempt(queryClient, patient.id, target, false)
        if (apiError.status === 404) {
          done('كان العلاج محذوفاً من قبل.', target.id)
          return
        }
        if (apiError.kind === 'conflict') {
          setStale(true)
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
          setError(
            apiError.reason === 'treatment_has_infusions'
              ? 'لم يُحذف العلاج: له تسريبات مسجّلة. لا يُحذف علاج له تسريبات قائمة، ولا تُحذف تسريباته تلقائياً.'
              : 'لم يُحذف العلاج: تغيّر من مكان آخر بعد فتح هذه النافذة (تعديل أو إيقاف أو تسريبة). أغلقها وراجع آخر نسخة قبل الحذف.',
          )
          return
        }
        if (apiError.kind === 'forbidden') {
          // رفض الكتابة وحدها لا يخفي ما يحق للمستخدم قراءته. تُعاد قراءة العلاج: إن رُفضت القراءة أيضاً تُخفى الصفحة
          setStale(true)
          setError('لم يُحذف العلاج: حسابك لا يملك صلاحية الحذف.')
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.one(patient.id, target.id) })
          return
        }
        setError(`لم يُحذف العلاج. ${apiError.message}`)
      },
    })
  }

  function close() {
    if (mutation.isPending || checking) return
    if (!unverified) setError(null)
    setStale(false)
    onClose()
  }

  const blocked = treatment !== null && treatment.infusions_count > 0
  return (
    <ConfirmDialog
      open={treatment !== null}
      title="حذف العلاج من السجل؟"
      confirmLabel={unverified ? 'التحقق من النتيجة' : 'حذف العلاج'}
      pending={mutation.isPending || checking}
      error={error ?? (unverified ? UNCERTAIN : null)}
      confirmDisabled={stale || (unverified === null && blocked)}
      onConfirm={confirm}
      onCancel={close}
    >
      {treatment && (
        <>
          <p>
            <span className="font-semibold text-navy-800">{patient.full_name}</span> · <bdi className="tabular-nums">{patient.code}</bdi>
            <br />
            <bdi dir="auto" className="font-semibold">
              {treatment.medication_name}
            </bdi>
            {treatment.line_number != null ? ` · الخط العلاجي ${treatment.line_number}` : ''} · {treatment.start_date ? `بدأ ${formatDay(treatment.start_date)}` : 'بلا تاريخ بدء'} ·{' '}
            {treatment.is_current ? 'علاج حالي' : 'علاج سابق'}
          </p>
          <ul className="list-disc space-y-1 ps-5">
            <li>يُحذف العلاج من سجل العلاجات ومن ملخص المريض (يبقى أثره في سجل التدقيق). ليس هذا إيقافاً للعلاج.</li>
            <li>
              {blocked
                ? `له ${formatCount(treatment.infusions_count)} تسريبة مسجّلة: لا يمكن حذفه، ولا تُحذف تسريباته تلقائياً.`
                : 'لا تسريبات قائمة له.'}
            </li>
            <li>الزيارات وملفات Rituximab التي تشير إليه تبقى كما هي، ويبقى اسمه فيها.</li>
          </ul>
          <p className="font-medium text-navy-800">لا يمكن التراجع عن الحذف من هذه الشاشة.</p>
        </>
      )}
    </ConfirmDialog>
  )
}
