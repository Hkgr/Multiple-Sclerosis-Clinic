import { useCallback, useState } from 'react'
import { FilePlus2, Pencil, PenLine } from 'lucide-react'
import { Link } from 'react-router-dom'
import { GuardDialog } from '../../../../components/form/LeaveDialog'
import { Skeleton } from '../../../../components/ui/PageState'
import { formatPartialDate } from '../../../../lib/format'
import { useWorkGuard, type Work } from '../../../../lib/useWorkGuard'
import { usePermissions } from '../../../auth/hooks'
import { useLookupLabel, useLookups } from '../../../lookups/hooks'
import { currentDiagnosis } from '../../records/display'
import { DiagnosisDetails, HistoryDetails, Panel } from '../../records/PatientSheet'
import { DiagnosisForm, type DiagnosisMode } from '../DiagnosisForm'
import { useWorkspacePatient } from '../hooks'
import { smallAction } from '../styles'
import { Badge } from '../ui'

const GUARD_MESSAGES = {
  dirty: 'في نموذج التشخيص قيم لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد تسجيل التشخيص الجديد. إن غادرت لن تتمكن من التحقق منه بأمان.',
  pending: 'يُحفظ التشخيص الآن. انتظر حتى ينتهي.',
}

/** التاريخ المرضي، والتشخيص الحالي وأساسه، وسجل التشخيصات. التصحيح والتشخيص الجديد إجراءان مختلفان */
export default function ClinicalHistoryTab() {
  const patient = useWorkspacePatient()
  const lookups = useLookups()
  const label = useLookupLabel()
  const { can } = usePermissions()
  const clinical = can('clinical.manage')
  const [mode, setMode] = useState<DiagnosisMode | null>(null)
  const [formWork, setFormWork] = useState<Work>('clean')
  const onWorkChange = useCallback((work: Work) => setFormWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: formWork, form: formWork })
  const current = currentDiagnosis(patient)
  const open = (next: DiagnosisMode) => guard('form', () => setMode(next))
  const close = () => guard('form', () => setMode(null))

  return (
    <div className="space-y-4">
      {clinical && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="إجراءات التشخيص">
          {current && (
            <button type="button" className={smallAction} aria-pressed={mode === 'correct'} onClick={() => open('correct')}>
              <PenLine className="size-4" aria-hidden="true" />
              تصحيح التشخيص الحالي
            </button>
          )}
          <button type="button" className={smallAction} aria-pressed={mode === 'new'} onClick={() => open('new')}>
            <FilePlus2 className="size-4" aria-hidden="true" />
            تسجيل تشخيص جديد
          </button>
        </div>
      )}

      {mode && clinical && (
        lookups.data ? (
          <DiagnosisForm
            key={mode}
            patient={patient}
            lookups={lookups.data}
            mode={mode}
            onDone={() => setMode(null)}
            onCancel={close}
            onWorkChange={onWorkChange}
          />
        ) : (
          <Skeleton className="h-64 w-full rounded-2xl" />
        )
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Panel
          title="تاريخ المرض"
          actions={
            clinical && (
              <Link to={`/patients/${patient.id}/edit`} className={smallAction}>
                <Pencil className="size-4" aria-hidden="true" />
                تعديل تاريخ المرض
              </Link>
            )
          }
        >
          {patient.history ? <HistoryDetails history={patient.history} /> : <p className="text-sm text-navy-800/65">لم يُسجَّل تاريخ المرض.</p>}
        </Panel>

        <Panel title="التشخيص الحالي وأساسه">
          {current ? <DiagnosisDetails diagnosis={current} /> : <p className="text-sm text-navy-800/65">لم يُسجَّل تشخيص.</p>}
        </Panel>
      </div>

      <Panel title="سجل التشخيصات">
        {patient.diagnoses.length === 0 ? (
          <p className="text-sm text-navy-800/65">لا تشخيصات مسجّلة.</p>
        ) : (
          <ol className="relative space-y-3 border-s border-navy-800/10 ps-5">
            {patient.diagnoses.map((diagnosis) => (
              <li key={diagnosis.id} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -start-[1.6rem] top-1.5 size-2.5 rounded-full ring-4 ring-white ${diagnosis.is_current ? 'bg-myelin-500' : 'bg-navy-800/25'}`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">
                    {diagnosis.diagnosis === 'other' ? (diagnosis.diagnosis_other ?? label('diagnosis', 'other')) : label('diagnosis', diagnosis.diagnosis)}
                  </span>
                  {diagnosis.diagnosis === 'ms' && diagnosis.phenotype && (
                    <bdi className="text-sm text-navy-800/75">{label('phenotype', diagnosis.phenotype)}</bdi>
                  )}
                  {diagnosis.is_current ? <Badge tone="bg-myelin-500/10 text-myelin-600">الحالي</Badge> : <Badge>سابق</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-navy-800/60">
                  {diagnosis.diagnosis_date ? `تاريخ التشخيص: ${formatPartialDate(diagnosis.diagnosis_date, diagnosis.diagnosis_date_precision)}` : 'تاريخ التشخيص لم يُسجَّل'}
                  {diagnosis.disease_activity && ` · نشاط المرض: ${label('disease_activity', diagnosis.disease_activity)}`}
                </p>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-4 text-xs text-navy-800/55">الأحدث تسجيلاً أولاً. التشخيص السابق يبقى في السجل ولا يُستبدل عند تسجيل تشخيص جديد.</p>
      </Panel>

      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}
