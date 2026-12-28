import { useCallback, useState, type ReactNode } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { GuardDialog } from '../../../../components/form/LeaveDialog'
import { ConfirmDialog } from '../../../../components/ui/ConfirmDialog'
import { Skeleton } from '../../../../components/ui/PageState'
import { formatPartialDate } from '../../../../lib/format'
import { useWorkGuard, type Work } from '../../../../lib/useWorkGuard'
import { usePermissions } from '../../../auth/hooks'
import type { DiagnosticTestRule } from '../../../lookups/api'
import { useLookupLabel, useLookups } from '../../../lookups/hooks'
import { Panel } from '../../records/PatientSheet'
import { deleteDiagnosticTest, type DiagnosticTestRecord } from '../api'
import { DiagnosticTestForm, type TestTarget } from '../DiagnosticTestForm'
import { useDiagnosticTests, useWorkspacePatient } from '../hooks'
import { iconDanger, smallAction } from '../styles'
import { useConfirmDelete } from '../useConfirmDelete'
import { NotRecorded, SectionState } from '../ui'

const GUARD_MESSAGES = {
  dirty: 'في نموذج الفحص قيم لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد حفظ الفحص. إن غادرت لن تتمكن من التحقق منه بأمان.',
  pending: 'يُحفظ الفحص الآن. انتظر حتى ينتهي.',
}

const hasValues = (test: DiagnosticTestRecord) => [test.kflc_index, test.rnfl_right_um, test.rnfl_left_um].some((value) => value !== null && value !== undefined)

/** القيم الرقمية بوحداتها كما سُجّلت، دون تفسير */
function TestValues({ test, empty = null }: { test: DiagnosticTestRecord; empty?: ReactNode }) {
  const values = [
    test.kflc_index !== null && test.kflc_index !== undefined ? { label: 'KFLC', value: String(test.kflc_index), unit: '' } : null,
    test.rnfl_right_um !== null && test.rnfl_right_um !== undefined ? { label: 'RNFL يمين', value: String(test.rnfl_right_um), unit: 'µm' } : null,
    test.rnfl_left_um !== null && test.rnfl_left_um !== undefined ? { label: 'RNFL يسار', value: String(test.rnfl_left_um), unit: 'µm' } : null,
  ].filter((value) => value !== null)
  if (values.length === 0) return <>{empty}</>
  return (
    <ul className="space-y-0.5">
      {values.map((value) => (
        <li key={value.label} className="text-sm">
          <span className="text-navy-800/60">{value.label}: </span>
          <bdi dir="ltr" className="font-semibold tabular-nums">
            {value.value}
            {value.unit && ` ${value.unit}`}
          </bdi>
        </li>
      ))}
    </ul>
  )
}

/** أحدث نتيجة لكل فحص من الستة، أو «لم يُسجَّل» صراحة */
function LatestCard({ rule, tests }: { rule: DiagnosticTestRule; tests: DiagnosticTestRecord[] }) {
  const label = useLookupLabel()
  const records = tests.filter((test) => test.test_type === rule.code)
  const latest = records[0]
  return (
    <article className="rounded-xl bg-mist-50 p-4 ring-1 ring-navy-800/[0.05]" aria-label={label('diagnostic_test', rule.code) ?? rule.code}>
      <h3 className="text-sm font-semibold">
        <bdi>{label('diagnostic_test', rule.code) ?? rule.code}</bdi>
      </h3>
      {latest ? (
        <div className="mt-2 space-y-1">
          {latest.result ? (
            <p className="text-base font-semibold">{label('diagnostic_test_result', latest.result)}</p>
          ) : (
            !hasValues(latest) && (
              <p className="text-base">
                <NotRecorded>النتيجة لم تُسجَّل</NotRecorded>
              </p>
            )
          )}
          <TestValues test={latest} />
          <p className="text-xs text-navy-800/60">
            {latest.test_date ? formatPartialDate(latest.test_date) : 'التاريخ لم يُسجَّل'}
            {latest.method && (
              <>
                {' · '}
                <bdi dir="ltr">{label('antibody_method', latest.method)}</bdi>
              </>
            )}
          </p>
          {records.length > 1 && <p className="text-xs text-navy-800/55">في السجل {records.length} نتائج لهذا الفحص.</p>}
        </div>
      ) : (
        <p className="mt-2 text-sm">
          <NotRecorded>لم يُسجَّل هذا الفحص.</NotRecorded>
        </p>
      )}
    </article>
  )
}

/** الفحوص التشخيصية (1.4): أحدث نتيجة لكل نوع، وسجل كامل، وإضافة وتصحيح وحذف بالصلاحية */
export default function DiagnosticTestsTab() {
  const patient = useWorkspacePatient()
  const lookups = useLookups()
  const label = useLookupLabel()
  const tests = useDiagnosticTests(patient.id)
  const { can } = usePermissions()
  const clinical = can('clinical.manage')
  const canDelete = can('patients.delete')
  const [target, setTarget] = useState<TestTarget | null>(null)
  const [formWork, setFormWork] = useState<Work>('clean')
  const onWorkChange = useCallback((work: Work) => setFormWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: formWork, form: formWork })
  const removal = useConfirmDelete<DiagnosticTestRecord>(patient.id, (id) => deleteDiagnosticTest(patient.id, id), { done: 'حُذف سجل الفحص.' })
  const rules = lookups.data?.diagnostic_tests ?? []
  const name = (code: string) => label('diagnostic_test', code) ?? code
  const open = (next: TestTarget) => guard('form', () => setTarget(next))
  const formKey = target?.kind === 'correct' ? `correct-${target.record.id}` : 'new'

  return (
    <div className="space-y-4">
      {clinical && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="إجراءات الفحوص">
          <button type="button" className={smallAction} aria-pressed={target?.kind === 'new'} onClick={() => open({ kind: 'new' })}>
            <Plus className="size-4" aria-hidden="true" />
            إضافة نتيجة فحص
          </button>
        </div>
      )}

      {target && clinical && (
        lookups.data && tests.data ? (
          <DiagnosticTestForm
            key={formKey}
            patientId={patient.id}
            lookups={lookups.data}
            tests={tests.data}
            target={target}
            onDone={() => setTarget(null)}
            onCancel={() => guard('form', () => setTarget(null))}
            onCorrect={(record) => setTarget({ kind: 'correct', record })}
            onWorkChange={onWorkChange}
          />
        ) : (
          <Skeleton className="h-64 w-full rounded-2xl" />
        )
      )}

      <Panel title="أحدث نتيجة لكل فحص">
        <SectionState
          pending={tests.isPending || lookups.isPending}
          error={tests.error ?? lookups.error}
          onRetry={() => void (tests.error ? tests.refetch() : lookups.refetch())}
          label="الفحوص التشخيصية"
          rows={2}
        >
          {() => (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rules.map((rule) => (
                <LatestCard key={rule.code} rule={rule} tests={tests.data ?? []} />
              ))}
            </div>
          )}
        </SectionState>
      </Panel>

      <Panel title="سجل الفحوص">
        <SectionState pending={tests.isPending} error={tests.error} onRetry={() => void tests.refetch()} label="سجل الفحوص">
          {() =>
            (tests.data ?? []).length === 0 ? (
              <p className="text-sm text-navy-800/65">لا توجد فحوص تشخيصية مسجّلة لهذا المريض.</p>
            ) : (
              <div className="relative -mx-2 overflow-x-auto px-2">
                <table className="w-full min-w-[44rem] text-sm">
                  <caption className="sr-only">سجل الفحوص التشخيصية، الأحدث أولاً</caption>
                  <thead>
                    <tr className="border-b border-navy-800/10 text-start text-xs text-navy-800/60">
                      <th scope="col" className="py-2 pe-3 text-start font-medium">التاريخ</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">الفحص</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">النتيجة</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">الطريقة</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">القيم</th>
                      <th scope="col" className="py-2 pe-3 text-start font-medium">ملاحظات</th>
                      {(clinical || canDelete) && (
                        <th scope="col" className="py-2 text-start font-medium">
                          <span className="sr-only">إجراءات</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {(tests.data ?? []).map((test) => {
                      const description = `${name(test.test_type)}${test.test_date ? ` بتاريخ ${formatPartialDate(test.test_date)}` : ''}`
                      return (
                        <tr key={test.id} className="border-b border-navy-800/[0.06] align-top last:border-0">
                          <td className="py-2.5 pe-3 whitespace-nowrap">{test.test_date ? formatPartialDate(test.test_date) : <NotRecorded />}</td>
                          <th scope="row" className="py-2.5 pe-3 text-start font-semibold">
                            <bdi>{name(test.test_type)}</bdi>
                          </th>
                          <td className="py-2.5 pe-3">
                            {test.result ? label('diagnostic_test_result', test.result) : hasValues(test) ? <NotRecorded>—</NotRecorded> : <NotRecorded />}
                          </td>
                          <td className="py-2.5 pe-3">
                            {test.method ? <bdi dir="ltr">{label('antibody_method', test.method)}</bdi> : <NotRecorded>—</NotRecorded>}
                          </td>
                          <td className="py-2.5 pe-3">
                            <TestValues test={test} empty={<NotRecorded>—</NotRecorded>} />
                          </td>
                          <td className="max-w-64 py-2.5 pe-3 text-navy-800/80">
                            {test.notes ? <bdi>{test.notes}</bdi> : <NotRecorded>—</NotRecorded>}
                          </td>
                          {(clinical || canDelete) && (
                            <td className="py-1.5">
                              <div className="flex justify-end gap-1">
                                {clinical && (
                                  <button
                                    type="button"
                                    className="grid size-9 place-items-center rounded-lg text-navy-800/60 hover:bg-navy-800/5 hover:text-navy-800 focus-visible:outline-2 focus-visible:outline-myelin-500"
                                    aria-label={`تصحيح ${description}`}
                                    title="تصحيح"
                                    onClick={() => open({ kind: 'correct', record: test })}
                                  >
                                    <Pencil className="size-4" aria-hidden="true" />
                                  </button>
                                )}
                                {canDelete && (
                                  <button type="button" className={iconDanger} aria-label={`حذف ${description}`} title="حذف" onClick={() => removal.ask(test)}>
                                    <Trash2 className="size-4" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          }
        </SectionState>
        <p className="mt-3 text-xs text-navy-800/55">تُعرض النتائج كما سُجّلت، دون تفسير. الأحدث تاريخاً أولاً.</p>
      </Panel>

      <ConfirmDialog
        open={removal.target !== null}
        title="حذف سجل الفحص"
        confirmLabel="حذف السجل"
        pending={removal.pending}
        error={removal.error}
        onConfirm={removal.confirm}
        onCancel={removal.cancel}
      >
        <p>
          سيُحذف سجل <bdi dir="auto">{removal.target ? name(removal.target.test_type) : ''}</bdi>
          {removal.target?.test_date ? ` بتاريخ ${formatPartialDate(removal.target.test_date)}` : ''} من ملف المريض.
        </p>
        <p>استخدم «تصحيح» إن كان في السجل خطأ إدخال فقط.</p>
      </ConfirmDialog>

      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}
