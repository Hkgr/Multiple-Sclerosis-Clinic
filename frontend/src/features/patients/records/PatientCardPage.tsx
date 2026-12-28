import { ArrowRight, LockKeyhole, Printer } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { ClinicLockup } from '../../../components/brand/ClinicLockup'
import { Card, InlineError, Skeleton } from '../../../components/ui/PageState'
import { toApiError } from '../../../lib/apiError'
import { formatLongDate } from '../../../lib/format'
import { usePageTitle } from '../../../lib/usePageTitle'
import { useCurrentUser } from '../../auth/hooks'
import { useLookups } from '../../lookups/hooks'
import type { PatientCard } from './api'
import { backLink, parseId } from './display'
import { usePatientCard } from './hooks'
import { NotFound, PatientHeader } from './PatientProfilePage'
import { PatientSheet } from './PatientSheet'

/**
 * بطاقة المريض المفردة للطباعة أو الحفظ PDF من نافذة الطباعة في المتصفح.
 * الرقم الوطني مخفي (آخر 3 فقط)، والخادم يسجّل كل فتح للبطاقة كطباعة في سجل العمليات.
 */
export default function PatientCardPage() {
  const id = parseId(useParams().patientId)
  const card = usePatientCard(id)
  // التسميات العربية من القوائم: البطاقة لا تظهر ولا تُطبع قبلها، كي لا تُطبع الرموز الخام
  const lookups = useLookups()
  const ready = card.data !== undefined && lookups.data !== undefined
  // الرمز وحده (لا الاسم) في العنوان، وهو الاسم المقترح لملف PDF
  usePageTitle(card.data ? `بطاقة المريض ${card.data.code}` : 'بطاقة المريض')

  return (
    <div className="min-h-dvh bg-mist-50 print:min-h-0 print:bg-white">
      <div className="sticky top-0 z-10 border-b border-navy-800/[0.08] bg-white/90 backdrop-blur-md print:hidden">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to={id === null ? '/patients' : `/patients/${id}`} className={backLink}>
            <ArrowRight className="size-4" aria-hidden="true" />
            العودة إلى ملف المريض
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <p className="hidden text-xs text-navy-800/60 sm:block">اختر «حفظ بتنسيق PDF» من نافذة الطباعة لحفظها ملفاً.</p>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!ready}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-myelin-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer className="size-4" aria-hidden="true" />
              طباعة / حفظ PDF
            </button>
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 print:max-w-none print:p-0">
        {id === null ? (
          <NotFound />
        ) : card.isPending || (lookups.isPending && !card.isError) ? (
          <div role="status" aria-label="جارٍ تحميل بطاقة المريض" className="space-y-4">
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-96 w-full rounded-2xl" />
          </div>
        ) : card.isError ? (
          toApiError(card.error).status === 404 ? (
            <NotFound />
          ) : (
            <Card>
              <InlineError message={`تعذّر تحميل بطاقة المريض. ${card.error.message}`} onRetry={() => void card.refetch()} />
            </Card>
          )
        ) : lookups.isError ? (
          <Card>
            <InlineError message="تعذّر تحميل تسميات البطاقة. أعد المحاولة قبل الطباعة." onRetry={() => void lookups.refetch()} />
          </Card>
        ) : (
          <Sheet card={card.data} />
        )}
      </main>
    </div>
  )
}

function Sheet({ card }: { card: PatientCard }) {
  const user = useCurrentUser().data
  const printedOn = formatLongDate()

  return (
    <article aria-label="بطاقة المريض">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b-2 border-navy-800 pb-3">
        <ClinicLockup tone="light" className="text-[0.8rem]" />
        <div className="text-end">
          <p className="font-display text-lg font-semibold">بطاقة المريض</p>
          <p className="text-xs text-navy-800/65">{printedOn}</p>
        </div>
      </header>

      <PatientHeader patient={card} />
      <PatientSheet
        patient={card}
        nationalId={
          card.national_id_tail ? (
            <span>
              <bdi dir="ltr" aria-hidden="true" className="font-medium tabular-nums">
                •••{card.national_id_tail}
              </bdi>
              <span className="sr-only">ينتهي بـ {card.national_id_tail}</span>
              <span className="ms-2 text-xs text-navy-800/55">(مخفي في البطاقة)</span>
            </span>
          ) : (
            <span className="text-xs text-navy-800/55">مخفي في البطاقة</span>
          )
        }
      />

      <footer className="mt-4 flex flex-wrap items-start justify-between gap-2 border-t border-navy-800/15 pt-3 text-[0.7rem] leading-relaxed text-navy-800/65">
        <p className="flex items-start gap-1.5">
          <LockKeyhole className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          وثيقة طبية سرية: تُسلَّم للمريض أو لفريق علاجه فقط، ولا تُترك مكشوفة. الرقم الوطني الكامل في النظام وحده.
        </p>
        <p>
          {user ? <>طبعها {user.name} · </> : null}
          {printedOn}
        </p>
      </footer>
    </article>
  )
}
