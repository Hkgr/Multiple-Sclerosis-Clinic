import { lazy, Suspense } from 'react'
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, Route, RouterProvider } from 'react-router-dom'
import { Toaster } from 'sonner'
import { WORKSPACE_TABS } from './features/patients/workspace/tabs'
import { PLACEHOLDER_ITEMS } from './layouts/navigation'
import BrandPage from './pages/BrandPage'
import LaunchPage from './pages/LaunchPage'
import { SessionLoader } from './routes/SessionStatus'

// النظام (المصادقة والصفحات) يُحمَّل عند الحاجة، فلا تتأثر الصفحة الرئيسية بحجمه
const GuestRoute = lazy(() => import('./routes/GuestRoute'))
const ProtectedRoute = lazy(() => import('./routes/ProtectedRoute'))
const LoginPage = lazy(() => import('./features/auth/LoginPage'))
const AppShell = lazy(() => import('./layouts/AppShell'))
const DashboardHome = lazy(() => import('./features/dashboard/DashboardHome'))
const RequirePermission = lazy(() => import('./routes/RequirePermission'))
const PlaceholderPage = lazy(() => import('./pages/PlaceholderPage'))
const NewPatientPage = lazy(() => import('./features/patients/registration/NewPatientPage'))
const PatientsPage = lazy(() => import('./features/patients/records/PatientsPage'))
const PatientWorkspace = lazy(() => import('./features/patients/workspace/PatientWorkspace'))
const UnknownTab = lazy(() => import('./features/patients/workspace/UnknownTab'))
const PatientEditPage = lazy(() => import('./features/patients/records/PatientEditPage'))
const PatientCardPage = lazy(() => import('./features/patients/records/PatientCardPage'))
const AppointmentsPage = lazy(() => import('./features/appointments/AppointmentsPage'))
const ReceptionPage = lazy(() => import('./features/appointments/ReceptionPage'))
const NewVisitPage = lazy(() => import('./features/visits/NewVisitPage'))
const VisitSummaryPage = lazy(() => import('./features/visits/VisitSummaryPage'))
const VisitEditPage = lazy(() => import('./features/visits/VisitEditPage'))
const VisitComparePage = lazy(() => import('./features/visits/VisitComparePage'))
const TreatmentFormPage = lazy(() => import('./features/treatments/TreatmentFormPage'))
const TreatmentDetailsPage = lazy(() => import('./features/treatments/TreatmentDetailsPage'))
const SwitchTreatmentPage = lazy(() => import('./features/treatments/SwitchTreatmentPage'))
const InfusionFormPage = lazy(() => import('./features/infusions/InfusionFormPage'))
const InfusionDetailsPage = lazy(() => import('./features/infusions/InfusionDetailsPage'))
const LabFormPage = lazy(() => import('./features/labs/LabFormPage'))
const LabDetailsPage = lazy(() => import('./features/labs/LabDetailsPage'))
const LabComparePage = lazy(() => import('./features/labs/LabComparePage'))

function RootLayout() {
  return (
    <Suspense fallback={<SessionLoader />}>
      <Outlet />
    </Suspense>
  )
}

// Data router: يتيح useBlocker للتحذير قبل مغادرة نموذج لم يُحفظ
const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<RootLayout />}>
      <Route path="/" element={<LaunchPage />} />
      <Route path="/brand" element={<BrandPage />} />
      <Route element={<GuestRoute />}>
        <Route path="/login" element={<LoginPage />} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardHome />} />
          {/* مسار ثابت: يتقدّم على /patients/:patientId ولا يُفسَّر كمعرّف مريض */}
          <Route element={<RequirePermission permission={['patients.manage', 'clinical.manage']} />}>
            <Route path="/patients/new" element={<NewPatientPage />} />
          </Route>
          <Route element={<RequirePermission permission="patients.view" />}>
            <Route path="/patients" element={<PatientsPage />} />
            {/* المعرّف الداخلي فقط، لا الرقم الوطني. كل تبويب مسار مستقل، والتبويب يُحمَّل عند فتحه */}
            <Route path="/patients/:patientId" element={<PatientWorkspace />}>
              {WORKSPACE_TABS.map(({ path, Component }) =>
                path ? <Route key={path} path={path} element={<Component />} /> : <Route key="overview" index element={<Component />} />,
              )}
              <Route path="*" element={<UnknownTab />} />
            </Route>
          </Route>
          <Route element={<RequirePermission permission={['patients.view', 'patients.manage']} />}>
            <Route path="/patients/:patientId/edit" element={<PatientEditPage />} />
          </Route>
          {/* الزيارة الطبية: الإدخال لمن يرى المرضى ويملك clinical.manage معاً، والملخص لمن يرى المرضى. المسار بالمعرّفات الداخلية فقط */}
          <Route element={<RequirePermission permission={['patients.view', 'clinical.manage']} />}>
            <Route path="/patients/:patientId/visits/new" element={<NewVisitPage />} />
            <Route path="/patients/:patientId/visits/:visitId/edit" element={<VisitEditPage />} />
            <Route path="/patients/:patientId/treatments/new" element={<TreatmentFormPage />} />
            <Route path="/patients/:patientId/treatments/:treatmentId/edit" element={<TreatmentFormPage />} />
            <Route path="/patients/:patientId/treatments/:treatmentId/switch" element={<SwitchTreatmentPage />} />
          </Route>
          {/* جلسات التسريب: التسجيل والتعديل لمن يرى المرضى ويملك care.manage (التمريض)، والتفاصيل لمن يرى المرضى */}
          <Route element={<RequirePermission permission={['patients.view', 'care.manage']} />}>
            <Route path="/patients/:patientId/infusions/new" element={<InfusionFormPage />} />
            <Route path="/patients/:patientId/infusions/:infusionId/edit" element={<InfusionFormPage />} />
            {/* التحاليل: الإضافة والتعديل لمن يرى المرضى ويملك care.manage. «new» مسار ثابت يتقدّم على :labId */}
            <Route path="/patients/:patientId/labs/new" element={<LabFormPage />} />
            <Route path="/patients/:patientId/labs/:labId/edit" element={<LabFormPage />} />
          </Route>
          {/* «compare» مسار ثابت يتقدّم على :visitId. الزيارتان معرّفان في العنوان (?a=&b=)، بلا بيانات مريض */}
          <Route element={<RequirePermission permission="patients.view" />}>
            <Route path="/patients/:patientId/visits/compare" element={<VisitComparePage />} />
            <Route path="/patients/:patientId/visits/:visitId" element={<VisitSummaryPage />} />
            <Route path="/patients/:patientId/treatments/:treatmentId" element={<TreatmentDetailsPage />} />
            <Route path="/patients/:patientId/infusions/:infusionId" element={<InfusionDetailsPage />} />
            <Route path="/patients/:patientId/labs/compare" element={<LabComparePage />} />
            <Route path="/patients/:patientId/labs/:labId" element={<LabDetailsPage />} />
          </Route>
          {/* العرض لمن يرى المرضى، والحجز وتغيير الحالة لمن يملك care.manage (والخادم يتحقق دائماً) */}
          <Route element={<RequirePermission permission="patients.view" />}>
            <Route path="/appointments" element={<AppointmentsPage />} />
            <Route path="/reception" element={<ReceptionPage />} />
          </Route>
          {PLACEHOLDER_ITEMS.map((item) => (
            <Route key={item.to} element={<RequirePermission permission={item.permission} />}>
              <Route path={`${item.to}/*`} element={<PlaceholderPage item={item} />} />
            </Route>
          ))}
        </Route>
        {/* بطاقة الطباعة: صفحة مستقلة دون القائمة الجانبية، تُطبع أو تُحفظ PDF من المتصفح */}
        <Route element={<RequirePermission permission={['patients.view', 'data.export']} />}>
          <Route path="/patients/:patientId/print" element={<PatientCardPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>,
  ),
)

export default function App() {
  return (
    <>
      <RouterProvider router={router} />
      <Toaster dir="rtl" position="top-center" richColors />
    </>
  )
}
