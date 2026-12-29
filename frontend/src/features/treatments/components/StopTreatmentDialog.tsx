import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { toApiError } from '../../../lib/apiError'
import { clinicToday } from '../../../lib/format'
import { formatDay } from '../../appointments/dates'
import type { Lookups } from '../../lookups/api'
import { isUncertain } from '../../patients/api'
import { fetchTreatment, refreshAfterTreatment, treatmentKeys, updateTreatment, type Treatment } from '../api'
import { sameValue } from '../../visits/visitMerge'
import { StopFields } from './StopFields'
import { stopPayload, toTreatmentPayload, treatmentToForm, validateStop, type StopValues, type TreatmentBody } from '../treatmentValues'

type Props = {
  /** العلاج الحالي كما عُرض لحظة فتح النافذة: بصمته مجمّدة */
  treatment: Treatment | null
  patient: { id: number; full_name: string; code: string }
  lookups: Lookups
  onClose: () => void
  onStopped: (treatment: Treatment) => void
  /** رفض الخادم قراءة العلاج (403) */
  onReadDenied: () => void
}

type Values = StopValues

/**
 * إيقاف علاج حالي: PUT للسجل نفسه (is_current=false) مع تاريخ الإيقاف وسببه صراحةً، وبقية القيم كما هي.
 * لا حذف، ولا سجل جديد، ولا تغيير لعلاج آخر أو لزيارة، ولا إلغاء لمواعيد التسريب: التنبيه منها من الخادم.
 */
export function StopTreatmentDialog({ treatment, patient, lookups, onClose, onStopped, onReadDenied }: Props) {
  const queryClient = useQueryClient()
  const today = clinicToday()
  const [values, setValues] = useState<Values>(() => ({ stop_date: '', stop_reason: '', switch_type: '', notes: treatment?.notes ?? '' }))
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({})
  const [error, setError] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [checking, setChecking] = useState(false)
  const sent = useRef<TreatmentBody | null>(null)
  const mutation = useMutation({ retry: false, mutationFn: (body: TreatmentBody) => updateTreatment(patient.id, treatment?.id ?? 0, body) })

  function succeed(updated: Treatment) {
    sent.current = null
    queryClient.setQueryData(treatmentKeys.one(patient.id, updated.id), updated)
    void refreshAfterTreatment(queryClient, patient.id)
    toast.success('أُوقف العلاج، وبقي في السجل علاجاً سابقاً.')
    onStopped(updated)
  }

  function validate(): boolean {
    const next = validateStop(values, treatment?.start_date ?? null, today)
    setErrors(next)
    return Object.keys(next).length === 0
  }

  async function verify() {
    const body = sent.current
    if (!treatment || !body || checking) return
    setChecking(true)
    try {
      const fresh = await fetchTreatment(patient.id, treatment.id)
      if (fresh.revision === treatment.revision) {
        sent.current = null
        setUncertain(false)
        setError('تبيّن بعد التحقق أن العلاج لم يُوقف. يمكنك تأكيد الإيقاف مجدداً.')
      } else if (sameValue({ ...body, revision: null }, { ...toTreatmentPayload(treatmentToForm(fresh), lookups.medications), revision: null })) {
        setUncertain(false)
        succeed(fresh)
      } else {
        sent.current = null
        setUncertain(false)
        setStale(true)
        setError('تغيّر العلاج من مكان آخر، ولم يتأكد أن الإيقاف حُفظ كما أرسلته. أغلق النافذة وراجع آخر نسخة.')
        void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
      }
    } catch (failure) {
      const apiError = toApiError(failure)
      if (apiError.status === 404) {
        setUncertain(false)
        setStale(true)
        setError('حُذف هذا العلاج من مكان آخر.')
      } else if (apiError.status === 403) {
        setUncertain(false)
        onReadDenied()
      } else setError('ما زالت نتيجة الإيقاف غير مؤكدة. «التحقق من النتيجة» يقرأ العلاج فقط ولا يعيد الإرسال.')
    } finally {
      setChecking(false)
    }
  }

  function confirm() {
    if (!treatment || mutation.isPending || checking) return
    if (uncertain) {
      void verify()
      return
    }
    if (!validate()) return
    setError(null)
    const body = Object.freeze(stopPayload(treatment, values, lookups.medications))
    sent.current = body
    mutation.mutate(body, {
      onSuccess: succeed,
      onError: (failure) => {
        const apiError = toApiError(failure)
        if (isUncertain(apiError)) {
          setUncertain(true)
          setError('لم يصل رد مؤكد من الخادم، وقد يكون العلاج أُوقف. «التحقق من النتيجة» يقرأ العلاج ولا يعيد الإرسال.')
          return
        }
        sent.current = null
        if (apiError.kind === 'conflict') {
          setStale(true)
          setError('لم يُوقف العلاج: عُدّل من محطة أخرى بعد فتح هذه النافذة (ربما أُوقف). أغلقها وراجع آخر نسخة.')
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
        } else if (apiError.status === 404) {
          setStale(true)
          setError('لم يُوقف العلاج: حُذف من مكان آخر.')
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.all(patient.id) })
        } else if (apiError.kind === 'forbidden') {
          setStale(true)
          setError('لم يُوقف العلاج: حسابك لا يملك صلاحية إدارة العلاجات.')
          void queryClient.invalidateQueries({ queryKey: treatmentKeys.one(patient.id, treatment.id) })
        } else if (apiError.kind === 'validation') {
          const fields = apiError.fieldErrors
          setErrors({ stop_date: fields.stop_date?.[0], stop_reason: fields.stop_reason?.[0], notes: fields.notes?.[0] })
          setError('لم يُوقف العلاج. راجع الحقول المعلّمة.')
        } else setError(`لم يُوقف العلاج. ${apiError.message}`)
      },
    })
  }

  function close() {
    if (mutation.isPending || checking) return
    onClose()
  }

  return (
    <ConfirmDialog
      open={treatment !== null}
      title="إيقاف العلاج"
      confirmLabel={uncertain ? 'التحقق من النتيجة' : 'إيقاف العلاج'}
      pending={mutation.isPending || checking}
      error={error}
      confirmDisabled={stale}
      onConfirm={confirm}
      onCancel={close}
    >
      {treatment && (
        <div className="space-y-3">
          <p>
            <span className="font-semibold text-navy-800">{patient.full_name}</span> · <bdi className="tabular-nums">{patient.code}</bdi>
            <br />
            <bdi dir="auto" className="font-semibold">
              {treatment.medication_name}
            </bdi>{' '}
            · {treatment.start_date ? `بدأ ${formatDay(treatment.start_date)}` : 'بلا تاريخ بدء'}
            {treatment.dose_regimen ? (
              <>
                {' '}
                · الجرعة المسجّلة: <bdi dir="auto">{treatment.dose_regimen}</bdi>
              </>
            ) : null}
          </p>
          <StopFields
            values={values}
            errors={errors}
            onChange={(key, value) => {
              setValues((current) => ({ ...current, [key]: value }))
              setErrors((current) => ({ ...current, [key]: undefined }))
            }}
            lookups={lookups}
            startDate={treatment.start_date ?? null}
            today={today}
            disabled={mutation.isPending || checking || uncertain || stale}
          />
          <ul className="list-disc space-y-1 ps-5 text-navy-800/80">
            <li>يصبح العلاج «سابقاً» بهذا التاريخ والسبب، ويبقى السجل نفسه بكل قيمه. لا يُحذف ولا يُنشأ سجل جديد.</li>
            <li>لا يتغير أي علاج حالي آخر، ولا الزيارات السابقة.</li>
            <li>لا تُلغى مواعيد التسريب تلقائياً. إن بقي موعد تسريب قادم بعد إيقاف Rituximab يُظهر النظام تنبيهاً للمراجعة.</li>
          </ul>
        </div>
      )}
    </ConfirmDialog>
  )
}
