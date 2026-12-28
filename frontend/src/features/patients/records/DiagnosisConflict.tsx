import { History, LoaderCircle, RotateCcw, Save, TriangleAlert } from 'lucide-react'
import { primaryAction, quietAction } from '../workspace/styles'
import type { DiagnosisTarget, PatientRecord } from './api'
import { currentDiagnosis } from './display'
import { DiagnosisDetails } from './PatientSheet'
import type { Conflict } from './useDiagnosisConflict'

export function DiagnosisConflict({ conflict, target, busy, onRetryReview, onSaveMine, onTakeLatest }: {
  conflict: Conflict
  /** التشخيص الذي فُتح النموذج عليه */
  target: DiagnosisTarget
  busy: boolean
  onRetryReview: () => void
  /** حفظ قيم النموذج فوق آخر نسخة من التشخيص نفسه */
  onSaveMine: (latest: PatientRecord) => void
  /** ترك قيم النموذج وتحميل آخر نسخة (أو التشخيص الحالي الجديد) */
  onTakeLatest: (latest: PatientRecord) => void
}) {
  const latest = conflict.status === 'ready' ? conflict.latest : null
  const current = latest ? currentDiagnosis(latest) : null
  const replaced = latest !== null && current?.id !== target.id

  return (
    <div role="alert" aria-labelledby="diagnosis-conflict-title" className="space-y-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="space-y-1 leading-relaxed">
          <p id="diagnosis-conflict-title" className="font-semibold">
            {replaced ? 'سُجّل تشخيص حالي جديد بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.' : 'عدّل مستخدم آخر هذا التشخيص بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.'}
          </p>
          <p>
            {replaced
              ? 'لم يُنقل تصحيحك إلى التشخيص الجديد، ولم يُكتب شيء فوق ما سُجّل. قيمك باقية في النموذج.'
              : 'لم يُكتب شيء فوق ما حفظه. قيمك باقية في النموذج: راجع آخر نسخة محفوظة، ثم اختر.'}
          </p>
        </div>
      </div>

      {conflict.status === 'loading' && (
        <p className="flex items-center gap-2 text-navy-800/70" role="status">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          جارٍ جلب آخر نسخة محفوظة…
        </p>
      )}
      {conflict.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-medium">تعذّر جلب آخر نسخة محفوظة.</p>
          <button type="button" onClick={onRetryReview} className={quietAction}>
            <RotateCcw className="size-4" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </div>
      )}

      {current && (
        <section aria-labelledby="diagnosis-conflict-latest" className="rounded-xl bg-white p-4 text-navy-800 ring-1 ring-navy-800/10">
          <h3 id="diagnosis-conflict-latest" className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <History className="size-4 text-myelin-600" aria-hidden="true" />
            {replaced ? 'التشخيص الحالي الجديد كما حُفظ' : 'آخر نسخة محفوظة من التشخيص'}
          </h3>
          <DiagnosisDetails diagnosis={current} />
        </section>
      )}

      {latest && (
        <div className="flex flex-wrap gap-2">
          {!replaced && (
            <button type="button" disabled={busy} onClick={() => onSaveMine(latest)} className={primaryAction}>
              <Save className="size-4" aria-hidden="true" />
              حفظ قيمي فوق آخر نسخة
            </button>
          )}
          {current && (
            <button type="button" disabled={busy} onClick={() => onTakeLatest(latest)} className={quietAction}>
              {replaced ? 'تصحيح التشخيص الحالي الجديد بدل ذلك (تُترك قيمي)' : 'اعتماد آخر نسخة وترك قيمي'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
