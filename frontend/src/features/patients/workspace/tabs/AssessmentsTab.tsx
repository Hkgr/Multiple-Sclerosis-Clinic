import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, Lock, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Link } from 'react-router-dom'
import { GuardDialog } from '../../../../components/form/LeaveDialog'
import { ConfirmDialog } from '../../../../components/ui/ConfirmDialog'
import { Skeleton } from '../../../../components/ui/PageState'
import { formatEdss, formatPartialDate } from '../../../../lib/format'
import { useWorkGuard, type Work } from '../../../../lib/useWorkGuard'
import { usePermissions } from '../../../auth/hooks'
import { useLookupLabel, useLookups } from '../../../lookups/hooks'
import { Panel } from '../../records/PatientSheet'
import { AssessmentForm } from '../../registration/AssessmentForm'
import { FS_SCORES, POWER_SCORES } from '../../registration/assessmentValues'
import { deleteAssessment, type AssessmentRecord } from '../api'
import { chronological, edssPoints } from '../edss'
import { EdssChart } from '../EdssChart'
import { EdssTable } from '../EdssTable'
import { signedEdss } from '../format'
import { useAssessments, useWorkspacePatient } from '../hooks'
import { iconDanger, smallAction } from '../styles'
import { useConfirmDelete } from '../useConfirmDelete'
import { Badge, NotRecorded, SectionState } from '../ui'

const GUARD_MESSAGES = {
  dirty: 'في نموذج التقييم قيم لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد حفظ التقييم. إن غادرت لن تتمكن من التحقق منه بأمان.',
  pending: 'يُحفظ التقييم الآن. انتظر حتى ينتهي.',
}

type Target = { kind: 'create' } | { kind: 'edit'; record: AssessmentRecord }

const LINK_SOURCE: { field: 'visit_id' | 'infusion_id' | 'relapse_id'; label: string }[] = [
  { field: 'visit_id', label: 'زيارة' },
  { field: 'infusion_id', label: 'تسريبة' },
  { field: 'relapse_id', label: 'انتكاسة' },
]

const present = (value: unknown) => value !== null && value !== undefined && value !== ''

/** قيمة رقمية أو «—» إن لم تُسجَّل. الصفر قيمة */
function Value({ value, unit }: { value: number | string | null | undefined; unit?: string }) {
  if (!present(value)) return <NotRecorded>—</NotRecorded>
  return (
    <bdi dir="ltr" className="font-semibold tabular-nums">
      {value}
      {unit && ` ${unit}`}
    </bdi>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold text-navy-800/60">{title}</h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">{children}</dl>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-navy-800/65">{label}</dt>
      <dd>{children}</dd>
    </>
  )
}

/** كل حقول التقييم كما سُجّلت، دون تفسير أو تصنيف */
function AssessmentDetails({ assessment }: { assessment: AssessmentRecord }) {
  const label = useLookupLabel()
  const lookup = (category: string, code: string | null | undefined) => (code ? label(category, code) : null)
  return (
    <div className="grid gap-5 border-t border-navy-800/[0.06] pt-4 sm:grid-cols-2 xl:grid-cols-3">
      <Group title="المنظومات الوظيفية (Kurtzke FS)">
        {FS_SCORES.map((score) => (
          <Row key={score.name} label={score.label}>
            <Value value={assessment[score.name]} />
          </Row>
        ))}
      </Group>
      <Group title="المشي والقوة العضلية">
        <Row label="مسافة المشي">
          <Value value={assessment.walking_distance_m} unit="م" />
        </Row>
        <Row label="وسيلة المساعدة">{lookup('walking_aid', assessment.walking_aid) ?? <NotRecorded>—</NotRecorded>}</Row>
        {POWER_SCORES.map((score) => (
          <Row key={score.name} label={`القوة: ${score.label}`}>
            <Value value={present(assessment[score.name]) ? `${assessment[score.name]}/5` : null} />
          </Row>
        ))}
      </Group>
      <Group title="البصر">
        <Row label="حدة البصر يمين">
          <Value value={assessment.visual_acuity_right} />
        </Row>
        <Row label="حدة البصر يسار">
          <Value value={assessment.visual_acuity_left} />
        </Row>
        <Row label="RAPD">{assessment.rapd === true ? 'نعم' : assessment.rapd === false ? 'لا' : <NotRecorded>—</NotRecorded>}</Row>
        <Row label="رؤية الألوان يمين">{lookup('color_vision', assessment.color_vision_right) ?? <NotRecorded>—</NotRecorded>}</Row>
        <Row label="رؤية الألوان يسار">{lookup('color_vision', assessment.color_vision_left) ?? <NotRecorded>—</NotRecorded>}</Row>
      </Group>
      <Group title="T25FW وSDMT وPHQ-9">
        {assessment.t25fw_unable ? (
          <Row label="T25FW">غير قادر على الإجراء</Row>
        ) : (
          <>
            <Row label="T25FW الخطوات">
              <Value value={assessment.t25fw_steps} />
            </Row>
            <Row label="T25FW المحاولة 1">
              <Value value={assessment.t25fw_trial1_sec} unit="ث" />
            </Row>
            <Row label="T25FW المحاولة 2">
              <Value value={assessment.t25fw_trial2_sec} unit="ث" />
            </Row>
          </>
        )}
        <Row label="SDMT">
          <Value value={assessment.sdmt_correct} />
        </Row>
        <Row label="PHQ-9">{lookup('phq9_severity', assessment.phq9_severity) ?? <NotRecorded>—</NotRecorded>}</Row>
      </Group>
      <div className="sm:col-span-2">
        <h4 className="mb-1.5 text-xs font-semibold text-navy-800/60">ملاحظات</h4>
        <p className="text-sm leading-relaxed whitespace-pre-line" dir="auto">
          {assessment.notes ?? <NotRecorded>لا ملاحظات.</NotRecorded>}
        </p>
      </div>
    </div>
  )
}

/** التقييم العصبي وEDSS: منحنى زمني، وسجل كل التقييمات من كل المصادر، وإضافة وتعديل وحذف المستقل منها */
export default function AssessmentsTab() {
  const patient = useWorkspacePatient()
  const lookups = useLookups()
  const label = useLookupLabel()
  const assessments = useAssessments(patient.id)
  const { can } = usePermissions()
  const clinical = can('clinical.manage')
  const canDelete = can('patients.delete')
  const [target, setTarget] = useState<Target | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const [formWork, setFormWork] = useState<Work>('clean')
  const onWorkChange = useCallback((work: Work) => setFormWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: formWork, form: formWork })
  const removal = useConfirmDelete<AssessmentRecord>(patient.id, (id) => deleteAssessment(patient.id, id), {
    done: 'حُذف التقييم.',
    conflict: 'هذا التقييم مرتبط بزيارة أو تسريبة أو انتكاسة، ويُحذف من مصدره.',
  })

  const records = useMemo(() => assessments.data ?? [], [assessments.data])
  const points = useMemo(() => edssPoints(records), [records])
  // الفرق عن قيمة EDSS المسجّلة السابقة زمنياً، لكل تقييم فيه قيمة
  const previousEdss = useMemo(
    () => new Map(chronological(points).flatMap(({ point, previous }) => (previous ? [[point.assessment_id, previous.edss] as const] : []))),
    [points],
  )

  const open = (next: Target) => guard('form', () => setTarget(next))
  const close = () => guard('form', () => setTarget(null))
  const toggle = (id: number) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const source = (assessment: AssessmentRecord) => label('assessment_context', assessment.context) ?? assessment.context
  const describe = (assessment: AssessmentRecord) => `التقييم بتاريخ ${formatPartialDate(assessment.assessment_date)}`

  return (
    <div className="space-y-4">
      {clinical && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="إجراءات التقييم">
          <button type="button" className={smallAction} aria-pressed={target?.kind === 'create'} onClick={() => open({ kind: 'create' })}>
            <Plus className="size-4" aria-hidden="true" />
            إضافة تقييم عصبي
          </button>
        </div>
      )}

      {target && clinical && (
        lookups.data ? (
          <AssessmentForm
            key={target.kind === 'edit' ? `edit-${target.record.id}` : 'create'}
            patient={patient}
            lookups={lookups.data}
            mode={target.kind}
            record={target.kind === 'edit' ? target.record : undefined}
            onSaved={(replayed) => {
              toast.success(target.kind === 'edit' ? 'حُفظ تعديل التقييم.' : replayed ? 'تبيّن أن التقييم حُفظ في المحاولة السابقة، ولم يُكرَّر.' : 'حُفظ التقييم العصبي.')
              setTarget(null)
            }}
            onSkip={close}
            onWorkChange={onWorkChange}
          />
        ) : (
          <Skeleton className="h-96 w-full rounded-2xl" />
        )
      )}

      <Panel title="مسار EDSS">
        <SectionState pending={assessments.isPending} error={assessments.error} onRetry={() => void assessments.refetch()} label="التقييمات" rows={4}>
          {() =>
            points.length > 0 ? (
              <>
                <EdssChart points={points} />
                <EdssTable points={points} />
                <p className="mt-3 text-xs text-navy-800/55">
                  تظهر القيم المسجّلة فقط، موصولة بخط بين تواريخها دون قيم مفترضة. التقييم الذي لم تُسجَّل فيه EDSS لا يظهر، ولا يُعدّ صفراً.
                </p>
              </>
            ) : (
              <p className="rounded-xl bg-mist-50 px-4 py-6 text-center text-sm text-navy-800/60">
                {records.length > 0 ? 'لا توجد قيمة EDSS في التقييمات المسجّلة.' : 'لا توجد قيم EDSS مسجّلة لهذا المريض بعد.'}
              </p>
            )
          }
        </SectionState>
      </Panel>

      <Panel title="سجل التقييمات">
        <SectionState pending={assessments.isPending} error={assessments.error} onRetry={() => void assessments.refetch()} label="سجل التقييمات">
          {() =>
            records.length === 0 ? (
              <p className="text-sm text-navy-800/65">لا توجد تقييمات عصبية مسجّلة لهذا المريض.</p>
            ) : (
              <ol className="space-y-3">
                {records.map((assessment) => {
                  const linked = LINK_SOURCE.find((link) => present(assessment[link.field]))
                  const locked = assessment.source_locked || linked !== undefined
                  const previous = previousEdss.get(assessment.id)
                  const edss = assessment.edss
                  const isOpen = expanded.has(assessment.id)
                  const detailsId = `assessment-${assessment.id}-details`
                  return (
                    <li key={assessment.id} className="rounded-xl bg-white p-4 ring-1 ring-navy-800/[0.07]">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold">{formatPartialDate(assessment.assessment_date)}</h3>
                            <Badge>{source(assessment)}</Badge>
                            {locked && (
                              <Badge tone="bg-navy-600/[0.07] text-navy-700">
                                <Lock className="size-3" aria-hidden="true" />
                                {linked ? `من ${linked.label}: للعرض فقط` : 'للعرض فقط'}
                              </Badge>
                            )}
                            {present(assessment.infusion_id) && (
                              <Link to={`/patients/${patient.id}/infusions/${assessment.infusion_id}`} className="text-xs font-medium text-myelin-600 underline-offset-2 hover:underline">
                                فتح جلسة التسريب
                              </Link>
                            )}
                            {present(assessment.relapse_id) && (
                              <Link to={`/patients/${patient.id}/relapses#relapse-${assessment.relapse_id}`} className="text-xs font-medium text-myelin-600 underline-offset-2 hover:underline">
                                فتح سجل الانتكاسة
                              </Link>
                            )}
                          </div>
                          <p className="text-xs text-navy-800/60">الفاحص: {assessment.assessor?.name ?? 'لم يُسجَّل'}</p>
                        </div>
                        <div className="flex items-center gap-4">
                          <div className="text-end">
                            <p className="text-xs text-navy-800/60">EDSS</p>
                            <p className="text-lg font-semibold">
                              {edss === null || edss === undefined ? (
                                <NotRecorded>لم تُسجَّل</NotRecorded>
                              ) : (
                                <bdi dir="ltr" className="tabular-nums">
                                  {formatEdss(edss)}
                                </bdi>
                              )}
                            </p>
                            {edss !== null && edss !== undefined && previous !== undefined && (
                              <p className="text-xs text-navy-800/60">
                                الفرق عن السابقة:{' '}
                                <bdi dir="ltr" className="tabular-nums">
                                  {signedEdss(Math.round((edss - previous) * 10) / 10)}
                                </bdi>
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button type="button" className={smallAction} aria-expanded={isOpen} aria-controls={detailsId} onClick={() => toggle(assessment.id)}>
                          <ChevronDown className={`size-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                          {isOpen ? 'إخفاء التفاصيل' : 'كل القيم'}
                        </button>
                        {!locked && clinical && (
                          <button type="button" className={smallAction} aria-label={`تعديل ${describe(assessment)}`} onClick={() => open({ kind: 'edit', record: assessment })}>
                            <Pencil className="size-4" aria-hidden="true" />
                            تعديل
                          </button>
                        )}
                        {!locked && canDelete && (
                          <button type="button" className={iconDanger} aria-label={`حذف ${describe(assessment)}`} title="حذف" onClick={() => removal.ask(assessment)}>
                            <Trash2 className="size-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <div id={detailsId} hidden={!isOpen} className="mt-3">
                        {isOpen && <AssessmentDetails assessment={assessment} />}
                      </div>
                    </li>
                  )
                })}
              </ol>
            )
          }
        </SectionState>
        <p className="mt-3 text-xs text-navy-800/55">
          الأحدث أولاً، من كل المصادر. تقييمات الزيارات والتسريبات والانتكاسات تُعدَّل وتُحذف من مصدرها.
        </p>
      </Panel>

      <ConfirmDialog
        open={removal.target !== null}
        title="حذف التقييم العصبي"
        confirmLabel="حذف التقييم"
        pending={removal.pending}
        error={removal.error}
        onConfirm={removal.confirm}
        onCancel={removal.cancel}
      >
        <p>سيُحذف {removal.target ? describe(removal.target) : 'التقييم'} من ملف المريض، ومعه قيمة EDSS فيه إن وُجدت.</p>
        <p>استخدم «تعديل» إن كان في التقييم خطأ إدخال فقط.</p>
      </ConfirmDialog>

      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}
