import { useEffect, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, PenLine, RotateCcw, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, useWatch, type FieldPath } from 'react-hook-form'
import { toast } from 'sonner'
import { SelectField } from '../../../components/form/fields'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { toApiError } from '../../../lib/apiError'
import { formatPartialDate } from '../../../lib/format'
import { localizeServerMessage } from '../../../lib/serverMessages'
import type { Work } from '../../../lib/useWorkGuard'
import type { DiagnosticTestRule, Lookups } from '../../lookups/api'
import { useLookupLabel } from '../../lookups/hooks'
import { isUncertain, newAttemptKey, type JsonBody } from '../api'
import { testRow, testUpdateBody } from '../registration/patientValues'
import { DiagnosticTestCard } from '../registration/sections'
import { createDiagnosticTest, refreshPatient, updateDiagnosticTest, type DiagnosticTestRecord } from './api'
import { primaryAction, quietAction, smallAction } from './styles'
import { blockingResult, emptyTestForm, testFormSchema, valuesFromTest, type TestFormValues } from './testValues'

export type TestTarget = { kind: 'new' } | { kind: 'correct'; record: DiagnosticTestRecord }

type Status = { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'uncertain'; again: boolean }

const FIELD_LABELS: Record<string, string> = {
  result: 'النتيجة',
  method: 'الطريقة',
  test_date: 'تاريخ الفحص',
  kflc_index: 'قيمة مشعر KFLC',
  rnfl_right_um: 'RNFL يمين',
  rnfl_left_um: 'RNFL يسار',
  notes: 'ملاحظات الفحص',
}

/**
 * إضافة نتيجة فحص أو تصحيح سجل محفوظ، ببطاقة التسجيل نفسها وقواعدها.
 * الإضافة: POST بمفتاح محاولة ثابت. التصحيح: PUT بكل الحقول. الخادم يبقى مرجع قاعدة عدم الإعادة.
 */
export function DiagnosticTestForm({ patientId, lookups, tests, target, onDone, onCancel, onCorrect, onWorkChange }: {
  patientId: number
  lookups: Lookups
  tests: DiagnosticTestRecord[]
  target: TestTarget
  onDone: () => void
  onCancel: () => void
  /** فتح السجل الإيجابي الموجود للتصحيح بدل إضافة نتيجة ثانية */
  onCorrect: (record: DiagnosticTestRecord) => void
  onWorkChange: (work: Work) => void
}) {
  const queryClient = useQueryClient()
  const label = useLookupLabel()
  const formRef = useRef<HTMLFormElement>(null)
  const sending = useRef(false)
  const attempt = useRef<{ key: string; body: JsonBody } | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const rules = lookups.diagnostic_tests
  const correcting = target.kind === 'correct' ? target.record : null

  const [schema] = useState(() => testFormSchema(rules))
  const form = useForm<TestFormValues>({
    defaultValues: (() => {
      if (!correcting) return emptyTestForm(rules)
      const values = emptyTestForm(rules, correcting.test_type)
      values.tests[correcting.test_type] = valuesFromTest(correcting)
      return values
    })(),
    resolver: zodResolver(schema),
    shouldFocusError: false,
  })
  const testType = useWatch({ control: form.control, name: 'test_type' })
  const rule: DiagnosticTestRule | undefined = rules.find((candidate) => candidate.code === testType)
  const blocking = !correcting && rule ? blockingResult(tests, rule) : null
  const testName = (code: string) => label('diagnostic_test', code) ?? code

  const mutation = useMutation({
    retry: false,
    mutationFn: async (values: TestFormValues) => {
      const current = rules.find((candidate) => candidate.code === values.test_type)
      if (!current) throw new Error('unknown test')
      const test = values.tests[current.code]
      if (correcting) return { record: await updateDiagnosticTest(patientId, correcting.id, testUpdateBody(test, current)), replayed: false }
      if (!attempt.current) attempt.current = { key: newAttemptKey(), body: testRow(test, current) ?? { test_type: current.code } }
      return createDiagnosticTest(patientId, attempt.current.body, attempt.current.key)
    },
  })

  const uncertain = status.kind === 'uncertain'
  // فحص لا يُعاد: لا شيء يُدخل أو يُحفظ، فالإلغاء أو المغادرة لا تُفقد عملاً
  const work: Work = mutation.isPending ? 'pending' : uncertain ? 'uncertain' : form.formState.isDirty && !mutation.isSuccess && !blocking ? 'dirty' : 'clean'
  useEffect(() => onWorkChange(work), [work, onWorkChange])
  useEffect(() => () => onWorkChange('clean'), [onWorkChange])

  function send(values: TestFormValues) {
    if (sending.current) return
    sending.current = true
    mutation.mutate(values, {
      onSettled: () => {
        sending.current = false
      },
      onSuccess: ({ replayed }) => {
        attempt.current = null
        void refreshPatient(queryClient, patientId)
        toast.success(correcting ? 'حُفظ تصحيح الفحص.' : replayed ? 'تبيّن أن الفحص حُفظ في المحاولة السابقة، ولم يُكرَّر.' : 'حُفظت نتيجة الفحص.')
        onDone()
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (!correcting && isUncertain(apiError)) {
          setStatus((previous) => ({ kind: 'uncertain', again: previous.kind === 'uncertain' }))
          return
        }
        attempt.current = null
        if (apiError.kind === 'validation') {
          let unplaced: string | null = null
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const message = localizeServerMessage(messages[0] ?? '', key, FIELD_LABELS[key] ?? null)
            if (key === 'test_type') {
              // قاعدة عدم الإعادة أو نوع غير مقبول: تُعرض فوق النموذج، فلا تخص حقلاً واحداً
              unplaced = message
              continue
            }
            const path = key in FIELD_LABELS ? `tests.${values.test_type}.${key}` : null
            if (path) form.setError(path as FieldPath<TestFormValues>, { type: 'server', message })
            else unplaced ??= message
          }
          setStatus({ kind: 'error', message: unplaced ? `لم يُحفظ الفحص. ${unplaced}` : 'لم يُحفظ الفحص. راجع الحقول المعلّمة.' })
          focusFirstInvalid(formRef.current)
          return
        }
        if (apiError.kind === 'unauthenticated') {
          setStatus({ kind: 'error', message: 'انتهت الجلسة، فلم يُحفظ الفحص. سجّل الدخول ثم أعد المحاولة.' })
          return
        }
        if (apiError.status === 404) {
          setStatus({ kind: 'error', message: 'لم يعد هذا السجل موجوداً، ربما حُذف. حدّث القائمة.' })
          void refreshPatient(queryClient, patientId)
          return
        }
        if (apiError.kind === 'conflict') {
          setStatus({ kind: 'error', message: 'تبيّن أن هذه المحاولة حُفظت ثم تغيّر السجل بعدها. راجع سجل الفحوص قبل الإعادة.' })
          return
        }
        setStatus({ kind: 'error', message: `لم يُحفظ الفحص. ${apiError.message}` })
      },
    })
  }

  function submit(values: TestFormValues) {
    if (sending.current || uncertain || blocking) return
    setStatus({ kind: 'idle' })
    attempt.current = null
    send(values)
  }

  const typeOptions = rules.map((candidate) => ({ value: candidate.code, label: testName(candidate.code) }))
  const title = correcting ? `تصحيح ${testName(correcting.test_type)}` : 'إضافة نتيجة فحص'

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-labelledby="test-form-title"
        onSubmit={(event) => void form.handleSubmit(submit, () => focusFirstInvalid(formRef.current))(event)}
        className="space-y-5 rounded-2xl bg-white p-5 ring-1 ring-myelin-500/30 sm:p-6"
      >
        <div>
          <h2 id="test-form-title" className="font-display text-lg font-semibold">
            {title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-navy-800/65">
            {correcting
              ? 'لتصحيح خطأ إدخال في هذا السجل نفسه. «لم يُجرَ» يمسح التاريخ والطريقة والقيم.'
              : 'تُسجَّل النتيجة كما وردت في التقرير، دون تفسير. يبقى كل فحص سابق في السجل.'}
          </p>
        </div>

        {status.kind === 'error' && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm font-medium text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {status.message}
          </div>
        )}
        {status.kind === 'uncertain' && (
          <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold">لم يتأكد حفظ الفحص.</p>
                <p>«التحقق وإكمال الحفظ» يرسل المحاولة نفسها: إن كانت قد حُفظت يعيدها الخادم ولا يكرر الفحص.</p>
                {status.again && <p className="font-medium">ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.</p>}
              </div>
            </div>
            <button type="button" disabled={mutation.isPending} onClick={() => send(form.getValues())} className={primaryAction}>
              {mutation.isPending ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ التحقق…' : 'التحقق وإكمال الحفظ'}
            </button>
          </div>
        )}

        <fieldset disabled={mutation.isPending || uncertain} className="min-w-0 space-y-4">
          <legend className="sr-only">{title}</legend>
          {!correcting && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <SelectField name="test_type" label="الفحص" required options={typeOptions} placeholder="اختر الفحص" ltrOptions />
            </div>
          )}

          {blocking && rule && (
            <div role="status" className="space-y-3 rounded-2xl bg-navy-600/[0.06] p-4 text-sm leading-relaxed text-navy-800 ring-1 ring-navy-600/15">
              <p>
                سُجّلت لهذا الفحص نتيجة <strong>{label('diagnostic_test_result', blocking.result)}</strong>
                {blocking.test_date ? ` بتاريخ ${formatPartialDate(blocking.test_date)}` : ''}، وهو لا يُعاد بعدها وفق قواعد النظام. إن كانت
                خطأ إدخال فصحّح السجل الموجود.
              </p>
              <button type="button" className={smallAction} onClick={() => onCorrect(blocking)}>
                <PenLine className="size-4" aria-hidden="true" />
                تصحيح السجل الموجود
              </button>
            </div>
          )}

          {rule && !blocking && <DiagnosticTestCard key={rule.code} lookups={lookups} rule={rule} />}
        </fieldset>

        <div className="flex flex-wrap justify-end gap-3 border-t border-navy-800/[0.06] pt-5">
          <button type="button" onClick={onCancel} disabled={mutation.isPending} className={quietAction}>
            إلغاء
          </button>
          <button type="submit" disabled={mutation.isPending || uncertain || blocking !== null} className={`${primaryAction} min-w-36`}>
            {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {mutation.isPending ? 'جارٍ الحفظ…' : correcting ? 'حفظ التصحيح' : 'حفظ الفحص'}
          </button>
        </div>
      </form>
    </FormProvider>
  )
}
