import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { Activity, Baby, CalendarClock, ClipboardList, Droplets, FlaskConical, IdCard, LayoutDashboard, Paperclip, Pill, Stethoscope, Syringe, TestTubes, Zap, type LucideIcon } from 'lucide-react'
import type { PatientRecord } from '../records/api'

/**
 * تبويبات ملف المريض: مصدر واحد للمسارات (App.tsx) ولشريط التنقل.
 * كل تبويب يُحمَّل عند فتحه فقط، فلا تُطلب بيانات الوحدات الأخرى عند فتح النظرة العامة.
 *
 * وحدة جديدة (الزيارات، التحاليل، اللقاحات، الحمل، العلاجات، التسريبات، الانتكاسات، الرنين، المواعيد)
 * تُضاف هنا سطراً واحداً حين تكتمل، بمسارها ومكوّنها. لا تُضاف تبويبات فارغة قبل ذلك.
 */
export type WorkspaceTab = {
  /** المقطع بعد /patients/:id، والفارغ = التبويب الافتراضي */
  path: string
  label: string
  icon: LucideIcon
  Component: LazyExoticComponent<ComponentType>
  /** يظهر في الشريط لهذا المريض فقط إن وُجد. المكوّن يرفض الوصول المباشر بنفسه أيضاً */
  visibleFor?: (patient: Pick<PatientRecord, 'sex'>) => boolean
}

export const WORKSPACE_TABS: WorkspaceTab[] = [
  { path: '', label: 'نظرة عامة', icon: LayoutDashboard, Component: lazy(() => import('./tabs/OverviewTab')) },
  { path: 'personal', label: 'البيانات الشخصية', icon: IdCard, Component: lazy(() => import('./tabs/PersonalTab')) },
  { path: 'clinical-history', label: 'التاريخ المرضي والتشخيص', icon: Stethoscope, Component: lazy(() => import('./tabs/ClinicalHistoryTab')) },
  { path: 'visits', label: 'الزيارات الطبية', icon: ClipboardList, Component: lazy(() => import('./tabs/VisitsTab')) },
  { path: 'treatments', label: 'العلاجات الدوائية', icon: Pill, Component: lazy(() => import('../../treatments/TreatmentsTab')) },
  { path: 'infusions', label: 'جلسات التسريب', icon: Droplets, Component: lazy(() => import('../../infusions/InfusionsTab')) },
  { path: 'labs', label: 'التحاليل المخبرية', icon: TestTubes, Component: lazy(() => import('../../labs/LabsTab')) },
  { path: 'vaccinations', label: 'اللقاحات', icon: Syringe, Component: lazy(() => import('../../vaccinations/VaccinationsTab')) },
  {
    path: 'pregnancy',
    label: 'الحمل والصحة الإنجابية',
    icon: Baby,
    Component: lazy(() => import('../../pregnancy/PregnancyTab')),
    visibleFor: (patient) => patient.sex === 'female',
  },
  { path: 'relapses', label: 'الانتكاسات', icon: Zap, Component: lazy(() => import('../../relapses/RelapsesTab')) },
  { path: 'diagnostic-tests', label: 'الفحوص التشخيصية', icon: FlaskConical, Component: lazy(() => import('./tabs/DiagnosticTestsTab')) },
  { path: 'assessments', label: 'التقييم العصبي وEDSS', icon: Activity, Component: lazy(() => import('./tabs/AssessmentsTab')) },
  { path: 'attachments', label: 'المرفقات', icon: Paperclip, Component: lazy(() => import('./tabs/AttachmentsTab')) },
  { path: 'appointments', label: 'المواعيد', icon: CalendarClock, Component: lazy(() => import('./tabs/AppointmentsTab')) },
]

export const tabHref = (patientId: number, tab: Pick<WorkspaceTab, 'path'>) => (tab.path ? `/patients/${patientId}/${tab.path}` : `/patients/${patientId}`)
