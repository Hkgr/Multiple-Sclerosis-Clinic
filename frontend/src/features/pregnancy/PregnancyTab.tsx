import { useCallback, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Plus, Pencil, ShieldAlert, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatPartialDate } from '../../lib/format'
import { strongestWork, useWorkGuard, type Work } from '../../lib/useWorkGuard'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel } from '../lookups/hooks'
import { Panel } from '../patients/records/PatientSheet'
import { refreshPatient } from '../patients/workspace/api'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { iconDanger, smallAction } from '../patients/workspace/styles'
import { deletePregnancy, fetchPregnancies, isPregnancyChanged, pregnancyKeys, type SavedPregnancy } from './api'
import { PregnancyForm } from './PregnancyForm'
import { exposureText, formFromRecord, needsStatusReview, ONGOING, otherOngoing } from './pregnancyValues'
import { ReproductiveStatus } from './ReproductiveStatus'

const GUARD_MESSAGES = {
  dirty: 'في الحمل والصحة الإنجابية تعديلات لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد الحفظ. إن غادرت لن تعرف إن كان قد تم.',
  pending: 'يُحفظ الآن. انتظر حتى ينتهي.',
}

type Editor = { mode: 'new' } | { mode: 'edit'; record: SavedPregnancy } | null

/**
 * 2.3 الحمل والصحة الإنجابية: للإناث فقط (التبويب لا يظهر لغيرهن، والوصول المباشر إلى المسار يُرفض هنا أيضاً).
 * القراءة patients.view، والإضافة والتعديل clinical.manage، والحذف المؤرشف patients.delete (صلاحيات الخادم).
 * لا توصيات علاجية تلقائية.
 */
export default function PregnancyTab() {
  const patient = useWorkspacePatient()
  if (patient.sex !== 'female') {
    return (
      <Panel title="الحمل والصحة الإنجابية">
        <p role="note" className="text-sm text-navy-800/70">
          هذا القسم للإناث فقط.
        </p>
      </Panel>
    )
  }
  return <PregnancyWorkspace />
}

function PregnancyWorkspace() {
  const patient = useWorkspacePatient()
  const queryClient = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('clinical.manage')
  const canDelete = can('patients.delete')
  const [readDenied, setReadDenied] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [statusReview, setStatusReview] = useState(false)
  const [formWork, setFormWork] = useState<Work>('clean')
  const [statusWork, setStatusWork] = useState<Work>('clean')
  const onFormWork = useCallback((work: Work) => setFormWork(work), [])
  const onStatusWork = useCallback((work: Work) => setStatusWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: strongestWork(formWork, statusWork), form: formWork })
  const query = useQuery({ queryKey: pregnancyKeys.list(patient.id), queryFn: () => fetchPregnancies(patient.id), enabled: !readDenied })
  const listDenied = query.error !== null && toApiError(query.error).status === 403

  const denyRead = useCallback(() => {
    setReadDenied(true)
    setEditor(null)
  }, [])

  // رفض القراءة من الاستعلام نفسه: أثناء العرض، لا في effect
  if (listDenied && !readDenied) denyRead()

  // ولا يبقى في الذاكرة ما رُفضت قراءته
  useEffect(() => {
    if (readDenied) queryClient.removeQueries({ queryKey: pregnancyKeys.list(patient.id) })
  }, [readDenied, queryClient, patient.id])

  if (readDenied || listDenied) {
    return (
      <Panel title="الحمل والصحة الإنجابية">
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-navy-800/75">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          لا تملك صلاحية الاطلاع على سجل الحمل لهذه المريضة.
        </p>
      </Panel>
    )
  }

  const list = query.data ?? []

  function saved(record: SavedPregnancy, before: string | null) {
    setEditor(null)
    // انتهى حمل والحالة ما زالت «حمل حالي»: مراجعة الحالة، لا تغييرها
    const ongoingLeft = otherOngoing(list, record.id) !== null
    if (needsStatusReview({ before, after: record.outcome, status: patient.reproductive_status ?? null, ongoingLeft })) setStatusReview(true)
  }

  return (
    <div className="space-y-4">
      <ReproductiveStatus
        patient={patient}
        canEdit={canEdit}
        reviewRequested={statusReview}
        onReviewDone={() => setStatusReview(false)}
        onWorkChange={onStatusWork}
      />

      <Panel
        title="سجل الأحمال"
        actions={
          canEdit &&
          editor === null &&
          query.isSuccess && (
            <button type="button" className={smallAction} onClick={() => setEditor({ mode: 'new' })}>
              <Plus className="size-4" aria-hidden="true" />
              إضافة حمل
            </button>
          )
        }
      >
        <div className="space-y-4">
          {editor && (
            <PregnancyForm
              key={editor.mode === 'edit' ? editor.record.id : 'new'}
              patientId={patient.id}
              record={editor.mode === 'edit' ? editor.record : null}
              list={list}
              onSaved={saved}
              onCancel={() => guard('form', () => setEditor(null))}
              onWorkChange={onFormWork}
              onReadDenied={denyRead}
            />
          )}
          {query.isPending ? (
            <div role="status" aria-label="جارٍ تحميل سجل الأحمال" className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : query.isError ? (
            <InlineError message={`تعذّر تحميل سجل الأحمال. ${toApiError(query.error).message}`} onRetry={() => void query.refetch()} />
          ) : list.length === 0 ? (
            <p className="text-sm text-navy-800/65">لم يُسجَّل أي حمل لهذه المريضة.</p>
          ) : (
            <ul aria-label="الأحمال المسجّلة" className="space-y-3">
              {list.map((record) => (
                <PregnancyItem
                  key={record.id}
                  patientId={patient.id}
                  record={record}
                  canEdit={canEdit && editor === null}
                  canDelete={canDelete && editor === null}
                  onEdit={() => setEditor({ mode: 'edit', record })}
                />
              ))}
            </ul>
          )}
        </div>
      </Panel>
      <GuardDialog open={dialog.open} work={dialog.work} messages={GUARD_MESSAGES} onStay={dialog.stay} onLeave={dialog.leave} />
    </div>
  )
}

function PregnancyItem({ patientId, record, canEdit, canDelete, onEdit }: { patientId: number; record: SavedPregnancy; canEdit: boolean; canDelete: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const label = useLookupLabel()
  const [open, setOpen] = useState(false)
  // النسخة التي فُتحت عليها نافذة الحذف، مثبّتة: تحديث القائمة في الخلفية لا يبدّل البصمة التي يُرسل بها الحذف
  const [pinned, setPinned] = useState<Pick<SavedPregnancy, 'id' | 'revision' | 'pregnancy_start_date' | 'outcome'> | null>(null)
  const [deleteError, setDeleteError] = useState<{ message: string; stale: boolean } | null>(null)
  const ongoing = record.outcome === ONGOING
  const detailsId = `pregnancy-${record.id}-details`
  const startOf = (row: Pick<SavedPregnancy, 'pregnancy_start_date'>) =>
    row.pregnancy_start_date ? `بدأ ${formatPartialDate(row.pregnancy_start_date) ?? row.pregnancy_start_date}` : 'تاريخ البدء غير مسجّل'
  const outcomeOf = (row: Pick<SavedPregnancy, 'outcome'>) =>
    row.outcome === ONGOING ? 'حمل مستمر' : row.outcome ? (label('pregnancy_outcome', row.outcome) ?? row.outcome) : 'النتيجة غير محددة'
  const start = startOf(record)
  const outcome = outcomeOf(record)
  // تغيّر السجل المعروض بعد فتح النافذة: لا يُحذف قبل أن يراجعه المستخدم
  const changedSinceOpened = pinned !== null && pinned.revision !== record.revision
  const remove = useMutation({ retry: false, mutationFn: (target: { id: number; revision: string }) => deletePregnancy(patientId, target.id, target.revision) })

  function close() {
    setPinned(null)
    setDeleteError(null)
  }

  function confirmDelete() {
    if (!pinned) return
    setDeleteError(null)
    remove.mutate({ id: pinned.id, revision: pinned.revision }, {
      onSuccess: () => {
        setPinned(null)
        void refreshPatient(queryClient, patientId)
        toast.success('حُذف سجل الحمل (مؤرشف).')
      },
      onError: (error) => {
        const apiError = toApiError(error)
        if (apiError.status === 404) {
          setPinned(null)
          void refreshPatient(queryClient, patientId)
          toast.info('كان سجل الحمل قد حُذف من مكان آخر.')
        } else if (isPregnancyChanged(apiError)) {
          setDeleteError({ message: 'عُدّل هذا السجل من مكان آخر بعد أن عُرض، فلم يُحذف. أغلق النافذة وراجع آخر نسخة قبل الحذف.', stale: true })
          void refreshPatient(queryClient, patientId)
        } else if (apiError.status === 403) setDeleteError({ message: 'لا تملك صلاحية حذف سجل الحمل.', stale: true })
        else setDeleteError({ message: `لم يتأكد الحذف. ${apiError.message} أعد المحاولة: الإعادة آمنة.`, stale: false })
      },
    })
  }

  return (
    <li className={`rounded-xl p-4 ring-1 ${ongoing ? 'bg-myelin-500/[0.06] ring-myelin-500/40' : 'bg-white ring-navy-800/10'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-navy-800">
            {ongoing && <span className="rounded-full bg-myelin-600 px-2 py-0.5 text-xs font-semibold text-white">حمل مستمر</span>}
            <span>{start}</span>
          </p>
          <p className="mt-0.5 text-sm text-navy-800/70">
            {ongoing ? 'لم ينتهِ بعد' : outcome}
            {record.treatment_name && ` · العلاج: ${record.treatment_name}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={smallAction} aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((value) => !value)}>
            <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            التفاصيل
          </button>
          {canEdit && (
            <button type="button" className={smallAction} onClick={onEdit}>
              <Pencil className="size-4" aria-hidden="true" />
              تعديل
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className={iconDanger}
              aria-label="حذف سجل الحمل"
              onClick={() => setPinned({ id: record.id, revision: record.revision, pregnancy_start_date: record.pregnancy_start_date, outcome: record.outcome })}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {open && <PregnancyDetails id={detailsId} record={record} />}
      <ConfirmDialog
        open={pinned !== null}
        title="حذف سجل الحمل"
        confirmLabel="حذف السجل"
        pending={remove.isPending}
        error={deleteError?.message ?? (changedSinceOpened ? 'عُدّل هذا السجل من مكان آخر بعد فتح النافذة. أغلقها وراجع آخر نسخة قبل الحذف.' : null)}
        confirmDisabled={deleteError?.stale === true || changedSinceOpened}
        onConfirm={confirmDelete}
        onCancel={close}
      >
        {pinned && (
          <p>
            سيُحذف سجل الحمل ({startOf(pinned)} · {outcomeOf(pinned)}) من السجل الظاهر، ويبقى مؤرشفاً في قاعدة البيانات وسجل التدقيق.
          </p>
        )}
      </ConfirmDialog>
    </li>
  )
}

function PregnancyDetails({ id, record }: { id: string; record: SavedPregnancy }) {
  const label = useLookupLabel()
  const form = formFromRecord(record)
  const date = (value: string | null) => (value ? (formatPartialDate(value) ?? value) : 'غير مسجّل')
  const rows: [string, string][] = [
    ['تاريخ بدء الحمل', date(record.pregnancy_start_date)],
    [
      'العلاج وقت الحمل',
      record.treatment_name ? `${record.treatment_name}${record.treatment_deleted ? ' (محذوف من سجل العلاجات، والارتباط محفوظ)' : ''}` : 'غير مسجّل',
    ],
    ['تاريخ إيقاف العلاج', date(record.treatment_stop_date)],
    ['التعرض للدواء', exposureText(form.exposure)],
    ['نتيجة الحمل', record.outcome ? (label('pregnancy_outcome', record.outcome) ?? record.outcome) : 'غير محددة'],
    ['انتكاسة خلال 12 شهراً بعد الولادة', record.relapse_12m_postpartum ? (label('yes_no_unknown', record.relapse_12m_postpartum) ?? record.relapse_12m_postpartum) : 'غير مسجّلة'],
    ['تاريخ استئناف العلاج', date(record.treatment_resume_date)],
    ['ملاحظات', record.notes ?? 'لا ملاحظات'],
  ]
  return (
    <dl id={id} className="mt-3 grid gap-x-6 gap-y-2 border-t border-navy-800/[0.08] pt-3 text-sm sm:grid-cols-2">
      {rows.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-xs text-navy-800/60">{term}</dt>
          <dd className="font-medium break-words whitespace-pre-line text-navy-800">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
