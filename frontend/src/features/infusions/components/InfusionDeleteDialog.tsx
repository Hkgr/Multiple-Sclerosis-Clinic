import { useRef, useState } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import { formatCount, formatEdss } from '../../../lib/format'
import { formatDay } from '../../appointments/dates'
import { isUncertain } from '../../patients/api'
import { refreshPatient } from '../../patients/workspace/api'
import { deleteInfusion, fetchInfusion, infusionKeys, type Infusion } from '../api'

/**
 * محاولة حذف لم يُعرف مصيرها: المعرّف والبصمة فقط (لا بيانات سريرية)، لكل مريض وجلسة.
 * في ذاكرة TanStack Query وحدها: تبقى بعد إغلاق النافذة والتنقل، ولا تظهر إلا للجلسة نفسها،
 * وتُمحى مع الكاش كله عند تسجيل الخروج أو دخول مستخدم آخر. لا تخزين دائم.
 */
type Attempt = { id: number; revision: string }
const ATTEMPTS = ['pending-deletes', 'infusion'] as const
const attemptKey = (patientId: number, infusionId: number) => [...ATTEMPTS, patientId, infusionId] as const

function setAttempt(queryClient: QueryClient, patientId: number, attempt: Attempt, uncertain: boolean) {
  queryClient.setQueryDefaults(ATTEMPTS, { gcTime: Infinity })
  if (uncertain) queryClient.setQueryData(attemptKey(patientId, attempt.id), attempt)
  else queryClient.removeQueries({ queryKey: attemptKey(patientId, attempt.id), exact: true })
}

const UNCERTAIN = 'لم يصل رد مؤكد من الخادم، وقد تكون الجلسة حُذفت. «التحقق من النتيجة» يسأل الخادم دون إعادة الحذف.'
const STILL_UNCERTAIN = 'تعذّر التأكد من نتيجة الحذف (انقطع الاتصال أو تعذّر رد الخادم). النتيجة ما زالت غير مؤكدة: «التحقق من النتيجة» يسأل الخادم فقط ولا يعيد الحذف.'

const CONFLICTS: Record<string, string> = {
  next_appointment_in_progress: 'لم تُحذف الجلسة: المريض حاضر الآن لموعد التسريب القادم الذي حجزته هذه الجلسة. أكمل ذلك الموعد أو غيّر حالته أولاً.',
  appointment_reopen_conflict: 'لم تُحذف الجلسة: حذفها يعيد فتح موعدها، وفي اليوم نفسه موعد تسريب آخر مفتوح للمريض. راجع مواعيد ذلك اليوم أولاً.',
}

type Props = {
  /** الجلسة كما عُرضت لحظة فتح النافذة: بصمتها مجمّدة */
  infusion: Infusion | null
  patient: { id: number; full_name: string; code: string }
  onClose: () => void
  onReadDenied: () => void
}

/**
 * حذف جلسة (حذف منطقي) بتأكيد يذكر آثاره كما ينفّذها الخادم: يُحذف تقييمها، ويُلغى موعدها القادم المفتوح،
 * ويعود موعدها المكتمل مجدولاً، وتبقى تحاليلها، ويبقى قفل دواء العلاج. 409 إن تغيّرت منذ فتح النافذة.
 * نتيجة غير مؤكدة لا تُعلن نجاحاً ولا فشلاً، ولا يُرسل DELETE آخر حتى يعطي GET نتيجة حاسمة.
 */
export function InfusionDeleteDialog({ infusion, patient, onClose, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const sending = useRef(false)
  const pending = useQuery<Attempt>({ queryKey: infusion ? attemptKey(patient.id, infusion.id) : [...ATTEMPTS, 'none'], queryFn: skipToken, gcTime: Infinity })
  const unverified = infusion && pending.data?.id === infusion.id ? pending.data : null
  const mutation = useMutation({ retry: false, mutationFn: (target: Attempt) => deleteInfusion(patient.id, target.id, target.revision) })

  function done(message: string, id: number) {
    queryClient.removeQueries({ queryKey: infusionKeys.one(patient.id, id) })
    void navigate(`/patients/${patient.id}/infusions`, { replace: true })
    void refreshPatient(queryClient, patient.id)
    toast.success(message)
  }

  async function verify(target: Attempt) {
    if (checking) return
    setChecking(true)
    try {
      const current = await fetchInfusion(patient.id, target.id)
      setAttempt(queryClient, patient.id, target, false)
      if (current.revision === target.revision) setError('لم تُحذف الجلسة: تبيّن بعد التحقق أنها ما زالت كما هي. يمكنك إعادة الحذف إن أردت.')
      else {
        setStale(true)
        setError('لم تُحذف الجلسة، وتبيّن أنها تغيّرت من مكان آخر. أغلق النافذة وراجع آخر نسخة قبل حذفها.')
        void queryClient.invalidateQueries({ queryKey: infusionKeys.one(patient.id, target.id) })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        setAttempt(queryClient, patient.id, target, false)
        done('تبيّن بعد التحقق أن الجلسة حُذفت.', target.id)
      } else if (apiError.status === 403) {
        setAttempt(queryClient, patient.id, target, false)
        setError(null)
        onReadDenied()
      } else setError(STILL_UNCERTAIN)
    } finally {
      setChecking(false)
    }
  }

  async function confirm() {
    if (!infusion || sending.current || mutation.isPending || checking) return
    if (unverified) {
      void verify(unverified)
      return
    }
    sending.current = true
    setError(null)
    const target: Attempt = { id: infusion.id, revision: infusion.revision }
    // تُسجَّل قبل الإرسال: لو أُغلقت الصفحة قبل الرد تبقى غير مؤكدة، فلا يُرسل حذف ثانٍ قبل التحقق
    setAttempt(queryClient, patient.id, target, true)
    try {
      await mutation.mutateAsync(target)
      setAttempt(queryClient, patient.id, target, false)
      done('حُذفت جلسة التسريب من السجل.', target.id)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (isUncertain(apiError)) {
        setError(UNCERTAIN)
        return
      }
      setAttempt(queryClient, patient.id, target, false)
      if (apiError.status === 404) {
        done('كانت الجلسة محذوفة من قبل.', target.id)
        return
      }
      if (apiError.kind === 'conflict') {
        setStale(true)
        void queryClient.invalidateQueries({ queryKey: infusionKeys.all(patient.id) })
        void queryClient.invalidateQueries({ queryKey: ['appointments'] })
        setError(CONFLICTS[apiError.reason ?? ''] ?? 'لم تُحذف الجلسة: تغيّرت من مكان آخر بعد فتح هذه النافذة (هي أو موعدها أو تحاليلها). أغلقها وراجع آخر نسخة قبل الحذف.')
        return
      }
      if (apiError.kind === 'forbidden') {
        setStale(true)
        setError('لم تُحذف الجلسة: حسابك لا يملك صلاحية الحذف.')
        void queryClient.invalidateQueries({ queryKey: infusionKeys.one(patient.id, target.id) })
        return
      }
      setError(`لم تُحذف الجلسة. ${apiError.message}`)
    } finally {
      sending.current = false
    }
  }

  function close() {
    if (mutation.isPending || checking) return
    if (!unverified) setError(null)
    setStale(false)
    onClose()
  }

  const next = infusion?.next_appointment && ['scheduled', 'waiting', 'with_doctor'].includes(infusion.next_appointment.status) ? infusion.next_appointment : null
  return (
    <ConfirmDialog
      open={infusion !== null}
      title="حذف جلسة التسريب من السجل؟"
      confirmLabel={unverified ? 'التحقق من النتيجة' : 'حذف الجلسة'}
      pending={mutation.isPending || checking}
      error={error ?? (unverified ? UNCERTAIN : null)}
      confirmDisabled={stale}
      onConfirm={() => void confirm()}
      onCancel={close}
    >
      {infusion && (
        <>
          <p>
            <span className="font-semibold text-navy-800">{patient.full_name}</span> · <bdi className="tabular-nums">{patient.code}</bdi>
            <br />
            جلسة {formatDay(infusion.infusion_date)} · {infusion.cycle_number != null ? `الدورة ${formatCount(infusion.cycle_number)}` : 'الدورة لم تُسجّل'} ·{' '}
            {infusion.dose_mg != null ? <bdi dir="ltr">{infusion.dose_mg} mg</bdi> : 'الجرعة لم تُسجّل'}
            <br />
            <bdi dir="auto">{infusion.treatment?.medication_name ?? 'Rituximab'}</bdi>
            {infusion.treatment?.start_date ? ` · بدأ ${formatDay(infusion.treatment.start_date, { weekday: false })}` : ''}
          </p>
          <ul className="list-disc space-y-1 ps-5">
            <li>
              {infusion.assessment
                ? `يُحذف التقييم العصبي المسجّل مع الجلسة${infusion.assessment.edss != null ? ` (EDSS ${formatEdss(infusion.assessment.edss)})` : ''}، ولا تُمس التقييمات الأخرى.`
                : 'لا تقييم عصبي مسجّل مع الجلسة.'}
            </li>
            <li>
              {infusion.appointment
                ? `موعد التسريب الذي أكملته (${formatDay(infusion.appointment.appointment_date, { weekday: false })}) يعود «مجدولاً» دون جلسة.`
                : 'لم تكمل الجلسة موعداً.'}
            </li>
            <li>{next ? `يُلغى موعد التسريب القادم الذي حجزته (${formatDay(next.appointment_date, { weekday: false })}).` : 'لا موعد قادم مفتوح حجزته الجلسة.'}</li>
            <li>{infusion.lab_results.length > 0 ? 'تبقى تحاليل يوم الجلسة في سجل التحاليل، ولا تُحذف.' : 'لا تحاليل مسجّلة مع الجلسة.'}</li>
            <li>يبقى دواء العلاج مقفلاً (سُجّلت له تسريبة)، ويبقى أثر الجلسة في سجل التدقيق.</li>
          </ul>
          <p className="font-medium text-navy-800">لا يمكن التراجع عن الحذف من هذه الشاشة.</p>
        </>
      )}
    </ConfirmDialog>
  )
}
