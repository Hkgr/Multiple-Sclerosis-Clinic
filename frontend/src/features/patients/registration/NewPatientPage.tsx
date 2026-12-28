import { useState } from 'react'
import { ArrowRight, CircleCheck, ClipboardPlus, Paperclip, UserPlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { GuardDialog } from '../../../components/form/LeaveDialog'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { usePageTitle } from '../../../lib/usePageTitle'
import { strongestWork, useWorkGuard, type Work } from '../../../lib/useWorkGuard'
import { usePermissions } from '../../auth/hooks'
import type { Lookups } from '../../lookups/api'
import { useLookups } from '../../lookups/hooks'
import { AttachmentPanel } from '../attachments/AttachmentPanel'
import { AssessmentForm } from './AssessmentForm'
import { PatientForm, type SavedRegistration } from './PatientForm'

type Phase = { step: 'form'; key: number } | { step: 'saved'; registration: SavedRegistration }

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
          onSaved={(registration) => setPhase({ step: 'saved', registration })}
        />
      ) : (
        <SavedScreen
          registration={phase.registration}
          lookups={lookups.data}
          canList={canList}
          canAttachConsent={canAttachConsent}
          onAnother={() => setPhase({ step: 'form', key: Date.now() })}
        />
      )}
    </div>
  )
}

type Source = 'assessment' | 'upload'
type Busy = Exclude<Work, 'clean'>

/** ما الذي لم يكتمل، لكل مصدر وحالة: نص التأكيد يسمّي ما سيُفقد بالضبط */
const PART: Record<Source, Record<Busy, string>> = {
  assessment: {
    dirty: 'في التقييم العصبي قيم لم تُحفظ',
    uncertain: 'حفظ التقييم العصبي لم يتأكد بعد',
    pending: 'التقييم العصبي يُحفظ الآن',
  },
  upload: {
    dirty: 'اختير ملف للموافقة البحثية ولم يُرفع',
    uncertain: 'رفع الموافقة البحثية لم يتأكد بعد',
    pending: 'ملف الموافقة البحثية يُرفع الآن',
  },
}
const TAIL: Record<Busy, string> = {
  dirty: 'إن تابعت الآن فستُفقد. المريض نفسه مسجّل ولن يتأثر.',
  uncertain: 'ربما وصل إلى الخادم. ابقَ وأعد المحاولة من مكانها: الإعادة آمنة ولا تُكرر الحفظ. إن تابعت الآن فلن يمكن التأكد من هذه الصفحة.',
  pending: 'انتظر حتى يصل رد الخادم، فالمتابعة في هذه اللحظة تترك الحفظ غير مؤكد.',
}

function guardMessages(works: Record<Source, Work>, sources: Source[]): Record<Busy, string> {
  const describe = (level: Busy) => {
    const parts = sources.filter((source) => works[source] === level).map((source) => PART[source][level])
    return `${parts.length > 0 ? parts.join('، و') : 'هناك عمل لم يكتمل'}. ${TAIL[level]}`
  }
  return { dirty: describe('dirty'), uncertain: describe('uncertain'), pending: describe('pending') }
}

type SavedScreenProps = {
  registration: SavedRegistration
  lookups: Lookups
  canList: boolean
  canAttachConsent: boolean
  onAnother: () => void
}

/**
 * ما بعد تسجيل المريض: التقييم العصبي الأساسي والموافقة الموقّعة.
 * كل ما يغيّر الصفحة أو يغادرها يمر بحماية واحدة: «تسجيل مريض آخر»، و«لاحقاً»، والتنقل، وإعادة التحميل.
 */
function SavedScreen({ registration, lookups, canList, canAttachConsent, onAnother }: SavedScreenProps) {
  const { patient } = registration
  const [assessment, setAssessment] = useState<'offer' | 'open' | 'saved'>('offer')
  const [assessmentReplayed, setAssessmentReplayed] = useState(false)
  // ملف اختير في النموذج يُرفع فوراً؛ الرفع طلب مستقل بعد إنشاء المريض
  const [consentOpen, setConsentOpen] = useState(registration.consentFile !== null && patient.research_consent === true && canAttachConsent)
  const [assessmentWork, setAssessmentWork] = useState<Work>('clean')
  const [uploadWork, setUploadWork] = useState<Work>('clean')

  const works: Record<Source, Work> = { assessment: assessmentWork, upload: uploadWork }
  const { guard, dialog } = useWorkGuard({ page: strongestWork(assessmentWork, uploadWork), assessment: assessmentWork })

  return (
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
              {patient.full_name} · <bdi className="font-semibold tabular-nums">{patient.code}</bdi>
            </p>
            {registration.replayed && (
              <p className="mt-2 text-sm text-navy-800/70">تبيّن أن الحفظ نجح في المحاولة الأولى، ولم يُسجَّل المريض مرة ثانية.</p>
            )}
            {assessment === 'saved' && (
              <p className="mt-2 text-sm font-medium text-myelin-600">
                {assessmentReplayed ? 'وتبيّن أن التقييم العصبي الأساسي حُفظ في المحاولة السابقة.' : 'وحُفظ التقييم العصبي الأساسي.'}
              </p>
            )}
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          {assessment === 'offer' && (
            <button type="button" className={primary} onClick={() => setAssessment('open')}>
              <ClipboardPlus className="size-4" aria-hidden="true" />
              إضافة التقييم العصبي الأساسي
            </button>
          )}
          {/* الموافقة الموقّعة لمن وافق صراحة، ولمن يملك صلاحية إدارة المرضى */}
          {patient.research_consent === true && canAttachConsent && !consentOpen && (
            <button type="button" className={secondary} onClick={() => setConsentOpen(true)}>
              <Paperclip className="size-4" aria-hidden="true" />
              إرفاق الموافقة البحثية
            </button>
          )}
          <button type="button" className={secondary} onClick={() => guard('page', onAnother)}>
            <UserPlus className="size-4" aria-hidden="true" />
            تسجيل مريض آخر
          </button>
          {canList && (
            <Link to={`/patients/${patient.id}`} className={secondary}>
              فتح ملف المريض
            </Link>
          )}
          {canList && (
            <Link to="/patients" className={secondary}>
              العودة إلى المرضى
            </Link>
          )}
        </div>
      </Card>

      {consentOpen && (
        <AttachmentPanel
          patientId={patient.id}
          category="research_consent"
          title="الموافقة البحثية الموقّعة"
          hint="يُحفظ الملف على الخادم في مكان خاص، ولا يُفتح إلا من داخل النظام لمن يملك الصلاحية."
          limits={lookups.attachments}
          initialFile={registration.consentFile}
          canManage={canAttachConsent}
          onWorkChange={setUploadWork}
        />
      )}

      {assessment === 'open' && (
        <AssessmentForm
          patient={patient}
          lookups={lookups}
          onSaved={(replayed) => {
            setAssessmentReplayed(replayed)
            setAssessment('saved')
          }}
          onSkip={() => guard('assessment', () => setAssessment('offer'))}
          onWorkChange={setAssessmentWork}
        />
      )}

      <GuardDialog
        open={dialog.open}
        work={dialog.work}
        onStay={dialog.stay}
        onLeave={dialog.leave}
        messages={guardMessages(works, dialog.scope === 'assessment' ? ['assessment'] : ['assessment', 'upload'])}
      />
    </div>
  )
}
