import { useEffect, useMemo, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CircleAlert, Info, LoaderCircle } from 'lucide-react'
import { FormProvider, useForm, type FieldErrors } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { Section } from '../../../components/form/Section'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { usePageTitle } from '../../../lib/usePageTitle'
import { useWorkGuard } from '../../../lib/useWorkGuard'
import type { Lookups } from '../../lookups/api'
import { useLookups } from '../../lookups/hooks'
import { patientKeys } from '../api'
import { formPathForServerKey, labelForPath, patientFormSchema, sectionOf, toUpdatePayload, type PatientFormValues, type SectionId } from '../registration/patientValues'
import { ConsentSection, CoreFields, ListsSection, PersonalSection } from '../registration/sections'
import { recordKeys, updatePatient, type PatientRecord } from './api'
import { backLink, parseId } from './display'
import { formFromRecord } from './editValues'
import { usePatient } from './hooks'
import { NotFound } from './PatientProfilePage'

type EditSection = { id: Extract<SectionId, 'core' | 'personal' | 'lists' | 'consent'>; number: string; title: string; description: string; Body: typeof CoreFields }

const SECTIONS: EditSection[] = [
  { id: 'core', number: '01', title: 'البيانات الأساسية', description: 'الهوية والمستشفى وتاريخ التسجيل.', Body: CoreFields },
  { id: 'personal', number: '02', title: 'المعلومات الشخصية والاجتماعية', description: 'التواصل والسكن والعمل والقياسات وحالة المتابعة.', Body: PersonalSection },
  { id: 'lists', number: '03', title: 'السوابق المرضية والحساسية والأدوية', description: '«لم يُسجّل» يبقى مختلفاً عن «لا يوجد».', Body: ListsSection },
  { id: 'consent', number: '04', title: 'الموافقة البحثية', description: 'موافقة صريحة. نسخة الموافقة الموقّعة من المرفقات.', Body: ConsentSection },
]

function errorPaths(errors: FieldErrors, prefix = ''): string[] {
  const paths: string[] = []
  for (const [key, value] of Object.entries(errors)) {
    if (!value || typeof value !== 'object') continue
    const path = prefix ? `${prefix}.${key}` : key
    if ('message' in value && typeof value.message === 'string') paths.push(path)
    else paths.push(...errorPaths(value as FieldErrors, path))
  }
  return paths
}

export default function PatientEditPage() {
  usePageTitle('تعديل بيانات المريض')
  const id = parseId(useParams().patientId)
  const patient = usePatient(id)
  const lookups = useLookups()

  if (id === null) return <NotFound />

  return (
    <div className="mx-auto max-w-4xl">
      <Link to={`/patients/${id}`} className={backLink}>
        <ArrowRight className="size-4" aria-hidden="true" />
        العودة إلى ملف المريض
      </Link>
      <h1 id="edit-patient-heading" className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
        تعديل بيانات المريض
      </h1>

      {patient.isPending || lookups.isPending ? (
        <div role="status" aria-label="جارٍ تحميل بيانات المريض" className="mt-4 space-y-4">
          <Skeleton className="h-72 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : patient.isError ? (
        toApiError(patient.error).status === 404 ? (
          <NotFound />
        ) : (
          <Card className="mt-4">
            <InlineError message={`تعذّر تحميل بيانات المريض. ${patient.error.message}`} onRetry={() => void patient.refetch()} />
          </Card>
        )
      ) : lookups.isError ? (
        <Card className="mt-4">
          <InlineError message={`تعذّر تحميل القوائم. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : (
        // القيم الأولى من المحفوظ عند فتح الصفحة. تحديث الملف في الخلفية لا يمسح ما يُكتب
        <EditForm key={patient.data.id} record={patient.data} lookups={lookups.data} />
      )}
    </div>
  )
}

function EditForm({ record, lookups }: { record: PatientRecord; lookups: Lookups }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const formRef = useRef<HTMLFormElement>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])
  const schema = useMemo(() => patientFormSchema([], 'edit'), [])
  const defaults = useMemo(() => formFromRecord(record), [record])

  const form = useForm<PatientFormValues>({
    defaultValues: defaults,
    resolver: zodResolver(schema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false,
  })
  const { formState, handleSubmit, setError } = form

  const mutation = useMutation({ mutationFn: (values: PatientFormValues) => updatePatient(record.id, toUpdatePayload(values)), retry: false })

  const { dialog } = useWorkGuard({
    page: mutation.isPending ? 'pending' : formState.isDirty && !mutation.isSuccess ? 'dirty' : 'clean',
  })

  // بعد الحفظ تصبح الصفحة «نظيفة» في عرض أول، ثم يُنتقل إلى الملف دون تحذير مغادرة
  useEffect(() => {
    if (mutation.isSuccess) void navigate(`/patients/${record.id}`)
  }, [mutation.isSuccess, navigate, record.id])

  const paths = errorPaths(formState.errors)
  const counts = paths.reduce<Record<string, number>>((all, path) => ({ ...all, [sectionOf(path)]: (all[sectionOf(path)] ?? 0) + 1 }), {})
  const totalErrors = paths.length + generalErrors.length

  function submit(values: PatientFormValues) {
    if (mutation.isPending) return
    setBanner(null)
    setGeneralErrors([])
    mutation.mutate(values, {
      onSuccess: (saved) => {
        queryClient.setQueryData(recordKeys.patient(saved.id), saved)
        void queryClient.invalidateQueries({ queryKey: patientKeys.all })
        void queryClient.invalidateQueries({ queryKey: ['alerts'] })
        toast.success('حُفظت تعديلات بيانات المريض.')
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (apiError.kind === 'validation') {
          const general: string[] = []
          const fields: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(key, values, [])
            const message = localizeServerMessage(messages[0] ?? '', key, path ? labelForPath(path) : null)
            if (path) {
              setError(path as keyof PatientFormValues, { type: 'server', message })
              fields.push(path)
            } else {
              general.push(message)
            }
          }
          setGeneralErrors(general)
          setBanner('لم تُحفظ التعديلات. راجع الحقول المعلّمة، وبقية ما أدخلته باقٍ في النموذج.')
          focusFirstInvalid(formRef.current)
          return
        }
        if (apiError.kind === 'forbidden') {
          setBanner('لم تُحفظ التعديلات: حسابك لا يملك صلاحية تعديل بيانات المرضى.')
          return
        }
        if (apiError.status === 404) {
          setBanner('لم تُحفظ التعديلات: لم يعد سجل هذا المريض موجوداً (ربما حُذف).')
          return
        }
        if (apiError.kind === 'unauthenticated') {
          toast.error('انتهت الجلسة ولم تُحفظ التعديلات. سجّل الدخول ثم أعد التعديل.')
          return
        }
        // التعديل يرسل الحالة كاملة، فإعادته بعد انقطاع لا تكرر شيئاً
        setBanner(`لم يتأكد حفظ التعديلات. ${apiError.message} أعد الحفظ: الإعادة آمنة ولا تكرر شيئاً.`)
      },
    })
  }

  return (
    <FormProvider {...form}>
      <p className="mt-1 text-sm leading-relaxed text-navy-800/65">
        <bdi className="font-semibold tabular-nums">{record.code}</bdi> · {record.full_name}
      </p>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-mist-100/70 px-3 py-2.5 text-sm leading-relaxed text-navy-800/75">
        <Info className="mt-0.5 size-4 shrink-0 text-myelin-600" aria-hidden="true" />
        هنا البيانات الأساسية وقوائمها. التشخيص وتاريخ المرض والفحوص تُعدَّل من شاشاتها السريرية، ولا يغيّرها هذا الحفظ.
      </p>

      <form
        ref={formRef}
        noValidate
        aria-labelledby="edit-patient-heading"
        onSubmit={(event) => void handleSubmit(submit, () => focusFirstInvalid(formRef.current))(event)}
        className="mt-4 space-y-3"
      >
        {banner && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">{banner}</p>
              {generalErrors.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          </div>
        )}

        <fieldset disabled={mutation.isPending || mutation.isSuccess} className="min-w-0 space-y-3">
          <legend className="sr-only">بيانات المريض</legend>
          {SECTIONS.map(({ id, number, title, description, Body }) => (
            <Section
              key={id}
              id={`section-${id}`}
              number={number}
              title={title}
              description={description}
              kind={id === 'core' ? 'required' : 'optional'}
              open
              errorCount={counts[id] ?? 0}
            >
              <Body lookups={lookups} mode="edit" />
            </Section>
          ))}
        </fieldset>

        <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-t-xl lg:px-4">
          <div className="flex flex-wrap items-center justify-end gap-3">
            {totalErrors > 0 && (
              <p className="me-auto text-sm font-medium text-crimson-600" aria-live="polite">
                {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
              </p>
            )}
            <Link
              to={`/patients/${record.id}`}
              className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
            >
              إلغاء
            </Link>
            <button
              type="submit"
              disabled={mutation.isPending || mutation.isSuccess}
              className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ التعديلات'}
            </button>
          </div>
        </div>
      </form>

      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={{
          dirty: 'التعديلات التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة.',
          uncertain: 'قد تكون التعديلات حُفظت. أعد الحفظ للتأكد.',
          pending: 'التعديلات قيد الإرسال الآن. انتظر حتى يصل رد الخادم.',
        }}
      />
    </FormProvider>
  )
}
