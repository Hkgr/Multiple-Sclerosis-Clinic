import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { api } from '../../../lib/api'
import { ApiError, toApiError } from '../../../lib/apiError'
import { getParsed } from '../../../lib/request'
import { assessmentKeys, attachmentKeys, createParsed, patientKeys, type Created, type JsonBody } from '../api'
import { patientSchema, type PatientRecord } from '../records/api'
import type { UpdateBody } from '../registration/patientValues'

/*
 * ملف المريض السريري: كل مفتاح كاش يبدأ بـ ['patients', id]، فلا تختلط بيانات مريضين،
 * وإبطال ['patients', id] يحدّث كل ما يخص المريض معاً بعد أي تعديل.
 */

const text = z.string().nullish()
const number = z.number().nullish()

export const workspaceKeys = {
  summary: (id: number) => [...patientKeys.all, id, 'summary'] as const,
  tests: (id: number) => [...patientKeys.all, id, 'diagnostic-tests'] as const,
  assessments: assessmentKeys.patient,
  attachments: attachmentKeys.patient,
  /** التنبيهات المفتوحة للمريض: من /alerts المشترك، لا من ملف المريض */
  alerts: (id: number) => ['alerts', 'patient', id] as const,
}

/** بعد أي تعديل: الرأس والنظرة العامة والتبويب الحالي، وسجل المرضى، والتنبيهات والمواعيد */
export async function refreshPatient(queryClient: QueryClient, id: number) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [...patientKeys.all, id] }),
    queryClient.invalidateQueries({ queryKey: [...patientKeys.all, 'list'] }),
    queryClient.invalidateQueries({ queryKey: ['alerts'] }),
    queryClient.invalidateQueries({ queryKey: ['appointments'] }),
  ])
}

/* ───────────── الملخص السريري (القسم 0) ───────────── */

const edssPointSchema = z.object({ assessment_id: z.number(), date: z.string(), context: z.string(), edss: z.number() })
const codedSchema = z.object({ code: z.string(), details: text })

const summarySchema = z.object({
  today: z.string(),
  follow_up_status: text,
  follow_up_status_date: text,
  diagnosis: z
    .object({
      id: z.number(),
      diagnosis: z.string(),
      diagnosis_other: text,
      phenotype: text,
      disease_activity: text,
      diagnosis_date: text,
      diagnosis_date_precision: z.string().default('day'),
    })
    .nullable(),
  edss: z.object({
    current: edssPointSchema.nullable(),
    previous: edssPointSchema.nullable(),
    change: number,
    history: z.array(edssPointSchema),
  }),
  relapses: z.object({
    recorded_total: z.number(),
    recorded_last_12m: z.number(),
    last_onset_date: text,
    before_registration: number,
    in_12m_before_registration: number,
  }),
  treatment: z.object({
    current: z.array(z.object({ id: z.number(), medication: z.string(), dose_regimen: text, start_date: text })),
    last_infusion_date: text,
  }),
  mri: z.object({ last_scan_date: text, radiological_activity: text }),
  labs: z.array(z.object({ code: z.string(), unit: text, date: text, value: number, qualitative_result: text })),
  last_visit: z
    .object({
      id: z.number(),
      date: z.string(),
      disease_status: text,
      treatment_decision: text,
      treatment_decision_other: text,
      clinical_notes: text,
      requested_tests: z.array(codedSchema),
      requested_referrals: z.array(codedSchema),
    })
    .nullable(),
  next_follow_up: z.object({ date: z.string(), time: text }).nullable(),
  last_education_date: text,
})

export type PatientSummary = z.infer<typeof summarySchema>
export type EdssPoint = z.infer<typeof edssPointSchema>

export async function fetchPatientSummary(id: number): Promise<PatientSummary> {
  return (await getParsed(`/patients/${id}/summary`, z.object({ data: summarySchema }))).data
}

/* ───────────── تنبيهات المريض المفتوحة ───────────── */

const alertSchema = z.object({
  id: z.number(),
  level: z.enum(['critical', 'warning', 'info']),
  rule: z.string(),
  message: z.string(),
  raised_at: text,
  /** لتنبيه حدود التحاليل: التحليل الذي أطلقه (AlertResource) */
  lab_panel_id: z.number().nullish(),
})
export type PatientAlert = z.infer<typeof alertSchema>

export async function fetchPatientAlerts(id: number): Promise<PatientAlert[]> {
  const body = await getParsed('/alerts', z.object({ data: z.array(alertSchema) }), { params: { patient_id: id, status: 'open', per_page: 100 } })
  return body.data
}

/* ───────────── التقييمات العصبية ───────────── */

export const assessmentSchema = z.object({
  id: z.number(),
  assessment_date: z.string(),
  context: z.string(),
  visit_id: number,
  infusion_id: number,
  relapse_id: number,
  assessed_by: number,
  assessor: z.object({ id: z.number(), name: z.string() }).nullish(),
  source_locked: z.boolean().default(false),
  fs_pyramidal: number,
  fs_cerebellar: number,
  fs_brainstem: number,
  fs_sensory: number,
  fs_bowel_bladder: number,
  fs_visual: number,
  fs_cerebral: number,
  edss: number,
  walking_distance_m: number,
  walking_aid: text,
  power_upper_right: number,
  power_upper_left: number,
  power_lower_right: number,
  power_lower_left: number,
  visual_acuity_right: number,
  visual_acuity_left: number,
  rapd: z.boolean().nullish(),
  color_vision_right: text,
  color_vision_left: text,
  t25fw_steps: number,
  t25fw_trial1_sec: number,
  t25fw_trial2_sec: number,
  t25fw_unable: z.boolean().default(false),
  sdmt_correct: number,
  phq9_severity: text,
  notes: text,
})
export type AssessmentRecord = z.infer<typeof assessmentSchema>

/** الأحدث أولاً، من كل المصادر (أساسي، مستقل، زيارة، تسريبة، انتكاسة) */
export async function fetchAssessments(id: number): Promise<AssessmentRecord[]> {
  return (await getParsed(`/patients/${id}/assessments`, z.object({ data: z.array(assessmentSchema) }))).data
}

async function sendParsed<S extends z.ZodType>(method: 'put', url: string, body: UpdateBody, schema: S): Promise<z.output<S>> {
  try {
    const response = await api[method]<unknown>(url, body)
    const parsed = z.object({ data: schema }).safeParse(response.data)
    if (!parsed.success) throw new ApiError('invalid-response', response.status)
    return (parsed.data as { data: z.output<S> }).data
  } catch (error) {
    throw toApiError(error)
  }
}

/**
 * تشخيص جديد (تطوّر المرض): يبقى السابق في السجل غير حالي. مفتاح المحاولة ثابت لإعادتها بعد انقطاع،
 * فلا يُسجَّل التشخيص مرتين. الجواب ملف المريض كاملاً.
 */
export async function createDiagnosis(patientId: number, body: UpdateBody, key: string): Promise<{ record: PatientRecord; replayed: boolean }> {
  try {
    const response = await api.post<unknown>(`/patients/${patientId}/diagnoses`, body, { headers: { 'Idempotency-Key': key } })
    const parsed = z.object({ data: patientSchema }).safeParse(response.data)
    if (response.status !== 201 || !parsed.success) throw new ApiError('invalid-response', response.status)
    return { record: parsed.data.data, replayed: response.headers['idempotent-replayed'] === 'true' }
  } catch (error) {
    throw toApiError(error)
  }
}

async function remove(url: string): Promise<void> {
  try {
    await api.delete(url)
  } catch (error) {
    throw toApiError(error)
  }
}

/** تعديل تقييم مستقل: الطلب يحمل كل الحقول (null للفارغ)، فإعادته بعد انقطاع لا تغيّر شيئاً */
export const updateAssessment = (patientId: number, id: number, body: UpdateBody) =>
  sendParsed('put', `/patients/${patientId}/assessments/${id}`, body, assessmentSchema)
export const deleteAssessment = (patientId: number, id: number) => remove(`/patients/${patientId}/assessments/${id}`)

/* ───────────── الفحوص التشخيصية (1.4) ───────────── */

const diagnosticTestSchema = z.object({
  id: z.number(),
  test_type: z.string(),
  test_date: text,
  result: text,
  method: text,
  kflc_index: number,
  rnfl_right_um: number,
  rnfl_left_um: number,
  notes: text,
})
export type DiagnosticTestRecord = z.infer<typeof diagnosticTestSchema>

/** الأحدث أولاً (تاريخ الفحص ثم ترتيب الإدخال) كما يرتبها الخادم */
export async function fetchDiagnosticTests(id: number): Promise<DiagnosticTestRecord[]> {
  return (await getParsed(`/patients/${id}/diagnostic-tests`, z.object({ data: z.array(diagnosticTestSchema) }))).data
}

/** نتيجة فحص جديدة بمفتاح محاولة ثابت: إعادتها بعد انقطاع لا تكرر الفحص */
export async function createDiagnosticTest(patientId: number, body: JsonBody, key: string): Promise<Created<DiagnosticTestRecord>> {
  const { record, replayed } = await createParsed(`/patients/${patientId}/diagnostic-tests`, body, z.object({ data: diagnosticTestSchema }), key)
  return { record: record.data, replayed }
}
export const updateDiagnosticTest = (patientId: number, id: number, body: UpdateBody) =>
  sendParsed('put', `/patients/${patientId}/diagnostic-tests/${id}`, body, diagnosticTestSchema)
export const deleteDiagnosticTest = (patientId: number, id: number) => remove(`/patients/${patientId}/diagnostic-tests/${id}`)
