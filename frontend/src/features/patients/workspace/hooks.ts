import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router-dom'
import type { PatientRecord } from '../records/api'
import { fetchAssessments, fetchDiagnosticTests, fetchPatientAlerts, fetchPatientSummary, workspaceKeys } from './api'

/*
 * كل استعلام مفتاحه بمعرّف المريض ولا placeholderData: عند الانتقال إلى مريض آخر
 * تظهر حالة التحميل، ولا تظهر بيانات المريض السابق لحظة واحدة.
 */

/** المريض المفتوح، من تخطيط الملف إلى التبويبات */
export type WorkspaceContext = { patient: PatientRecord }

export function useWorkspacePatient() {
  return useOutletContext<WorkspaceContext>().patient
}

/** الرأس والنظرة العامة يتشاركان الطلب نفسه */
export function usePatientSummary(id: number) {
  return useQuery({ queryKey: workspaceKeys.summary(id), queryFn: () => fetchPatientSummary(id), staleTime: 30_000 })
}

export function usePatientAlerts(id: number) {
  return useQuery({ queryKey: workspaceKeys.alerts(id), queryFn: () => fetchPatientAlerts(id), staleTime: 60_000 })
}

export function useAssessments(id: number) {
  return useQuery({ queryKey: workspaceKeys.assessments(id), queryFn: () => fetchAssessments(id) })
}

export function useDiagnosticTests(id: number) {
  return useQuery({ queryKey: workspaceKeys.tests(id), queryFn: () => fetchDiagnosticTests(id) })
}
