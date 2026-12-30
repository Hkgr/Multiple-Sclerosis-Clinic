import { useRef, useState } from 'react'
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import { formatDay } from '../../appointments/dates'
import { isUncertain } from '../../patients/api'
import { refreshPatient } from '../../patients/workspace/api'
import { deleteLab, fetchLab, labKeys, type Lab } from '../api'
import { useContextLabel } from '../hooks'

/**
 * محاولة حذف لم يُعرف مصيرها: المعرّف والبصمة فقط (لا نتائج ولا بيانات مريض)، لكل مريض وتحليل.
 * في ذاكرة TanStack Query وحدها: تبقى بعد إغلاق النافذة والتنقل، ولا تظهر إلا للتحليل نفسه،
 * وتُمحى مع الكاش كله عند تسجيل الخروج أو دخول مستخدم آخر. لا تخزين دائم.
 */
type Attempt = { id: number; revision: string }
const ATTEMPTS = ['pending-deletes', 'lab'] as const
const attemptKey = (patientId: number, labId: number) => [...ATTEMPTS, patientId, labId] as const

function setAttempt(queryClient: QueryClient, patientId: number, attempt: Attempt, uncertain: boolean) {
  queryClient.setQueryDefaults(ATTEMPTS, { gcTime: Infinity })
  if (uncertain) queryClient.setQueryData(attemptKey(patientId, attempt.id), attempt)
  else queryClient.removeQueries({ queryKey: attemptKey(patientId, attempt.id), exact: true })
}

const UNCERTAIN = 'لم يصل رد مؤكد من الخادم، وقد يكون التحليل حُذف. «التحقق من النتيجة» يسأل الخادم دون إعادة الحذف.'
const STILL_UNCERTAIN = 'تعذّر التأكد من نتيجة الحذف (انقطع الاتصال أو تعذّر رد الخادم). النتيجة ما زالت غير مؤكدة: «التحقق من النتيجة» يسأل الخادم فقط ولا يعيد الحذف.'

type Props = {
  /** التحليل كما عُرض لحظة فتح النافذة: بصمته مجمّدة */
  lab: Lab | null
  patient: { id: number; full_name: string; code: string }
  /** بعد الحذف: إلى سجل التحاليل (من التفاصيل)، أو البقاء في السجل */
  leaveTo?: string
  onClose: () => void
  onReadDenied: () => void
}

/**
 * حذف تحليل (أرشفة) بتأكيد يذكر أثره كما ينفّذه الخادم: يختفي من السجل والجدول والمخططات وملخص آخر التحاليل،
 * وتُعاد حسابات التنبيهات المرتبطة به. لا يمس جلسة التسريب أو العلاج أو الموعد المرتبط، ولا جرعة.
 * 409 إن تغيّر منذ فتح النافذة. نتيجة غير مؤكدة لا تُعلن نجاحاً ولا فشلاً، ولا يُرسل DELETE آخر حتى يعطي GET نتيجة حاسمة.
 */
export function LabDeleteDialog({ lab, patient, leaveTo, onClose, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const contextLabel = useContextLabel()
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [checking, setChecking] = useState(false)
  const sending = useRef(false)
  const pending = useQuery<Attempt>({ queryKey: lab ? attemptKey(patient.id, lab.id) : [...ATTEMPTS, 'none'], queryFn: skipToken, gcTime: Infinity })
  const unverified = lab && pending.data?.id === lab.id ? pending.data : null
  const mutation = useMutation({ retry: false, mutationFn: (target: Attempt) => deleteLab(patient.id, target.id, target.revision) })

  function done(message: string, id: number) {
    queryClient.removeQueries({ queryKey: labKeys.one(patient.id, id) })
    if (leaveTo) void navigate(leaveTo, { replace: true })
    else onClose()
    void refreshPatient(queryClient, patient.id)
    toast.success(message)
  }

  async function verify(target: Attempt) {
    if (checking) return
    setChecking(true)
    try {
      const current = await fetchLab(patient.id, target.id)
      setAttempt(queryClient, patient.id, target, false)
      if (current.revision === target.revision) setError('لم يُحذف التحليل: تبيّن بعد التحقق أنه ما زال كما هو. يمكنك إعادة الحذف إن أردت.')
      else {
        setStale(true)
        setError('لم يُحذف التحليل، وتبيّن أنه تغيّر من مكان آخر. أغلق النافذة وراجع آخر نسخة قبل حذفه.')
        void queryClient.invalidateQueries({ queryKey: labKeys.one(patient.id, target.id) })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        setAttempt(queryClient, patient.id, target, false)
        done('تبيّن بعد التحقق أن التحليل حُذف.', target.id)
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
    if (!lab || sending.current || mutation.isPending || checking) return
    if (unverified) {
      void verify(unverified)
      return
    }
    sending.current = true
    setError(null)
    const target: Attempt = { id: lab.id, revision: lab.revision }
    // تُسجَّل قبل الإرسال: لو أُغلقت الصفحة قبل الرد تبقى غير مؤكدة، فلا يُرسل حذف ثانٍ قبل التحقق
    setAttempt(queryClient, patient.id, target, true)
    try {
      await mutation.mutateAsync(target)
      setAttempt(queryClient, patient.id, target, false)
      done('حُذف التحليل من السجل.', target.id)
    } catch (failure) {
      const apiError = toApiError(failure)
      if (isUncertain(apiError)) {
        setError(UNCERTAIN)
        return
      }
      setAttempt(queryClient, patient.id, target, false)
      if (apiError.status === 404) {
        done('كان التحليل محذوفاً من قبل.', target.id)
        return
      }
      if (apiError.kind === 'conflict') {
        setStale(true)
        void queryClient.invalidateQueries({ queryKey: labKeys.all(patient.id) })
        setError('لم يُحذف التحليل: تغيّر من مكان آخر بعد فتح هذه النافذة (ربما من جلسة التسريب المرتبطة). أغلقها وراجع آخر نسخة قبل الحذف.')
        return
      }
      if (apiError.kind === 'forbidden') {
        setStale(true)
        setError('لم يُحذف التحليل: حسابك لا يملك صلاحية الحذف.')
        // رفض الحذف: يُعاد فحص القراءة نفسها. إن رُفضت أيضاً تُغلق النافذة وتُخفى بيانات التحاليل
        try {
          await fetchLab(patient.id, target.id)
        } catch (check) {
          if (toApiError(check).status === 403) {
            setError(null)
            onReadDenied()
          }
        }
        return
      }
      if (apiError.kind === 'unauthenticated') {
        setError('انتهت جلسة الدخول ولم يُحذف التحليل.')
        return
      }
      setError('لم يُحذف التحليل. أعد المحاولة بعد قليل.')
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

  return (
    <ConfirmDialog
      open={lab !== null}
      title="حذف التحليل من السجل؟"
      confirmLabel={unverified ? 'التحقق من النتيجة' : 'حذف التحليل'}
      pending={mutation.isPending || checking}
      error={error ?? (unverified ? UNCERTAIN : null)}
      confirmDisabled={stale}
      onConfirm={() => void confirm()}
      onCancel={close}
    >
      {lab && (
        <>
          <p>
            <span className="font-semibold text-navy-800">{patient.full_name}</span> · <bdi className="tabular-nums">{patient.code}</bdi>
            <br />
            تحليل {formatDay(lab.panel_date)} · {contextLabel(lab.context)} · {lab.results.length} نتيجة
          </p>
          <ul className="list-disc space-y-1 ps-5">
            <li>يختفي من سجل التحاليل والجدول الزمني والمخططات، ومن «آخر التحاليل» في النظرة العامة إن كان أحدثها.</li>
            <li>تُعاد حسابات التنبيهات: ما أطلقه هذا التحليل يُغلق، وقد يعود تنبيه نقص تحاليل موعد التسريب.</li>
            <li>
              {lab.infusion
                ? `جلسة التسريب المرتبطة (${lab.infusion.infusion_date ? formatDay(lab.infusion.infusion_date, { weekday: false }) : 'بلا تاريخ'}) تبقى كما هي، ولا تعود تعرض قيم هذا التحليل.`
                : 'لا جلسة تسريب مرتبطة.'}
            </li>
            <li>لا يُمس العلاج ولا أي موعد ولا جرعة. يبقى أثر التحليل في سجل التدقيق.</li>
          </ul>
          <p className="font-medium text-navy-800">لا يمكن التراجع عن الحذف من هذه الشاشة.</p>
        </>
      )}
    </ConfirmDialog>
  )
}
