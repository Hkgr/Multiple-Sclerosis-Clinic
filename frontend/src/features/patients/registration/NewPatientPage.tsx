import { useState } from 'react'
import { ArrowRight, CircleCheck, ClipboardPlus, Paperclip, UserPlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { usePageTitle } from '../../../lib/usePageTitle'
import { usePermissions } from '../../auth/hooks'
import { useLookups } from '../../lookups/hooks'
import { AttachmentPanel } from '../attachments/AttachmentPanel'
import { AssessmentForm } from './AssessmentForm'
import { PatientForm, type SavedRegistration } from './PatientForm'

type Saved = SavedRegistration & {
  assessment: 'offer' | 'open' | 'saved'
  assessmentReplayed: boolean
  consentOpen: boolean
}
type Phase = { step: 'form'; key: number } | ({ step: 'saved' } & Saved)

const primary =
  'inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'
const secondary =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-navy-800/15 bg-white px-4 text-sm font-medium text-navy-800 transition-colors hover:border-navy-800/30 hover:bg-mist-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500'

export default function NewPatientPage() {
  usePageTitle('تسجيل مريض جديد')
  const { can } = usePermissions()
  const lookups = useLookups()
  const [phase, setPhase] = useState<Phase>({ step: 'form', key: 0 })
  const canList = can('patients.view')
  const canAttachConsent = can('patients.manage')
  const backTo = canList ? '/patients' : '/dashboard'

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-5">
        {/* بعد الحفظ تحمل بطاقة النجاح روابط المتابعة، فلا يتكرر الرابط هنا */}
        {phase.step === 'form' && (
          <Link
            to={backTo}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-myelin-600 hover:underline focus-visible:outline-2 focus-visible:outline-myelin-500"
          >
            <ArrowRight className="size-4" aria-hidden="true" />
            {canList ? 'العودة إلى المرضى' : 'العودة إلى لوحة التحكم'}
          </Link>
        )}
        <h1 id="new-patient-heading" className="mt-1 font-display text-2xl font-semibold sm:text-[1.7rem]">
          تسجيل مريض جديد
        </h1>
        {phase.step === 'form' && (
          <p className="mt-1 text-sm leading-relaxed text-navy-800/65">
            يكفي القسم 01 لحفظ المريض. بقية الأقسام اختيارية: أدخل ما يتوفر الآن وأكمل الباقي لاحقاً.
          </p>
        )}
      </header>

      {lookups.isPending ? (
        <div role="status" aria-label="جارٍ تحميل القوائم" className="space-y-4">
          <Skeleton className="h-72 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : lookups.isError ? (
        <Card>
          <InlineError message={`تعذّر تحميل القوائم اللازمة للنموذج. ${lookups.error.message}`} onRetry={() => void lookups.refetch()} />
        </Card>
      ) : phase.step === 'form' ? (
        <PatientForm
          key={phase.key}
          lookups={lookups.data}
          cancelTo={backTo}
          onSaved={(saved) =>
            setPhase({
              step: 'saved',
              ...saved,
              assessment: 'offer',
              assessmentReplayed: false,
              // ملف اختير في النموذج يُرفع فوراً؛ الرفع طلب مستقل بعد إنشاء المريض
              consentOpen: saved.consentFile !== null && saved.patient.research_consent === true && canAttachConsent,
            })
          }
        />
      ) : (
        <div className="mx-auto max-w-4xl space-y-4">
          <Card className="p-6" aria-labelledby="saved-heading">
            <div role="status" className="flex items-start gap-4">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-myelin-500/12 text-myelin-600">
                <CircleCheck className="size-6" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 id="saved-heading" className="font-display text-lg font-semibold">
                  تم تسجيل المريض
                </h2>
                {/* الرمز الداخلي والاسم فقط: الرقم الوطني لا يُعرض هنا */}
                <p className="mt-1 text-sm text-navy-800/70">
                  {phase.patient.full_name} · <bdi className="font-semibold tabular-nums">{phase.patient.code}</bdi>
                </p>
                {phase.replayed && (
                  <p className="mt-2 text-sm text-navy-800/70">تبيّن أن الحفظ نجح في المحاولة الأولى، ولم يُسجَّل المريض مرة ثانية.</p>
                )}
                {phase.assessment === 'saved' && (
                  <p className="mt-2 text-sm font-medium text-myelin-600">
                    {phase.assessmentReplayed ? 'وتبيّن أن التقييم العصبي الأساسي حُفظ في المحاولة السابقة.' : 'وحُفظ التقييم العصبي الأساسي.'}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              {phase.assessment === 'offer' && (
                <button type="button" className={primary} onClick={() => setPhase({ ...phase, assessment: 'open' })}>
                  <ClipboardPlus className="size-4" aria-hidden="true" />
                  إضافة التقييم العصبي الأساسي
                </button>
              )}
              {/* الموافقة الموقّعة لمن وافق صراحة، ولمن يملك صلاحية إدارة المرضى */}
              {phase.patient.research_consent === true && canAttachConsent && !phase.consentOpen && (
                <button type="button" className={secondary} onClick={() => setPhase({ ...phase, consentOpen: true })}>
                  <Paperclip className="size-4" aria-hidden="true" />
                  إرفاق الموافقة البحثية
                </button>
              )}
              <button type="button" className={secondary} onClick={() => setPhase({ step: 'form', key: Date.now() })}>
                <UserPlus className="size-4" aria-hidden="true" />
                تسجيل مريض آخر
              </button>
              {canList && (
                <Link to="/patients" className={secondary}>
                  العودة إلى المرضى
                </Link>
              )}
            </div>
          </Card>

          {phase.consentOpen && (
            <AttachmentPanel
              patientId={phase.patient.id}
              category="research_consent"
              title="الموافقة البحثية الموقّعة"
              hint="يُحفظ الملف على الخادم في مكان خاص، ولا يُفتح إلا من داخل النظام لمن يملك الصلاحية."
              limits={lookups.data.attachments}
              initialFile={phase.consentFile}
              canManage={canAttachConsent}
            />
          )}

          {phase.assessment === 'open' && (
            <AssessmentForm
              patient={phase.patient}
              lookups={lookups.data}
              onSaved={(replayed) => setPhase({ ...phase, assessment: 'saved', assessmentReplayed: replayed })}
              onSkip={() => setPhase({ ...phase, assessment: 'offer' })}
            />
          )}
        </div>
      )}
    </div>
  )
}
