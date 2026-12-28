import { CircleHelp, Pencil, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { usePermissions } from '../../../auth/hooks'
import type { PatientRecord } from '../../records/api'
import { NationalId } from '../../records/PatientIdentity'
import { BasicPanel, FollowUpPanel, ListsPanel, MeasuresPanel, SocialPanel } from '../../records/PatientSheet'
import { useWorkspacePatient } from '../hooks'
import { smallAction } from '../styles'

/**
 * البيانات الشخصية كما سُجّلت عند التسجيل أو عُدّلت بعده، بلوحات الملف نفسها.
 * التعديل في صفحة التعديل الموجودة، لا نموذج ثانٍ هنا.
 */
export default function PersonalTab() {
  const patient = useWorkspacePatient()
  const { can } = usePermissions()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <AllergyBanner patient={patient} />
        {can('patients.manage') && (
          <Link to={`/patients/${patient.id}/edit`} className={`${smallAction} min-h-11`}>
            <Pencil className="size-4" aria-hidden="true" />
            تعديل البيانات
          </Link>
        )}
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="space-y-4">
          <BasicPanel patient={patient} nationalId={<NationalId value={patient.national_id} />} />
          <SocialPanel patient={patient} />
          <MeasuresPanel patient={patient} />
        </div>
        <div className="space-y-4">
          <ListsPanel patient={patient} />
          <FollowUpPanel patient={patient} />
        </div>
      </div>
    </div>
  )
}

/** الحساسية الدوائية بارزة: معروفة، أو «لا توجد» بعد السؤال، أو لم تُسجَّل أصلاً. ثلاث حالات مختلفة */
function AllergyBanner({ patient }: { patient: PatientRecord }) {
  if (patient.allergies.length > 0) {
    return (
      <section aria-label="الحساسية الدوائية" className="flex min-w-0 flex-1 basis-72 items-start gap-3 rounded-2xl bg-crimson-500/[0.07] p-4 text-crimson-600 ring-1 ring-crimson-500/25">
        <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-semibold">حساسية دوائية مسجّلة</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-navy-800">
            {patient.allergies.map((allergy) => (
              <li key={allergy.id}>
                <bdi className="font-semibold">{allergy.allergen}</bdi>
                {allergy.reaction && (
                  <span className="text-navy-800/70">
                    {' · '}
                    <bdi>{allergy.reaction}</bdi>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </section>
    )
  }
  if (patient.no_known_allergies) {
    return (
      <section aria-label="الحساسية الدوائية" className="flex min-w-0 flex-1 basis-72 items-center gap-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-navy-800/[0.08]">
        <ShieldCheck className="size-5 shrink-0 text-myelin-600" aria-hidden="true" />
        لا توجد حساسية دوائية معروفة (سُئل المريض).
      </section>
    )
  }
  return (
    <section aria-label="الحساسية الدوائية" className="flex min-w-0 flex-1 basis-72 items-center gap-3 rounded-2xl bg-gold-400/15 p-4 text-sm text-[#6b480c] ring-1 ring-gold-500/40">
      <CircleHelp className="size-5 shrink-0" aria-hidden="true" />
      الحساسية الدوائية لم تُسجَّل بعد: لا يُفترض أنه بلا حساسية.
    </section>
  )
}
