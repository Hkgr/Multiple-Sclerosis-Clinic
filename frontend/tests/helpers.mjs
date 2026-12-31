// أدوات مشتركة لاختبارات الواجهة (Playwright + node:test).
// كل طلبات /api مُحاكاة داخل المتصفح، وأي اتصال خارج الخادم المحلي يُمنع.
import { before, after } from 'node:test'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

export const base = process.env.TEST_BASE_URL || 'http://localhost:5173'
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) {
  throw new Error('UI tests must target a local server; remote/production targets are forbidden.')
}

// بيانات وهمية للاختبار فقط (لا بيانات مرضى حقيقية)
export const user = {
  id: 7,
  name: 'مستخدم الاختبار',
  email: 'tester@example.test',
  phone: null,
  is_active: true,
  role: { code: 'doctor', name_ar: 'طبيب', name_en: 'Doctor' },
  permissions: ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export'],
}

// القوائم المرجعية الفعلية (مولّدة من backend/database/seeders/data)، مع طبيب تجريبي
const lookups = JSON.parse(await readFile(new URL('./fixtures/lookups.json', import.meta.url), 'utf8'))

export const fixtures = {
  lookups,
  appointments: {
    data: [
      appointment(1, '09:00', 'follow_up', 'follow_up', 'completed', 'MS-0001', 'مريض تجريبي أول', { diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms' }, 2, 0, 'Fingolimod'),
      appointment(2, '09:30', 'follow_up', 'urgent', 'waiting', 'MS-0002', 'مريض تجريبي ثانٍ', { diagnosis: 'ms', diagnosis_other: null, phenotype: 'spms' }, 3.5, 0.5, null),
      appointment(3, '10:00', 'infusion', null, 'with_doctor', 'MS-0003', 'مريض تجريبي ثالث', { diagnosis: 'nmosd', diagnosis_other: null, phenotype: null }, 4, -1, 'Rituximab'),
      appointment(4, null, 'follow_up', 'first', 'scheduled', 'MS-0004', 'مريض تجريبي رابع', null, null, null, null),
    ],
  },
  alertsSummary: {
    data: {
      open: 14,
      unread: 3,
      levels: { critical: 1, warning: 13, info: 0 },
      rules: [
        { rule: 'mri_overdue', level: 'warning', count: 11 },
        { rule: 'relapse_unassessed', level: 'warning', count: 2 },
        { rule: 'infusion_stopped', level: 'critical', count: 1 },
      ],
    },
  },
  patients: { data: [], links: {}, meta: { total: 142, current_page: 1, last_page: 142, per_page: 1 } },
  patient: patientRecord(),
}

/** ملف مريض اصطناعي كما يرجعه PatientResource */
export function patientRecord(overrides = {}) {
  return {
    code: 'MS-0142',
    id: 142,
    national_id: '00012345678',
    hospital_id: 2,
    registration_date: '2024-03-01',
    registration_date_precision: 'month',
    full_name: 'مريضة اختبار اصطناعية',
    phone: '0933111222',
    relative_phone: null,
    governorate: 'idlib',
    area_type: 'city',
    birth_year: 1990,
    birth_month: 5,
    sex: 'female',
    marital_status: 'married',
    education_level: null,
    occupation: 'معلّمة',
    employment_status: null,
    smoking_status: 'former',
    pack_years: 0,
    height_cm: 165.5,
    weight_kg: 60,
    ebv_history: 'unknown',
    family_history_ms: 'no',
    research_consent: true,
    consent_date: '2026-12-01',
    no_comorbidities: true,
    no_known_allergies: null,
    reproductive_status: null,
    reproductive_revision: 's'.repeat(64),
    follow_up_status: 'active',
    follow_up_status_date: null,
    notes: null,
    created_at: '2026-12-28T10:00:00.000000Z',
    updated_at: '2026-12-28T10:00:00.000000Z',
    comorbidities: [],
    allergies: [{ id: 5, allergen: 'Penicillin', reaction: 'طفح' }],
    medications: [{ id: 7, drug_name: 'Vitamin D', dose: '50000 IU', is_current: true }],
    history: null,
    diagnoses: [
      {
        id: 31,
        diagnosis: 'ms',
        diagnosis_other: null,
        diagnosis_date: '2021-05-01',
        diagnosis_date_precision: 'month',
        phenotype: 'rrms',
        disease_activity: 'active',
        mcdonald_2024_met: 'yes',
        diagnostic_pathway: null,
        dis_met: true,
        dit_met: 'yes',
        alternatives_excluded: 'yes',
        notes: null,
        is_current: true,
        revision: 'rev-31-a',
        findings: [
          { category: 'dis_region', code: 'periventricular', details: null },
          { category: 'dis_region', code: 'cortical_juxtacortical', details: null },
          { category: 'exclusion_test', code: 'other', details: 'NMO panel' },
        ],
      },
      {
        id: 30,
        diagnosis: 'cis',
        diagnosis_other: null,
        diagnosis_date: '2019-01-01',
        diagnosis_date_precision: 'year',
        phenotype: null,
        disease_activity: null,
        mcdonald_2024_met: null,
        diagnostic_pathway: null,
        dis_met: null,
        dit_met: null,
        alternatives_excluded: null,
        notes: null,
        is_current: false,
        revision: 'rev-30-a',
        findings: [],
      },
    ],
    diagnostic_tests: [],
    ...overrides,
  }
}

function appointment(id, time, type, visitType, status, code, name, diagnosis, edss, change, treatment) {
  return {
    id,
    appointment_date: '2026-12-24',
    appointment_time: time,
    appointment_type: type,
    visit_type: visitType,
    status,
    visit_id: status === 'completed' ? 100 + id : null,
    notes: null,
    revision: `fixture-revision-${id}`,
    patient: { id, code, full_name: name, sex: 'female', birth_year: 1990, phone: null, diagnosis, edss, edss_change: change, treatment },
  }
}

const ROUTES = {
  'GET /api/sanctum/csrf-cookie': 'csrf',
  'POST /api/login': 'login',
  'GET /api/user': 'user',
  'POST /api/logout': 'logout',
  'GET /api/lookups': 'lookups',
  'GET /api/appointments': 'appointments',
  'POST /api/appointments': 'createAppointment',
  'PUT /api/appointments/:appointment': 'updateAppointment',
  'PUT /api/appointments/:appointment/status': 'appointmentStatus',
  'GET /api/alerts/summary': 'alertsSummary',
  'GET /api/alerts': 'alerts',
  'GET /api/patients': 'patients',
  'POST /api/patients': 'createPatient',
  // مسار ثابت: لا يُقرأ كمعرّف مريض
  'GET /api/patients/export': 'exportPatients',
  'GET /api/patients/:id': 'patient',
  'PUT /api/patients/:id': 'updatePatient',
  'GET /api/patients/:id/export': 'patientCard',
  'GET /api/patients/:id/summary': 'summary',
  'PUT /api/patients/:id/history': 'updateHistory',
  'POST /api/patients/:id/diagnoses': 'createDiagnosis',
  'PUT /api/patients/:id/diagnoses/:diagnosis': 'updateDiagnosis',
  'GET /api/patients/:id/assessments': 'assessments',
  'POST /api/patients/:id/assessments': 'createAssessment',
  'PUT /api/patients/:id/assessments/:assessment': 'updateAssessment',
  'DELETE /api/patients/:id/assessments/:assessment': 'deleteAssessment',
  'GET /api/patients/:id/diagnostic-tests': 'diagnosticTests',
  'POST /api/patients/:id/diagnostic-tests': 'createDiagnosticTest',
  'PUT /api/patients/:id/diagnostic-tests/:test': 'updateDiagnosticTest',
  'DELETE /api/patients/:id/diagnostic-tests/:test': 'deleteDiagnosticTest',
  'GET /api/patients/:id/attachments': 'attachments',
  'POST /api/patients/:id/attachments': 'uploadAttachment',
  'GET /api/patients/:id/attachments/:file/file': 'downloadAttachment',
  'DELETE /api/patients/:id/attachments/:file': 'deleteAttachment',
  'GET /api/patients/:id/treatments': 'treatments',
  'POST /api/patients/:id/treatments': 'createTreatment',
  'GET /api/patients/:id/treatments/:treatment': 'treatment',
  'PUT /api/patients/:id/treatments/:treatment': 'updateTreatment',
  'DELETE /api/patients/:id/treatments/:treatment': 'deleteTreatment',
  'GET /api/patients/:id/visits': 'visits',
  'POST /api/patients/:id/visits': 'createVisit',
  'GET /api/patients/:id/visits/:visit': 'visit',
  'PUT /api/patients/:id/visits/:visit': 'updateVisit',
  'DELETE /api/patients/:id/visits/:visit': 'deleteVisit',
  'GET /api/patients/:id/infusions': 'infusions',
  'POST /api/patients/:id/infusions': 'createInfusion',
  'GET /api/patients/:id/infusions/:infusion': 'infusion',
  'PUT /api/patients/:id/infusions/:infusion': 'updateInfusion',
  'DELETE /api/patients/:id/infusions/:infusion': 'deleteInfusion',
  'GET /api/patients/:id/labs': 'labs',
  'POST /api/patients/:id/labs': 'createLab',
  'GET /api/patients/:id/labs/:lab': 'lab',
  'PUT /api/patients/:id/labs/:lab': 'updateLab',
  'DELETE /api/patients/:id/labs/:lab': 'deleteLab',
  'GET /api/patients/:id/vaccines': 'vaccines',
  'PUT /api/patients/:id/vaccines': 'saveVaccines',
  'GET /api/patients/:id/pregnancies': 'pregnancies',
  'POST /api/patients/:id/pregnancies': 'createPregnancy',
  'GET /api/patients/:id/pregnancies/:pregnancy': 'pregnancy',
  'PUT /api/patients/:id/pregnancies/:pregnancy': 'updatePregnancy',
  'DELETE /api/patients/:id/pregnancies/:pregnancy': 'deletePregnancy',
  'PUT /api/patients/:id/reproductive-status': 'saveStatus',
  'GET /api/patients/:id/relapses': 'relapses',
  'POST /api/patients/:id/relapses': 'createRelapse',
  'GET /api/patients/:id/relapses/:relapse': 'relapse',
  'PUT /api/patients/:id/relapses/:relapse': 'updateRelapse',
  'DELETE /api/patients/:id/relapses/:relapse': 'deleteRelapse',
}

function routeName(method, pathname) {
  const path = pathname
    .replace(/^\/api\/appointments\/\d+/, '/api/appointments/:appointment')
    .replace(/^\/api\/patients\/\d+$/, '/api/patients/:id')
    .replace(/^\/api\/patients\/\d+\//, '/api/patients/:id/')
    .replace(/^(\/api\/patients\/:id\/attachments\/)\d+/, '$1:file')
    .replace(/^(\/api\/patients\/:id\/diagnoses\/)\d+$/, '$1:diagnosis')
    .replace(/^(\/api\/patients\/:id\/assessments\/)\d+$/, '$1:assessment')
    .replace(/^(\/api\/patients\/:id\/diagnostic-tests\/)\d+$/, '$1:test')
    .replace(/^(\/api\/patients\/:id\/visits\/)\d+$/, '$1:visit')
    .replace(/^(\/api\/patients\/:id\/treatments\/)\d+$/, '$1:treatment')
    .replace(/^(\/api\/patients\/:id\/infusions\/)\d+$/, '$1:infusion')
    .replace(/^(\/api\/patients\/:id\/labs\/)\d+$/, '$1:lab')
    .replace(/^(\/api\/patients\/:id\/pregnancies\/)\d+$/, '$1:pregnancy')
    .replace(/^(\/api\/patients\/:id\/relapses\/)\d+$/, '$1:relapse')
  return ROUTES[`${method} ${path}`]
}

let browser
before(async () => {
  await mkdir('test-results', { recursive: true })
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
})
after(async () => {
  await browser?.close()
})

export const getBrowser = () => browser

/**
 * صفحة معزولة: تمنع أي اتصال خارجي، وتحاكي /api حسب handlers.
 * كل handler يستقبل (route, رقم الطلب) ويعيد { status, json, headers } أو 'abort'.
 */
export async function pageFor({ api = {}, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })
  const page = await context.newPage()
  const calls = Object.fromEntries(Object.values(ROUTES).map((name) => [name, 0]))
  calls.requests = []
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text())
  })

  const handlers = {
    csrf: () => ({ status: 204, headers: { 'set-cookie': 'XSRF-TOKEN=test-xsrf; Path=/' } }),
    user: () => ({ status: 401, json: { message: 'Unauthenticated.' } }),
    login: () => ({ status: 200, json: { data: user } }),
    logout: () => ({ status: 204 }),
    lookups: () => ({ status: 200, json: fixtures.lookups }),
    appointments: () => ({ status: 200, json: fixtures.appointments }),
    createAppointment: () => ({ status: 404, json: {} }),
    updateAppointment: () => ({ status: 404, json: {} }),
    appointmentStatus: () => ({ status: 404, json: {} }),
    alertsSummary: () => ({ status: 200, json: fixtures.alertsSummary }),
    alerts: () => ({ status: 200, json: { data: [], meta: { total: 0 } } }),
    summary: () => ({ status: 200, json: { data: summaryOf() } }),
    patients: () => ({ status: 200, json: fixtures.patients }),
    patient: () => ({ status: 200, json: { data: fixtures.patient } }),
    updatePatient: (route) => ({ status: 200, json: { data: updatedRecord(fixtures.patient, route.request().postDataJSON()) } }),
    patientCard: () => ({ status: 200, json: { data: cardOf(fixtures.patient) } }),
    updateHistory: (route) => ({ status: 200, json: { data: { ...fixtures.patient, history: route.request().postDataJSON() } } }),
    updateDiagnosis: (route) => ({ status: 200, json: { data: withDiagnosis(fixtures.patient, route.request().postDataJSON()) } }),
    createDiagnosis: (route) => ({ status: 201, json: { data: withDiagnosis(fixtures.patient, route.request().postDataJSON()) } }),
    exportPatients: () => ({
      status: 200,
      body: '\uFEFFرمز المريض,الاسم الكامل\nMS-0142,مريضة اختبار اصطناعية\n',
      headers: { 'content-type': 'text/csv; charset=UTF-8', 'content-disposition': 'attachment; filename=patients-2026-12-28.csv' },
    }),
    createPatient: (route) => {
      const body = route.request().postDataJSON()
      return {
        status: 201,
        json: { data: { id: 501, code: 'MS-0501', full_name: body.full_name, national_id: body.national_id, research_consent: body.research_consent ?? null, diagnoses: [] } },
      }
    },
    assessments: () => ({ status: 200, json: { data: [] } }),
    createAssessment: (route) => {
      const body = route.request().postDataJSON()
      return { status: 201, json: { data: { id: 9, context: body.context, assessment_date: body.assessment_date } } }
    },
    updateAssessment: (route) => ({ status: 200, json: { data: assessmentRecord({ id: Number(route.request().url().split('/').pop()), ...route.request().postDataJSON() }) } }),
    deleteAssessment: () => ({ status: 204 }),
    diagnosticTests: () => ({ status: 200, json: { data: [] } }),
    createDiagnosticTest: (route) => ({ status: 201, json: { data: diagnosticTest({ id: 61, ...route.request().postDataJSON() }) } }),
    updateDiagnosticTest: (route) => ({ status: 200, json: { data: diagnosticTest({ id: Number(route.request().url().split('/').pop()), ...route.request().postDataJSON() }) } }),
    deleteDiagnosticTest: () => ({ status: 204 }),
    attachments: () => ({ status: 200, json: { data: [] } }),
    uploadAttachment: (route) => ({ status: 201, json: { data: attachment(31, route.request().postDataBuffer()) } }),
    downloadAttachment: () => ({ status: 200, body: '%PDF-1.4 synthetic', headers: { 'content-type': 'application/pdf' } }),
    deleteAttachment: () => ({ status: 204 }),
    treatments: () => ({ status: 200, json: { data: [] } }),
    createTreatment: () => ({ status: 404, json: {} }),
    treatment: () => ({ status: 404, json: {} }),
    updateTreatment: () => ({ status: 404, json: {} }),
    deleteTreatment: () => ({ status: 404, json: {} }),
    visits: () => ({ status: 200, json: { data: [] } }),
    createVisit: () => ({ status: 404, json: {} }),
    visit: () => ({ status: 404, json: {} }),
    updateVisit: () => ({ status: 404, json: {} }),
    deleteVisit: () => ({ status: 404, json: {} }),
    infusions: () => ({ status: 200, json: { data: [] } }),
    createInfusion: () => ({ status: 404, json: {} }),
    infusion: () => ({ status: 404, json: {} }),
    updateInfusion: () => ({ status: 404, json: {} }),
    deleteInfusion: () => ({ status: 404, json: {} }),
    labs: () => ({ status: 200, json: { data: [] } }),
    createLab: () => ({ status: 404, json: {} }),
    lab: () => ({ status: 404, json: {} }),
    updateLab: () => ({ status: 404, json: {} }),
    deleteLab: () => ({ status: 404, json: {} }),
    vaccines: () => ({ status: 200, json: { data: [], revision: '0'.repeat(64) } }),
    saveVaccines: () => ({ status: 404, json: {} }),
    pregnancies: () => ({ status: 200, json: { data: [] } }),
    createPregnancy: () => ({ status: 404, json: {} }),
    pregnancy: () => ({ status: 404, json: {} }),
    updatePregnancy: () => ({ status: 404, json: {} }),
    deletePregnancy: () => ({ status: 404, json: {} }),
    saveStatus: () => ({ status: 404, json: {} }),
    relapses: () => ({ status: 200, json: { data: [] } }),
    createRelapse: () => ({ status: 404, json: {} }),
    relapse: () => ({ status: 404, json: {} }),
    updateRelapse: () => ({ status: 404, json: {} }),
    deleteRelapse: () => ({ status: 404, json: {} }),
    ...api,
  }

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()

    const name = routeName(route.request().method(), url.pathname)
    if (!name) return route.fulfill({ status: 404, json: {} })
    calls[name]++
    calls.requests.push({ name, url, method: route.request().method(), headers: route.request().headers(), body: route.request().postData(), json: safeJson(route.request()) })
    const result = await handlers[name](route, calls[name])
    if (result === 'abort') return route.abort('failed')
    const { status, json, body = '', headers = {} } = result
    return route.fulfill({ status, headers, ...(json === undefined ? { body } : { json }) })
  })
  return { context, page, calls, errors }
}

/** بطاقة الطباعة كما يعيدها الخادم: الملف دون الرقم الوطني، وآخر 3 منه فقط */
export function cardOf(record) {
  const { national_id: nationalId, ...rest } = record
  return { ...rest, national_id_tail: nationalId.length >= 7 ? nationalId.slice(-3) : null }
}

/** ما يعيده PUT /patients/{id}: السجل بعد التعديل، والأسطر الجديدة بمعرّفات جديدة */
export function updatedRecord(record, body) {
  let next = 900
  return {
    ...record,
    ...body,
    comorbidities: body.comorbidities,
    allergies: body.allergies.map((row) => ({ ...row, id: row.id ?? next++ })),
    medications: body.medications.map((row) => ({ ...row, id: row.id ?? next++ })),
  }
}

/** السجل بعد تصحيح تشخيصه الحالي (أو إنشائه إن لم يكن له تشخيص) */
export function withDiagnosis(record, body) {
  const current = record.diagnoses.find((row) => row.is_current)
  // كل حفظ يغيّر بصمة النسخة، كما في الخادم
  const { revision, ...values } = body
  const saved = { id: current?.id ?? 77, is_current: true, diagnosis_date_precision: 'day', ...values, revision: `${revision ?? 'rev-new'}+` }
  return { ...record, diagnoses: current ? record.diagnoses.map((row) => (row === current ? saved : row)) : [saved, ...record.diagnoses] }
}

/** الملخص السريري كما يعيده GET /patients/{id}/summary. الافتراضي: مريض بلا سجلات سريرية بعد */
export function summaryOf(overrides = {}) {
  return {
    today: '2026-12-28',
    follow_up_status: 'active',
    follow_up_status_date: null,
    diagnosis: { id: 31, diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms', disease_activity: 'active', diagnosis_date: '2021-05-01', diagnosis_date_precision: 'month' },
    edss: { current: null, previous: null, change: null, history: [] },
    relapses: { recorded_total: 0, recorded_last_12m: 0, last_onset_date: null, before_registration: null, in_12m_before_registration: null },
    treatment: { current: [], last_infusion_date: null },
    mri: { last_scan_date: null, radiological_activity: null },
    labs: ['WBC', 'HB', 'PLT', 'ALC'].map((code) => ({ code, unit: null, date: null, value: null, qualitative_result: null })),
    last_visit: null,
    next_follow_up: null,
    last_education_date: null,
    ...overrides,
  }
}

/** تقييم عصبي اصطناعي كما يعيده AssessmentResource */
export function assessmentRecord(overrides = {}) {
  const fields = [
    'fs_pyramidal', 'fs_cerebellar', 'fs_brainstem', 'fs_sensory', 'fs_bowel_bladder', 'fs_visual', 'fs_cerebral', 'edss',
    'walking_distance_m', 'walking_aid', 'power_upper_right', 'power_upper_left', 'power_lower_right', 'power_lower_left',
    'visual_acuity_right', 'visual_acuity_left', 'rapd', 'color_vision_right', 'color_vision_left', 't25fw_steps',
    't25fw_trial1_sec', 't25fw_trial2_sec', 'sdmt_correct', 'phq9_severity', 'notes', 'visit_id', 'infusion_id', 'relapse_id', 'assessed_by',
  ]
  const record = { id: 1, assessment_date: '2026-01-10', context: 'baseline', assessor: null, t25fw_unable: false, ...Object.fromEntries(fields.map((field) => [field, null])), ...overrides }
  record.source_locked = overrides.source_locked ?? Boolean(record.visit_id || record.infusion_id || record.relapse_id)
  return record
}

/** فحص تشخيصي اصطناعي كما يعيده DiagnosticTestResource */
export function diagnosticTest(overrides = {}) {
  return { id: 1, test_type: 'ocb', test_date: null, result: null, method: null, kflc_index: null, rnfl_right_um: null, rnfl_left_um: null, notes: null, ...overrides }
}

/** مرفق اصطناعي كما يعيده الخادم (دون مسار الملف) */
export function attachment(id, multipart, overrides = {}) {
  const name = multipart ? (/filename="([^"]+)"/.exec(multipart.toString('latin1'))?.[1] ?? 'file.pdf') : 'consent.pdf'
  return {
    id,
    category: 'research_consent',
    original_name: Buffer.from(name, 'latin1').toString('utf8'),
    mime_type: 'application/pdf',
    size_bytes: 2048,
    created_at: '2026-12-28T10:00:00+03:00',
    created_by: { id: 7, name: 'مستخدم الاختبار' },
    ...overrides,
  }
}

function safeJson(request) {
  try {
    return request.postDataJSON()
  } catch {
    return null
  }
}

/** جلسة مسجّلة مسبقاً بالصلاحيات المطلوبة */
export function signedIn(permissions = user.permissions, role = user.role) {
  return () => ({ status: 200, json: { data: { ...user, role, permissions } } })
}

/** علاج اصطناعي كما يعيده TreatmentResource: كل الحقول، والقيم الفارغة null */
export function treatmentRecord(overrides = {}) {
  return {
    id: 5, medication_id: 13, medication_name: 'Ocrelizumab', medication_other: null, is_current: true, line_number: null, dose_regimen: null,
    start_date: null, drug_source: null, start_reason: null, relapses_1y_before: null, relapses_2y_before: null, edss_at_start: null,
    gd_lesions_before: null, adherence: null, effectiveness: null, main_side_effect: null, stop_date: null, stop_reason: null, switch_type: null,
    notes: null, rituximab: null, infusions_count: 0, medication_locked: false, revision: '0'.repeat(64), created_at: null, updated_at: null,
    ...overrides,
  }
}
