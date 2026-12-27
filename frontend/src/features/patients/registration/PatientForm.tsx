import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, LoaderCircle, Search, TriangleAlert } from 'lucide-react'
import { FormProvider, useForm, type FieldErrors } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { focusFirstInvalid } from '../../../components/form/formUtils'
import { LeaveDialog } from '../../../components/form/LeaveDialog'
import { Section } from '../../../components/form/Section'
import { toApiError } from '../../../lib/apiError'
import { localizeServerMessage } from '../../../lib/serverMessages'
import { useLeaveGuard } from '../../../lib/useLeaveGuard'
import { usePermissions } from '../../auth/hooks'
import type { Lookups } from '../../lookups/api'
import { createPatient, findPatientByNationalId, isUncertain, patientKeys, type SavedPatient } from '../api'
import {
  emptyPatientForm,
  formPathForServerKey,
  labelForPath,
  patientFormSchema,
  sectionOf,
  toPayload,
  type PatientFormValues,
  type SectionId,
} from './patientValues'
import { CoreFields, DiagnosisSection, HistorySection, ListsSection, PersonalSection } from './sections'

type OptionalSection = Exclude<SectionId, 'core'>

const SECTIONS: { id: OptionalSection; title: string; description: string }[] = [
  { id: 'personal', title: '1.1 بيانات المريض', description: 'التواصل والسكن والعمل والقياسات وحالة المتابعة والموافقة.' },
  { id: 'lists', title: '1.1 الأمراض المرافقة والحساسية والأدوية', description: '«لم يُسجّل» يبقى مختلفاً عن «لا يوجد».' },
  { id: 'history', title: '1.2 تاريخ المرض', description: 'أول عرض والنوبة الأولى والانتكاسات قبل التسجيل.' },
  { id: 'diagnosis', title: '1.3 و1.4 تفاصيل التشخيص وأساسه', description: 'نشاط المرض وتاريخ التشخيص وأسس McDonald 2024 ونتائج الفحوص.' },
]

const SECTION_BODY: Record<OptionalSection, typeof PersonalSection> = {
  personal: PersonalSection,
  lists: ListsSection,
  history: HistorySection,
  diagnosis: DiagnosisSection,
}

/** كل مسارات الأخطاء في النموذج، بما فيها المتداخلة */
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

type Banner =
  | { kind: 'error'; message: string }
  | { kind: 'uncertain'; verified: 'no' | 'checking' | 'not-found' | 'failed'; message?: string }

type PatientFormProps = { lookups: Lookups; onSaved: (patient: SavedPatient) => void; cancelTo: string }

export function PatientForm({ lookups, onSaved, cancelTo }: PatientFormProps) {
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const formRef = useRef<HTMLFormElement>(null)
  const submitting = useRef(false)
  const [open, setOpen] = useState<Record<OptionalSection, boolean>>({ personal: true, lists: true, history: true, diagnosis: true })
  const [banner, setBanner] = useState<Banner | null>(null)
  const [generalErrors, setGeneralErrors] = useState<string[]>([])

  const form = useForm<PatientFormValues>({
    defaultValues: emptyPatientForm(),
    resolver: zodResolver(patientFormSchema),
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: false, // التركيز يدوياً بعد فتح القسم المطوي
  })
  const { formState, handleSubmit, setError, getValues } = form

  const mutation = useMutation({ mutationFn: createPatient, retry: false })
  const canVerify = can('patients.view')
  const locked = banner?.kind === 'uncertain' && canVerify && banner.verified !== 'not-found'
  const busy = mutation.isPending || (banner?.kind === 'uncertain' && banner.verified === 'checking')

  const blocker = useLeaveGuard(formState.isDirty && !mutation.isSuccess)

  const sectionErrors = errorPaths(formState.errors).reduce<Record<SectionId, number>>(
    (counts, path) => ({ ...counts, [sectionOf(path)]: counts[sectionOf(path)] + 1 }),
    { core: 0, personal: 0, lists: 0, history: 0, diagnosis: 0 },
  )
  const totalErrors = Object.values(sectionErrors).reduce((sum, count) => sum + count, 0) + generalErrors.length

  /** يفتح الأقسام التي فيها أخطاء ثم ينقل التركيز لأول حقل خاطئ */
  function revealErrors(paths: string[]) {
    flushSync(() => {
      setOpen((current) => {
        const next = { ...current }
        for (const path of paths) {
          const section = sectionOf(path)
          if (section !== 'core') next[section] = true
        }
        return next
      })
    })
    focusFirstInvalid(formRef.current)
  }

  function saved(patient: SavedPatient) {
    void queryClient.invalidateQueries({ queryKey: patientKeys.all })
    void queryClient.invalidateQueries({ queryKey: ['alerts'] })
    onSaved(patient)
  }

  function submit(values: PatientFormValues) {
    if (submitting.current || locked) return
    submitting.current = true
    setBanner(null)
    setGeneralErrors([])

    mutation.mutate(toPayload(values), {
      onSettled: () => {
        submitting.current = false
      },
      onSuccess: saved,
      onError: (error) => {
        const apiError = toApiError(error)
        if (apiError.kind === 'validation') {
          const paths: string[] = []
          const general: string[] = []
          for (const [key, messages] of Object.entries(apiError.fieldErrors)) {
            const path = formPathForServerKey(key, values)
            const label = path ? labelForPath(path) : null
            const message = localizeServerMessage(messages[0] ?? '', key, label)
            if (path) {
              setError(path as keyof PatientFormValues, { type: 'server', message })
              paths.push(path)
            } else {
              general.push(message)
            }
          }
          setGeneralErrors(general)
          setBanner({ kind: 'error', message: 'لم يُحفظ المريض. راجع الحقول المعلّمة.' })
          revealErrors(paths)
          return
        }
        if (isUncertain(apiError)) {
          setBanner({ kind: 'uncertain', verified: 'no' })
          return
        }
        if (apiError.kind === 'unauthenticated') {
          // آلية المشروع: إفراغ الجلسة يعيد إلى /login. الطلب رُفض فلم يُحفظ شيء
          toast.error('انتهت الجلسة ولم يُحفظ المريض. سجّل الدخول ثم أعد التسجيل.')
          return
        }
        setBanner({ kind: 'error', message: `لم يُحفظ المريض. ${apiError.message}` })
      },
    })
  }

  async function verify() {
    setBanner({ kind: 'uncertain', verified: 'checking' })
    try {
      const patient = await findPatientByNationalId(getValues('national_id'))
      if (patient) {
        toast.success('وُجد المريض في السجل: تم حفظه سابقاً.')
        saved(patient)
      } else {
        setBanner({ kind: 'uncertain', verified: 'not-found' })
      }
    } catch (error) {
      setBanner({ kind: 'uncertain', verified: 'failed', message: toApiError(error).message })
    }
  }

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        noValidate
        aria-labelledby="new-patient-heading"
        onSubmit={(event) => void handleSubmit(submit, (errors) => revealErrors(errorPaths(errors)))(event)}
        className="space-y-5"
      >
        {banner?.kind === 'error' && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-sm text-crimson-600 ring-1 ring-crimson-500/25">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">{banner.message}</p>
              {generalErrors.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          </div>
        )}

        {banner?.kind === 'uncertain' && (
          <div role="alert" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-semibold">الحفظ غير مؤكد.</p>
                {banner.verified === 'not-found' ? (
                  <p>لم يُعثر على مريض بهذا الرقم الوطني في السجل، أي أن الحفظ لم يتم. يمكنك الحفظ مجدداً.</p>
                ) : (
                  <p>
                    انقطع الاتصال أو تعذّرت قراءة رد الخادم بعد الإرسال، وقد يكون المريض قد سُجّل.
                    {canVerify ? ' تحقّق من السجل قبل إعادة الحفظ حتى لا يتكرر.' : ' أعد الحفظ: الخادم يرفض الرقم الوطني المكرر.'}
                  </p>
                )}
                {banner.verified === 'failed' && <p>تعذّر التحقق: {banner.message}</p>}
              </div>
            </div>
            {canVerify && banner.verified !== 'not-found' && (
              <button
                type="button"
                onClick={() => void verify()}
                disabled={banner.verified === 'checking'}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 font-semibold text-white hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-wait disabled:opacity-70"
              >
                {banner.verified === 'checking' ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Search className="size-4" aria-hidden="true" />}
                {banner.verified === 'checking' ? 'جارٍ التحقق…' : 'التحقق من السجل'}
              </button>
            )}
          </div>
        )}

        <section aria-labelledby="core-heading" className="rounded-2xl bg-white p-5 ring-1 ring-navy-800/[0.07] sm:p-6">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="core-heading" className="font-display text-base font-semibold">
              البيانات الأساسية والتشخيص
            </h2>
            <p className="text-xs text-navy-800/55">
              <span aria-hidden="true" className="text-crimson-500">
                *
              </span>{' '}
              حقل مطلوب
            </p>
          </div>
          <CoreFields lookups={lookups} />
        </section>

        <div className="space-y-3">
          <p className="px-1 text-sm text-navy-800/65">بقية حقول سجل العيادة: كلها اختيارية، فأدخل ما يتوفر الآن. يمكن طي أي قسم دون فقدان قيمه.</p>
          {SECTIONS.map(({ id, title, description }) => {
            const Body = SECTION_BODY[id]
            return (
              <Section
                key={id}
                title={title}
                description={description}
                open={open[id]}
                onToggle={() => setOpen((current) => ({ ...current, [id]: !current[id] }))}
                errorCount={sectionErrors[id]}
              >
                <Body lookups={lookups} />
              </Section>
            )
          })}
        </div>

        {/* الحفظ والإلغاء متاحان دائماً دون المرور بالأقسام */}
        <div className="sticky bottom-0 z-10 -mx-4 border-t border-navy-800/[0.08] bg-mist-50/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
          <div className="flex flex-wrap items-center justify-end gap-3">
            {totalErrors > 0 && (
              <p className="me-auto text-sm font-medium text-crimson-600" aria-live="polite">
                {totalErrors === 1 ? 'حقل واحد يحتاج مراجعة' : `${totalErrors} حقول تحتاج مراجعة`}
              </p>
            )}
            <Link
              to={cancelTo}
              className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-medium text-navy-800/80 hover:bg-navy-800/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500"
            >
              إلغاء
            </Link>
            <button
              type="submit"
              disabled={busy || locked}
              aria-disabled={busy || locked}
              className="inline-flex min-h-11 min-w-36 items-center justify-center gap-2 rounded-xl bg-navy-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mutation.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
              {mutation.isPending ? 'جارٍ الحفظ…' : 'حفظ المريض'}
            </button>
          </div>
        </div>
      </form>
      <LeaveDialog blocker={blocker} message="بيانات المريض التي أدخلتها لم تُحفظ بعد، وستُفقد عند المغادرة." />
    </FormProvider>
  )
}
