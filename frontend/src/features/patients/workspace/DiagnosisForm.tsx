import { useEffect, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import type { Work } from '../../../lib/useWorkGuard'
import type { Lookups } from '../../lookups/api'
import { isUncertain, newAttemptKey } from '../api'
import { diagnosisTarget, isDiagnosisChanged, recordKeys, saveDiagnosis, type DiagnosisTarget, type PatientRecord } from '../records/api'
import { DiagnosisConflict } from '../records/DiagnosisConflict'
import { useDiagnosisConflict } from '../records/useDiagnosisConflict'
import { currentDiagnosis } from '../records/display'
import { formFromRecord, newDiagnosisForm } from '../records/editValues'
import { diagnosisFormSchema, formPathForServerKey, labelForPath, toDiagnosisPayload, type PatientFormValues, type UpdateBody } from '../registration/patientValues'
import { BasisSection, DiagnosisSection } from '../registration/sections'
import { createDiagnosis, refreshPatient } from './api'
import { primaryAction, quietAction } from './styles'

export type DiagnosisMode = 'correct' | 'new'

const COPY: Record<DiagnosisMode, { title: string; hint: string; save: string; done: string }> = {
  correct: {
    title: 'تصحيح التشخيص الحالي',
    hint: 'لتصحيح خطأ إدخال أو استكمال ما لم يُسجَّل. يُعدَّل التشخيص الحالي نفسه، ولا يُضاف تشخيص إلى السجل.',
    save: 'حفظ التصحيح',
    done: 'حُفظ تصحيح التشخيص الحالي.',
  },
  new: {
    title: 'تسجيل تشخيص جديد',
    hint: 'لتغيّر التشخيص فعلاً (مثل تطوّر المرض). يصبح الجديد هو الحالي، ويبقى السابق في سجل التشخيصات كما هو.',
    save: 'تسجيل التشخيص الجديد',
    done: 'سُجّل التشخيص الجديد، وبقي السابق في سجل التشخيصات.',
  },
}

type Status = { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'uncertain'; again: boolean } | { kind: 'changed' }

/**
 * التشخيص وأساسه (القسمان 05 و06 بمكوّنات التسجيل وتحققها). نتائج الفحوص في تبويبها.
 * correct: PUT على التشخيص الحالي كما كان عند فتح النموذج (معرّفه وبصمته). تحديث الملف لا ينقل التصحيح
 * إلى تشخيص آخر، والخادم يرفض (409) تصحيحاً لنسخة تغيّرت بعده، فيراجع الطبيب آخر نسخة ثم يقرر.
 * new: POST بمفتاح محاولة ثابت، فلا يتكرر بعد انقطاع.
 */
export function DiagnosisForm({ patient, lookups, mode, onDone, onCancel, onWorkChange }: {
  patient: PatientRecord
  lookups: Lookups
  mode: DiagnosisMode
  onDone: () => void
  onCancel: () => void
  onWorkChange: (work: Work) => void
}) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const sending = useRef(false)
  // المحاولة نفسها (المفتاح والطلب) تبقى حتى يتأكد الحفظ: الإعادة ترسلها كما هي
  const attempt = useRef<{ key: string; body: UpdateBody } | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  // يُلتقط مرة عند الفتح، ولا يتغيّر إلا بقرار صريح بعد مراجعة التعارض
  const [target, setTarget] = useState<DiagnosisTarget | null>(() => (mode === 'correct' ? diagnosisTarget(currentDiagnosis(patient)) : null))
  const { conflict, review, clear } = useDiagnosisConflict(patient.id)
  const copy = COPY[mode]

  const [schema] = useState(() => diagnosisFormSchema())
  const form = useForm<PatientFormValues>({
    defaultValues: mode === 'correct' ? formFromRecord(patient) : newDiagnosisForm(patient),
    resolver: zodResolver(schema),
    shouldFocusError: false,
  })

  const mutation = useMutation({
    retry: false,
    mutationFn: async ({ body, to }: { body: UpdateBody; to: DiagnosisTarget | null }) => {
      if (mode === 'correct' && to) return { record: await saveDiagnosis(patient.id, to, body), replayed: false }
      if (!attempt.current) attempt.current = { key: newAttemptKey(), body }
      return createDiagnosis(patient.id, attempt.current.body, attempt.current.key)
    },
  })

  const uncertain = status.kind === 'uncertain'
  const changed = status.kind === 'changed'
  const work: Work = mutation.isPending ? 'pending' : uncertain ? 'uncertain' : form.formState.isDirty && !mutation.isSuccess ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  function send(body: UpdateBody, to: DiagnosisTarget | null = target) {
    if (sending.current) return
    sending.current = true
    mutation.mutate({ body, to }, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: ({ record, replayed }) => {
        attempt.current = null
        queryClient.setQueryData(recordKeys.patient(patient.id), record)
        void refreshPatient(queryClient, patient.id)
        toast.success(replayed ? 'تبيّن أن التشخيص الجديد سُجّل في المحاولة السابقة، ولم يُكرَّر.' : copy.done)
        onDone()
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (mode === 'new' && isUncertain(apiError)) {
          setStatus((previous) => ({ kind: 'uncertain', again: previous.kind === 'uncertain' }))
          return
        }
        attempt.current = null
        if (mode === 'correct' && isDiagnosisChanged(apiError)) {
          setStatus({ kind: 'changed' })
          void review()
          return
        }
        if (apiError.kind === 'validation') {
          const values = form.getValues()
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(`diagnosis.${key}`, values, []) ?? 'diagnosis'
            form.setError(path as FieldPath<PatientFormValues>, { type: 'server', message: localizeServerMessage(messages[0] ?? '', key, labelForPath(path)) })
          }
          setStatus({ kind: 'error', message: 'لم يُحفظ التشخيص. راجع الحقول المعلّمة.' })
          focusFirstInvalid(formRef.current)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          setStatus({ kind: 'error', message: 'انتهت الجلسة، فلم يُحفظ التشخيص. سجّل الدخول ثم أعد المحاولة.' })
          return
        }
        if (apiError.kind === 'conflict') {
          setStatus({ kind: 'error', message: 'تبيّن أن هذه المحاولة حُفظت ثم تغيّر السجل بعدها. راجع سجل التشخيصات قبل الإعادة.' })
          return
        }
        setStatus({ kind: 'error', message: `لم يُحفظ التشخيص. ${apiError.message}` })
      },
    })
  }

  function submit(values: PatientFormValues) {
    if (sending.current || uncertain || changed) return
    setStatus({ kind: 'idle' })
    attempt.current = null
    send(toDiagnosisPayload(values))
  }

  /** بعد المراجعة: قيم النموذج كما هي، على آخر نسخة من التشخيص نفسه */
  function saveMine(latest: PatientRecord) {
    const next = diagnosisTarget(currentDiagnosis(latest))
    if (!next || next.id !== target?.id) return
    setTarget(next)
    clear()
    setStatus({ kind: 'idle' })
    void form.handleSubmit((values) => send(toDiagnosisPayload(values), next), () => focusFirstInvalid(formRef.current))()
  }

  /** بعد المراجعة: ترك قيم النموذج، والتصحيح يبدأ من آخر نسخة (أو من التشخيص الحالي الجديد) */
  function takeLatest(latest: PatientRecord) {
    setTarget(diagnosisTarget(currentDiagnosis(latest)))
    form.reset(formFromRecord(latest))
    clear()
    setStatus({ kind: 'idle' })
  }

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-labelledby="diagnosis-form-title"
        onSubmit={(event) => void form.handleSubmit(submit, () => focusFirstInvalid(formRef.current))(event)}
        className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-myelin-500/30 sm:p-6"
      >
        <div>
          <h2 id="diagnosis-form-title" className="font-display text-lg font-semibold">
            {copy.title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-navy-800/65">{copy.hint}</p>
        </div>

        {status.kind === 'error' && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {status.message}
          </div>
        )}
        {changed && conflict && target && (
          <DiagnosisConflict
            conflict={conflict}
            target={target}
            busy={mutation.isPending}
            onRetryReview={() => void review()}
            onSaveMine={saveMine}
            onTakeLatest={takeLatest}
          />
        )}
        {status.kind === 'uncertain' && (
          <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold">لم يتأكد تسجيل التشخيص الجديد.</p>
                <p>«التحقق وإكمال الحفظ» يرسل المحاولة نفسها: إن كانت قد حُفظت يعيدها الخادم ولا يكرر التشخيص.</p>
                {status.again && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
              </div>
            </div>
            <button
              type="button"
              disabled={mutation.isPending}
              onClick={() => attempt.current && send(attempt.current.body)}
              className={primaryAction}
            >
              {mutation.isPending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ التحقق…' : 'التحقق وإكمال الحفظ'}
            </button>
          </div>
        )}

        <fieldset disabled={mutation.isPending || uncertain} className="min-w-0 space-y-6">
          <legend className="sr-only">{copy.title}</legend>
          <section aria-labelledby="diagnosis-form-05" className="space-y-3">
            <h3 id="diagnosis-form-05" className="text-sm font-semibold text-navy-800/80">
              التشخيص ونمط المرض
            </h3>
            <DiagnosisSection lookups={lookups} mode="edit" />
          </section>
          <section aria-labelledby="diagnosis-form-06" className="space-y-3 border-t border-navy-800/[0.06] pt-5">
            <h3 id="diagnosis-form-06" className="text-sm font-semibold text-navy-800/80">
              أساس التشخيص
            </h3>
            <BasisSection lookups={lookups} mode="edit" />
          </section>
        </fieldset>

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.06] pt-5">
          <button type="button" onClick={onCancel} disabled={mutation.isPending} className={quietAction}>
            إلغاء
          </button>
          <button type="submit" disabled={mutation.isPending || uncertain || changed} className={`${primaryAction} min-w-40`}>
            {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {mutation.isPending ? 'جارٍ الحفظ…' : copy.save}
          </button>
        </div>
      </form>
    </FormProvider>
  )
}
