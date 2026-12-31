import { useCallback, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ClipboardCheck, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { GuardDialog } from '../../components/form/LeaveDialog'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { InlineError, Skeleton } from '../../components/ui/PageState'
import { toApiError } from '../../lib/apiError'
import { formatEdss, formatPartialDate } from '../../lib/format'
import { useWorkGuard, type Work } from '../../lib/useWorkGuard'
import { usePermissions } from '../auth/hooks'
import { useLookupLabel } from '../lookups/hooks'
import { Panel } from '../patients/records/PatientSheet'
import { refreshPatient } from '../patients/workspace/api'
import { useWorkspacePatient } from '../patients/workspace/hooks'
import { iconDanger, smallAction } from '../patients/workspace/styles'
import { deleteRelapse, fetchRelapses, isRelapseChanged, relapseKeys, type SavedRelapse } from './api'
import { RelapseForm } from './RelapseForm'
import { awaitingAssessment, doseText } from './relapseValues'

const GUARD_MESSAGES = {
  dirty: 'في سجل الانتكاسة تعديلات لم تُحفظ، وستُفقد إن غادرت.',
  uncertain: 'لم يتأكد الحفظ. إن غادرت لن تعرف إن كان قد تم.',
  pending: 'يُحفظ الآن. انتظر حتى ينتهي.',
}

type Editor = { mode: 'new' } | { mode: 'edit'; record: SavedRelapse; assessment: boolean } | null

/**
 * 5.1 الانتكاسات: سجل لكل انتكاسة، الأحدث بدءاً أولاً. للجنسين.
 * القراءة patients.view، والتسجيل والتعديل clinical.manage، والحذف المؤرشف patients.delete (صلاحيات الخادم).
 * EDSS أثناء الانتكاسة تقييم عصبي مرتبط يُعدَّل من هنا فقط. لا توصيات علاجية ولا استنتاج.
 */
export default function RelapsesTab() {
  const patient = useWorkspacePatient()
  const queryClient = useQueryClient()
  const { hash } = useLocation()
  const { can } = usePermissions()
  const canEdit = can('clinical.manage')
  const canDelete = can('patients.delete')
  const [readDenied, setReadDenied] = useState(false)
  const [editor, setEditor] = useState<Editor>(null)
  const [formWork, setFormWork] = useState<Work>('clean')
  const onFormWork = useCallback((work: Work) => setFormWork(work), [])
  const { guard, dialog } = useWorkGuard({ page: formWork, form: formWork })
  const query = useQuery({ queryKey: relapseKeys.list(patient.id), queryFn: () => fetchRelapses(patient.id), enabled: !readDenied })
  const listDenied = query.error !== null && toApiError(query.error).status === 403
  // رابط من التقييمات (#relapse-ID): يُفتح ذلك السجل
  const target = /^#relapse-(\d+)$/.exec(hash)?.[1]

  const denyRead = useCallback(() => {
    setReadDenied(true)
    setEditor(null)
  }, [])

  if (listDenied && !readDenied) denyRead()

  // ولا يبقى في الذاكرة ما رُفضت قراءته
  useEffect(() => {
    if (readDenied) queryClient.removeQueries({ queryKey: relapseKeys.list(patient.id) })
  }, [readDenied, queryClient, patient.id])

  useEffect(() => {
    if (target && query.isSuccess) document.getElementById(`relapse-${target}`)?.scrollIntoView({ block: 'start' })
  }, [target, query.isSuccess])

  if (readDenied || listDenied) {
    return (
      <Panel title="الانتكاسات">
        <p role="alert" className="flex items-start gap-2 text-sm font-medium text-navy-800/75">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.
        </p>
      </Panel>
    )
  }

  const list = query.data ?? []
  const open = (next: Editor) => guard('form', () => setEditor(next))
  // السجل المفتوح للتعديل لم يعد في آخر قائمة مقروءة: حُذف (مؤرشفاً) من مكان آخر، فلا يُعرض نشطاً قابلاً للحفظ
  const gone = editor?.mode === 'edit' && query.isSuccess && !list.some((row) => row.id === editor.record.id)

  return (
    <div className="space-y-4">
      <Panel
        title="الانتكاسات"
        actions={
          canEdit &&
          editor === null &&
          query.isSuccess && (
            <button type="button" className={smallAction} onClick={() => setEditor({ mode: 'new' })}>
              <Plus className="size-4" aria-hidden="true" />
              تسجيل انتكاسة جديدة
            </button>
          )
        }
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-navy-800/60">
            الانتكاسة الكاذبة تبقى في السجل ولا تُحتسب في عدد الانتكاسات. غياب السجلات لا يعني أن المريض بلا انتكاسات.
          </p>
          {editor && (
            <RelapseForm
              key={editor.mode === 'edit' ? `${editor.record.id}:${editor.assessment ? 'a' : 'e'}` : 'new'}
              patientId={patient.id}
              record={editor.mode === 'edit' ? editor.record : null}
              focusAssessment={editor.mode === 'edit' && editor.assessment}
              onSaved={() => setEditor(null)}
              onCancel={() => guard('form', () => setEditor(null))}
              onWorkChange={onFormWork}
              onReadDenied={denyRead}
              gone={gone}
            />
          )}
          {query.isPending ? (
            <div role="status" aria-label="جارٍ تحميل سجل الانتكاسات" className="space-y-2.5">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : query.isError ? (
            <InlineError message={`تعذّر تحميل سجل الانتكاسات. ${toApiError(query.error).message}`} onRetry={() => void query.refetch()} />
          ) : list.length === 0 ? (
            <p className="text-sm text-navy-800/65">لم تُسجَّل أي انتكاسة لهذا المريض في النظام.</p>
          ) : (
            <ul aria-label="الانتكاسات المسجّلة" className="space-y-3">
              {list.map((record) => (
                <RelapseItem
                  key={record.id}
                  patientId={patient.id}
                  record={record}
                  initiallyOpen={target === String(record.id)}
                  canEdit={canEdit && editor === null}
                  canDelete={canDelete && editor === null}
                  onEdit={(assessment) => open({ mode: 'edit', record, assessment })}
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

type Pinned = Pick<SavedRelapse, 'id' | 'revision' | 'onset_date' | 'edss_during'>

function RelapseItem({
  patientId,
  record,
  initiallyOpen,
  canEdit,
  canDelete,
  onEdit,
}: {
  patientId: number
  record: SavedRelapse
  initiallyOpen: boolean
  canEdit: boolean
  canDelete: boolean
  onEdit: (assessment: boolean) => void
}) {
  const queryClient = useQueryClient()
  const label = useLookupLabel()
  const [open, setOpen] = useState(initiallyOpen)
  // النسخة التي فُتحت عليها نافذة الحذف، مثبّتة: تحديث القائمة في الخلفية لا يبدّل البصمة التي يُرسل بها الحذف
  const [pinned, setPinned] = useState<Pinned | null>(null)
  const [deleteError, setDeleteError] = useState<{ message: string; stale: boolean } | null>(null)
  const pseudo = record.pseudo_relapse === 'yes'
  const waiting = awaitingAssessment(record)
  const detailsId = `relapse-${record.id}-details`
  const onsetOf = (row: Pick<SavedRelapse, 'onset_date'>) => `بدأت ${formatPartialDate(row.onset_date) ?? row.onset_date}`
  const changedSinceOpened = pinned !== null && pinned.revision !== record.revision
  const remove = useMutation({ retry: false, mutationFn: (target: { id: number; revision: string }) => deleteRelapse(patientId, target.id, target.revision) })
  const systems = record.systems.map((row) => label('neuro_system', row.neuro_system) ?? row.neuro_system).join('، ')

  function close() {
    setPinned(null)
    setDeleteError(null)
  }

  /**
   * المحذوف يخرج من القائمة فوراً، ولا يعيده رد قراءة بدأ قبل الحذف: تُلغى القراءات الجارية للقائمة،
   * ثم يُعاد تحميلها (refreshPatient) من الخادم.
   */
  async function dropFromList(id: number) {
    const key = relapseKeys.list(patientId)
    await queryClient.cancelQueries({ queryKey: key, exact: true })
    queryClient.setQueryData<SavedRelapse[]>(key, (rows) => rows?.filter((row) => row.id !== id))
    await refreshPatient(queryClient, patientId)
  }

  function confirmDelete() {
    if (!pinned) return
    setDeleteError(null)
    const target = { id: pinned.id, revision: pinned.revision }
    remove.mutate(
      target,
      {
        onSuccess: () => {
          setPinned(null)
          void dropFromList(target.id)
          toast.success('حُذف سجل الانتكاسة (مؤرشف) مع تقييمه المرتبط.')
        },
        onError: (error) => {
          const apiError = toApiError(error)
          if (apiError.status === 404) {
            setPinned(null)
            void dropFromList(target.id)
            toast.info('كان سجل الانتكاسة قد حُذف من مكان آخر.')
          } else if (isRelapseChanged(apiError)) {
            setDeleteError({ message: 'عُدّل هذا السجل من مكان آخر بعد أن عُرض، فلم يُحذف. أغلق النافذة وراجع آخر نسخة قبل الحذف.', stale: true })
            void refreshPatient(queryClient, patientId)
          } else if (apiError.status === 403) {
            setDeleteError({ message: 'لا تملك صلاحية حذف سجل الانتكاسة.', stale: true })
            // قد تكون القراءة رُفضت أيضاً: تُعاد عبر استعلام القائمة نفسه، فرفضها يمر بمسار الرفض في التبويب
            void queryClient.refetchQueries({ queryKey: relapseKeys.list(patientId), exact: true, type: 'active' })
          } else {
            setDeleteError({ message: `لم يتأكد الحذف. ${apiError.message} أعد المحاولة: الإعادة آمنة.`, stale: false })
          }
        },
      },
    )
  }

  return (
    <li
      id={`relapse-${record.id}`}
      className={`scroll-mt-24 rounded-xl p-4 ring-1 ${waiting && !pseudo ? 'bg-gold-400/[0.08] ring-gold-500/40' : pseudo ? 'bg-navy-800/[0.03] ring-navy-800/15' : 'bg-white ring-navy-800/10'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-navy-800">
            <span>{onsetOf(record)}</span>
            {waiting && <span className="rounded-full bg-gold-500/20 px-2 py-0.5 text-xs font-semibold text-[#6b480c]">بانتظار التقييم</span>}
            {pseudo && <span className="rounded-full bg-navy-800/10 px-2 py-0.5 text-xs font-semibold text-navy-800/80">انتكاسة كاذبة: لا تُحتسب</span>}
          </p>
          <p className="mt-0.5 text-sm text-navy-800/70">
            {record.severity ? `الشدة: ${label('severity', record.severity) ?? record.severity}` : 'الشدة غير مسجّلة'}
            {systems && ` · ${systems}`}
            {record.edss_during !== null && ` · EDSS أثناءها ${formatEdss(record.edss_during)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={smallAction} aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((value) => !value)}>
            <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            التفاصيل
          </button>
          {canEdit && waiting && (
            <button type="button" className={smallAction} onClick={() => onEdit(true)}>
              <ClipboardCheck className="size-4" aria-hidden="true" />
              استكمال التقييم
            </button>
          )}
          {canEdit && (
            <button type="button" className={smallAction} onClick={() => onEdit(false)}>
              <Pencil className="size-4" aria-hidden="true" />
              تعديل
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className={iconDanger}
              aria-label="حذف سجل الانتكاسة"
              onClick={() => setPinned({ id: record.id, revision: record.revision, onset_date: record.onset_date, edss_during: record.edss_during })}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {open && <RelapseDetails id={detailsId} record={record} />}
      <ConfirmDialog
        open={pinned !== null}
        title="حذف سجل الانتكاسة"
        confirmLabel="حذف السجل"
        pending={remove.isPending}
        error={deleteError?.message ?? (changedSinceOpened ? 'عُدّل هذا السجل من مكان آخر بعد فتح النافذة. أغلقها وراجع آخر نسخة قبل الحذف.' : null)}
        confirmDisabled={deleteError?.stale === true || changedSinceOpened}
        onConfirm={confirmDelete}
        onCancel={close}
      >
        {pinned && (
          <p>
            سيُحذف سجل الانتكاسة ({onsetOf(pinned)}
            {pinned.edss_during !== null ? ` · EDSS أثناءها ${formatEdss(pinned.edss_during)}` : ''}) وتقييمه العصبي المرتبط من السجل الظاهر، ويبقيان مؤرشفين في قاعدة
            البيانات وسجل التدقيق.
          </p>
        )}
      </ConfirmDialog>
    </li>
  )
}

function RelapseDetails({ id, record }: { id: string; record: SavedRelapse }) {
  const label = useLookupLabel()
  const date = (value: string | null) => (value ? (formatPartialDate(value) ?? value) : 'غير مسجّل')
  const pick = (category: string, value: string | null, empty = 'غير مسجّل') => (value ? (label(category, value) ?? value) : empty)
  const flag = (value: boolean | null) => (value === null ? 'غير مسجّل' : value ? 'نعم' : 'لا')
  const edss = (value: number | null) => (value === null ? 'غير مسجّل' : formatEdss(value))
  const rows = (category: string, items: { code: string; details: string | null; extra?: string[] }[]) =>
    items.length === 0
      ? 'غير مسجّل'
      : items.map((item) => [label(category, item.code) ?? item.code, ...(item.extra ?? []), item.details ?? ''].filter(Boolean).join(' · ')).join('\n')
  const treatment = record.treatment_name
    ? `${record.treatment_name}${record.treatment_deleted ? ' (محذوف من سجل العلاجات، والارتباط محفوظ)' : ''}`
    : record.treatment_id !== null
      ? 'علاج مرتبط غير متاح للعرض'
      : 'غير مسجّل'
  const entries: [string, string][] = [
    ['تاريخ البدء', date(record.onset_date)],
    ['تاريخ التقييم', record.assessment_date ? date(record.assessment_date) : 'لم يُقيَّم بعد'],
    ...(record.assessment_record_date && record.assessment_record_date !== record.assessment_date
      ? ([['تاريخ التقييم العصبي المرتبط', date(record.assessment_record_date)]] as [string, string][])
      : []),
    ['الأعراض الجديدة', record.new_symptoms ?? 'غير مسجّلة'],
    ['العلامات الموضوعية', record.objective_signs ?? 'غير مسجّلة'],
    ['الأجهزة العصبية المصابة', rows('neuro_system', record.systems.map((row) => ({ code: row.neuro_system, details: row.details })))],
    ['استمرت 24 ساعة أو أكثر', pick('yes_no_unknown', record.lasted_24h)],
    ['انتكاسة كاذبة', pick('yes_no_unclear', record.pseudo_relapse)],
    ['الشدة', pick('severity', record.severity, 'غير مسجّلة')],
    ['أثّرت في الأنشطة اليومية', flag(record.affected_daily_activities)],
    ['استدعت دخول المستشفى', flag(record.hospitalized)],
    ['العوامل المحرّضة', rows('relapse_trigger', record.triggers.map((row) => ({ code: row.trigger_factor, details: row.details })))],
    ['العلاج المعدّل للمرض وقتها', treatment],
    [
      'علاج الانتكاسة',
      rows(
        'relapse_therapy',
        record.therapies.map((row) => ({
          code: row.therapy,
          details: row.details,
          extra: [doseText(row.therapy, row.dose_mg_per_day), row.duration_days !== null ? `${row.duration_days} يوم` : ''],
        })),
      ),
    ],
    ['الاستجابة للعلاج', pick('relapse_response', record.treatment_response, 'غير مسجّلة')],
    ['عقابيل بعد 3 أشهر', pick('yes_no_unknown', record.sequelae_3m)],
    ['تاريخ بدء التحسن', date(record.improvement_date)],
    ['تاريخ التعافي', date(record.recovery_date)],
    ['EDSS قبل الانتكاسة', edss(record.edss_before)],
    ['EDSS أثناء الانتكاسة', record.assessment_mismatch ? 'التقييم المرتبط غير متسق، فلا يُعرض. راجع مسؤول النظام.' : edss(record.edss_during)],
    ['أُجري رنين مغناطيسي', flag(record.mri_done)],
    ['ملاحظات', record.notes ?? 'لا ملاحظات'],
  ]
  return (
    <dl id={id} className="mt-3 grid gap-x-6 gap-y-2 border-t border-navy-800/[0.08] pt-3 text-sm sm:grid-cols-2">
      {entries.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-xs text-navy-800/60">{term}</dt>
          <dd className="font-medium break-words whitespace-pre-line text-navy-800">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
