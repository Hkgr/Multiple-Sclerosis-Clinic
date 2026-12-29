// اختبارات تسجيل الزيارة الطبية (Phase 4B). خادم مُحاكى بقواعد VisitController وVisitRequest وIdempotency:
// ربط الموعد المختار ببصمته (409 appointment_changed / appointment_done / appointment_unavailable)، رفض الزيارة المكررة
// في اليوم نفسه، رفض موعد قادم في يوم محجوز، ومفتاح المحاولة يعيد الزيارة نفسها ولا يكررها. كل البيانات اصطناعية.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'
import { ACTIVE, addDays, appointmentServer, receptionDay, revisionOf, row, today } from './appointment-server.mjs'

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const PATIENT = 142
const NAME = 'مريضة اختبار اصطناعية'
const NEXT = addDays(today, 14)

const TREATMENTS = [
  treatmentRecord({ id: 5, medication_name: 'Ocrelizumab', dose_regimen: '600 mg', start_date: '2025-01-01', stop_date: null, is_current: true }),
  treatmentRecord({ id: 4, medication_id: 12, medication_name: 'Fingolimod', dose_regimen: null, start_date: '2022-01-01', stop_date: '2024-12-01', is_current: false }),
]

const SUMMARY = summaryOf({
  edss: {
    current: { assessment_id: 2, date: '2026-06-01', context: 'visit', edss: 3 },
    previous: { assessment_id: 1, date: '2025-12-01', context: 'baseline', edss: 2.5 },
    change: 0.5,
    history: [],
  },
  treatment: { current: [{ id: 5, medication: 'Ocrelizumab', dose_regimen: '600 mg', start_date: '2025-01-01' }], last_infusion_date: null },
})

const invalid = (errors) => ({ status: 422, json: { message: Object.values(errors)[0][0], errors } })
const conflict = (reason) => ({ status: 409, json: { message: 'رفض.', reason } })

/**
 * خادم الزيارات فوق خادم المواعيد: موعد متابعة اليوم عند الطبيب (50)، وموعد متابعة قادم (51)، وتسريب اليوم (52).
 * الزيارة المحفوظة تكمل موعدها المختار فقط، وتحجز موعدها القادم.
 */
function visitServer() {
  const appointments = appointmentServer([
    ...receptionDay(),
    row(50, { patient: PATIENT, time: '11:00', visit: 'follow_up', status: 'with_doctor' }),
    row(51, { patient: PATIENT, date: addDays(today, 30), time: '09:00', visit: 'follow_up' }),
    row(52, { patient: PATIENT, time: '12:00', type: 'infusion' }),
  ])
  const state = { visits: [], keys: new Map(), next: 700 }
  const rows = () => appointments.state.rows
  const resource = (visit) => {
    const linked = rows().find((item) => item.visit_id === visit.id)
    const next = rows().find((item) => item.source_visit_id === visit.id)
    const pick = (item) => item && { id: item.id, appointment_date: item.appointment_date, appointment_time: item.appointment_time, appointment_type: item.appointment_type, visit_type: item.visit_type, status: item.status }
    // VisitResource يعيد بصمة الزيارة (4C). يكفي هنا ثباتها لكل زيارة
    return { ...visit.data, id: visit.id, doctor_name: 'مستخدم الاختبار', appointment: pick(linked) ?? null, next_appointment: pick(next) ?? null, revision: String(visit.id).padStart(64, '0') }
  }

  const createVisit = (route) => {
    const body = route.request().postDataJSON()
    const key = route.request().headers()['idempotency-key']
    const hash = JSON.stringify(body, Object.keys(body).sort())
    const done = key ? state.keys.get(key) : undefined
    if (done) {
      if (done.hash !== hash) return invalid({ idempotency_key: ['تغيّرت البيانات منذ محاولة الحفظ السابقة.'] })
      return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: resource(state.visits.find((visit) => visit.id === done.id)) } }
    }
    if (state.visits.some((visit) => visit.data.visit_date === body.visit_date && visit.data.visit_type === body.visit_type)) {
      return invalid({ visit_date: ['توجد زيارة من النوع نفسه لهذا المريض في هذا التاريخ.'] })
    }
    let linked = null
    if (body.appointment_id !== null) {
      linked = rows().find((item) => item.id === body.appointment_id)
      if (!linked || linked.patient.id !== PATIENT || linked.appointment_type !== 'follow_up') return invalid({ appointment_id: ['قيمة الموعد غير موجودة.'] })
      if (linked.visit_id || linked.infusion_id || linked.status === 'completed') return conflict('appointment_done')
      if (body.appointment_revision !== revisionOf(linked)) return conflict('appointment_changed')
      if (!ACTIVE.includes(linked.status)) return conflict('appointment_unavailable')
      if (linked.appointment_date !== body.visit_date) return invalid({ visit_date: ['تاريخ الزيارة لا يطابق تاريخ الموعد المرتبط بها.'] })
    }
    const next = body.next_appointment
    if (next && rows().some((item) => item.patient.id === PATIENT && item.appointment_type === 'follow_up' && item.appointment_date === next.appointment_date && ACTIVE.includes(item.status))) {
      return invalid({ 'next_appointment.appointment_date': ['للمريض موعد متابعة محجوز في هذا التاريخ.'] })
    }
    const { appointment_id: _id, appointment_revision: _revision, next_appointment: _next, assessment, ...fields } = body
    const visit = {
      id: state.next++,
      data: {
        hospital_id: fields.hospital_id, visit_date: fields.visit_date, visit_type: fields.visit_type, doctor_id: 7, treatment_id: null, adherence: null,
        weight_kg: null, employment_status: null, smoking_status: null, most_bothersome_symptom: null, disease_status: null, treatment_decision: null,
        treatment_decision_other: null, clinical_notes: null, answers: [], symptoms: [], orders: [], referrals: [], ...fields,
        assessment: assessment ? { id: 90, assessment_date: fields.visit_date, context: 'visit', t25fw_unable: false, ...assessment } : null,
      },
    }
    state.visits.push(visit)
    if (linked) appointments.set(linked.id, { status: 'completed', visit_id: visit.id })
    if (next) rows().push({ ...row(800 + visit.id, { patient: PATIENT, date: next.appointment_date, time: next.appointment_time ?? null, visit: 'follow_up' }), source_visit_id: visit.id })
    if (key) state.keys.set(key, { hash, id: visit.id })
    return { status: 201, json: { data: resource(visit) } }
  }

  return {
    state,
    appointments,
    api: {
      ...appointments.api,
      patient: () => ({ status: 200, json: { data: patientRecord() } }),
      summary: () => ({ status: 200, json: { data: SUMMARY } }),
      treatments: () => ({ status: 200, json: { data: TREATMENTS } }),
      createVisit,
      visit: (route) => {
        const visit = state.visits.find((item) => item.id === Number(new URL(route.request().url()).pathname.split('/').pop()))
        return visit ? { status: 200, json: { data: resource(visit) } } : { status: 404, json: {} }
      },
    },
  }
}

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const section = (page, title) => page.getByRole('region', { name: new RegExp(title) })
const saveButton = (page) => page.getByRole('button', { name: 'حفظ الزيارة' })

async function eventually(condition, message, timeout = 5000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

/** لا شيء من بيانات المريض في التخزين الدائم أو العنوان */
async function assertPrivate(page) {
  const stored = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))))
  assert.deepEqual(stored, [])
  assert.doesNotMatch(decodeURIComponent(page.url()), /[\u0600-\u06FF]|00012345678/, 'no names or national IDs in the URL')
}

async function openFromReception(page) {
  await page.goto(`${base}/reception`)
  const patientRow = page.getByRole('table', { name: 'قائمة مواعيد اليوم' }).getByRole('row', { name: new RegExp(NAME) }).filter({ hasText: '11:00' })
  await patientRow.getByRole('link', { name: 'بدء زيارة' }).click()
  await page.getByRole('heading', { name: 'تسجيل زيارة طبية', level: 1 }).waitFor()
  await page.getByRole('heading', { name: NAME, level: 2 }).waitFor()
}

const radioIn = (page, group, option) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true })

test('visit: save from reception — the chosen appointment completes, one request with only what was entered, zeros kept, summary and reception follow', async () => {
  const server = visitServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await openFromReception(page)
    assert.equal(await page.title(), 'تسجيل زيارة طبية | عيادة التصلب المتعدد')
    const url = new URL(page.url())
    assert.equal(`${url.pathname}${url.search}`, `/patients/${PATIENT}/visits/new?appointment=50`)
    assert.equal(calls.appointmentStatus, 0, 'opening a visit changes no status')
    const revision = revisionOf(server.appointments.state.rows.find((item) => item.id === 50))

    // الموعد المختار ونوع الزيارة منه، والتاريخ اليوم. التسريب ليس خياراً
    assert.equal(await page.getByRole('radio', { name: /موعد في تاريخ الزيارة/ }).count(), 1)
    assert.equal(await page.getByRole('radio', { name: /موعد في تاريخ الزيارة/ }).isChecked(), true)
    assert.equal(await radioIn(page, 'نوع الزيارة', 'متابعة').isChecked(), true)
    assert.equal(await page.getByLabel(/^تاريخ الزيارة/).inputValue(), today)
    // السجل السابق ظاهر ومنفصل، ولا يُنسخ: EDSS اليوم «غير محدد»
    await page.getByText('من السجل السابق للمراجعة فقط').waitFor()
    assert.equal(await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', 'غير محدد').isChecked(), true)
    assert.equal(await section(page, 'الحالة منذ الزيارة السابقة').getByRole('radio', { checked: true }).count(), 0, 'no answer is preselected')
    assert.equal(await section(page, 'تقييم الأعراض والوظائف').getByRole('radio', { checked: true }).count(), 0, 'no symptom score is preselected')

    await radioIn(page, 'حدثت انتكاسة منذ الزيارة السابقة؟', 'لا').check()
    await radioIn(page, 'أُجري MRI جديد؟', 'نعم').check()
    await page.getByRole('textbox', { name: 'ملاحظة: أُجري MRI جديد؟' }).fill('رنين خارجي')
    await radioIn(page, 'اشتباه PIRA؟', 'غير معروف').check()
    await page.getByRole('button', { name: /مسح الإجابة.*اشتباه PIRA/ }).click()
    assert.equal(await radioIn(page, 'اشتباه PIRA؟', 'غير معروف').isChecked(), false, 'an answer can be cleared')

    await page.getByLabel('العلاج وقت الزيارة', { exact: true }).selectOption('5')
    await page.getByLabel('الهرمي (0–6)', { exact: true }).selectOption('0')
    await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '3.5').check()
    await page.getByText('الفرق عن قيمة اليوم: +0.5').waitFor()
    await page.getByLabel('غير قادر على إجراء T25FW', { exact: true }).check()
    assert.equal(await page.getByLabel('عدد الخطوات', { exact: true }).count(), 0, 'unable excludes steps and trials')

    await radioIn(page, 'التعب', '0 غائب').check()
    await radioIn(page, 'الألم', '3 شديد').check()
    await radioIn(page, 'اضطراب المشي', '2 متوسط').check()
    await page.getByRole('button', { name: /مسح.*درجة اضطراب المشي/ }).click()

    await radioIn(page, 'القرار العلاجي', 'آخر').check()
    await page.getByLabel(/^توضيح القرار العلاجي/).fill('متابعة دون تغيير')
    await page.getByRole('checkbox', { name: 'MRI', exact: true }).check()
    await page.getByLabel('تفاصيل: MRI', { exact: true }).fill('دماغ ونخاع')
    await page.getByRole('checkbox', { name: 'عيون' }).check()
    await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).fill('سطر أول\nسطر ثانٍ')
    await page.getByText('مواعيد المريض القادمة').waitFor()
    await page.getByLabel('تاريخ الموعد القادم', { exact: true }).fill(NEXT)
    await page.getByLabel('الوقت (اختياري)', { exact: true }).fill('10:30')

    // نقرتان سريعتان: طلب واحد
    await saveButton(page).dblclick()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    assert.equal(calls.createVisit, 1)
    const [request] = requestsTo(calls, 'createVisit')
    assert.match(request.headers['idempotency-key'], /^[A-Za-z0-9_-]{16,100}$/)
    assert.deepEqual(request.json, {
      hospital_id: 2,
      visit_date: today,
      visit_type: 'follow_up',
      appointment_id: 50,
      appointment_revision: revision,
      answers: [{ question: 'relapse_since_last', answer: 'no' }, { question: 'new_mri', answer: 'yes', notes: 'رنين خارجي' }],
      treatment_id: 5,
      assessment: { fs_pyramidal: 0, edss: 3.5, t25fw_unable: true },
      symptoms: [{ symptom: 'fatigue', score: 0 }, { symptom: 'pain', score: 3 }],
      treatment_decision: 'other',
      treatment_decision_other: 'متابعة دون تغيير',
      orders: [{ order_type: 'mri', details: 'دماغ ونخاع' }],
      referrals: [{ specialty: 'ophthalmology' }],
      clinical_notes: 'سطر أول\nسطر ثانٍ',
      next_appointment: { appointment_date: NEXT, appointment_time: '10:30' },
    })

    // الملخص: من GET جديد، والغائب «لم يُسجَّل» لا صفر
    assert.equal(new URL(page.url()).pathname, `/patients/${PATIENT}/visits/700`)
    assert.equal(calls.visit, 1)
    await page.getByText('حُفظت الزيارة الطبية.').waitFor()
    await page.getByText(/اكتمل موعد .* بهذه الزيارة/).waitFor()
    const neuro = page.getByRole('region', { name: 'التقييم العصبي وEDSS' })
    assert.equal(await neuro.getByRole('definition').filter({ hasText: /^3\.5$/ }).count(), 1)
    assert.equal(await neuro.getByText('غير قادر على الإجراء').count(), 1)
    const general = page.getByRole('region', { name: 'العلاج والحالة العامة' })
    assert.match(await general.innerText(), /الوزن\s*لم يُسجَّل/)
    await page.getByText('سطر أول').waitFor()

    const saved = server.appointments.state.rows.find((item) => item.id === 50)
    assert.deepEqual([saved.status, saved.visit_id], ['completed', 700])
    assert.equal(server.appointments.state.rows.filter((item) => item.source_visit_id === 700).length, 1)
    assert.equal(server.appointments.state.rows.find((item) => item.id === 52).status, 'scheduled', 'the infusion is never completed by a visit')
    await assertPrivate(page)

    await page.getByRole('link', { name: 'العودة إلى الاستقبال' }).click()
    const done = page.getByRole('table', { name: 'قائمة مواعيد اليوم' }).getByRole('row', { name: new RegExp(NAME) }).filter({ hasText: '11:00' })
    await done.waitFor()
    await eventually(async () => (await done.getByRole('link', { name: 'بدء زيارة' }).count()) === 0, 'a completed appointment offers no visit')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit: a failed background refresh keeps the form — values, chosen appointment and save survive; the warning retries the refresh', async () => {
  const server = visitServer()
  let patientDown = false
  const patient = server.api.patient
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), ...server.api, patient: (route) => (patientDown ? { status: 503, json: { message: 'Service Unavailable' } } : patient(route)) },
  })
  try {
    await openFromReception(page)
    const revision = revisionOf(server.appointments.state.rows.find((item) => item.id === 50))
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true })
    await notes.fill('ملاحظة قبل انقطاع التحديث')
    await radioIn(page, 'التعب', '2 متوسط').check()
    await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '4.0').check()

    // تحديث في الخلفية يفشل: عودة الاتصال تعيد جلب ملف المريض، والخادم يرد 503 (بعد إعادة المحاولة التلقائية)
    patientDown = true
    const before = requestsTo(calls, 'patient').length
    await context.setOffline(true)
    await context.setOffline(false)
    const warning = page.getByRole('alert').filter({ hasText: 'تعذّر تحديث بيانات المريض من الخادم' })
    await warning.waitFor({ timeout: 15000 })
    assert.ok(requestsTo(calls, 'patient').length > before, 'the patient was refetched in the background')

    // النموذج باقٍ بكل ما أُدخل، والموعد المختار كما هو
    assert.equal(await page.getByRole('heading', { name: 'تسجيل زيارة طبية', level: 1 }).count(), 1)
    assert.equal(await notes.inputValue(), 'ملاحظة قبل انقطاع التحديث')
    assert.equal(await radioIn(page, 'التعب', '2 متوسط').isChecked(), true)
    assert.equal(await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '4.0').isChecked(), true)
    assert.equal(await page.getByRole('radio', { name: /موعد في تاريخ الزيارة/ }).isChecked(), true)
    assert.equal(await saveButton(page).isEnabled(), true)

    // عاد الخادم: «إعادة تحميل البيانات» تجلبه وتزيل التنبيه
    patientDown = false
    await warning.getByRole('button', { name: 'إعادة تحميل البيانات' }).click()
    await warning.waitFor({ state: 'detached' })
    assert.equal(await notes.inputValue(), 'ملاحظة قبل انقطاع التحديث')

    await saveButton(page).click()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    assert.equal(calls.createVisit, 1)
    const [request] = requestsTo(calls, 'createVisit')
    assert.equal(request.json.appointment_id, 50)
    assert.equal(request.json.appointment_revision, revision)
    assert.equal(request.json.clinical_notes, 'ملاحظة قبل انقطاع التحديث')
    assert.deepEqual(request.json.symptoms, [{ symptom: 'fatigue', score: 2 }])
    assert.deepEqual(request.json.assessment, { edss: 4 })

    // المحفوظ كما يعيده الخادم
    // العنوان يظهر قبل وصول الزيارة: يُنتظر عرضها قبل العدّ
    await page.getByText('ملاحظة قبل انقطاع التحديث').waitFor()
    const neuro = page.getByRole('region', { name: 'التقييم العصبي وEDSS' })
    assert.equal(await neuro.getByRole('definition').filter({ hasText: /^4(\.0)?$/ }).count(), 1)
    assert.deepEqual(errors.filter((message) => !/503/.test(message)), [])
  } finally {
    await context.close()
  }
})

test('visit: a 403 on the background patient refresh hides the patient and the form — no save is possible', async () => {
  const server = visitServer()
  let forbidden = false
  const patient = server.api.patient
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), ...server.api, patient: (route) => (forbidden ? { status: 403, json: { message: 'This action is unauthorized.' } } : patient(route)) },
  })
  try {
    await openFromReception(page)
    await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).fill('ملاحظة لن تُحفظ')
    await radioIn(page, 'التعب', '2 متوسط').check()

    // سُحبت الصلاحية: عودة الاتصال تعيد جلب الملف، والخادم يرفض بـ 403 (دون إعادة تلقائية)
    forbidden = true
    await context.setOffline(true)
    await context.setOffline(false)
    await page.getByRole('heading', { name: 'لا تملك صلاحية الاطلاع على ملف هذا المريض', level: 2 }).waitFor()

    // لا بيانات المريض ولا النموذج، رغم بقاء نسخة الملف في الذاكرة المؤقتة، ولا تنبيه «تحديث مؤقت»
    assert.equal(await page.getByText(NAME).count(), 0, 'the patient name is gone')
    assert.equal(await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).count(), 0, 'the form is unmounted')
    assert.equal(await saveButton(page).count(), 0, 'no save button')
    assert.equal(await page.getByRole('alert').filter({ hasText: 'تعذّر تحديث' }).count(), 0)
    assert.equal(calls.createVisit, 0, 'nothing was sent')
    await assertPrivate(page)
    assert.deepEqual(errors.filter((message) => !/403/.test(message)), [])
  } finally {
    await context.close()
  }
})

test('visit: server errors map to nested fields — sections open, values kept, counts per section, first invalid field focused', async () => {
  const server = visitServer()
  const keys = {
    'answers.1.answer': 'radiogroup:أُجري MRI جديد؟',
    'symptoms.1.score': 'radiogroup:الألم',
    'assessment.edss': 'radiogroup:EDSS (درجة واحدة، يحددها الفاحص)',
    'assessment.t25fw_steps': 'label:عدد الخطوات',
    'orders.0.details': 'label:تفاصيل: MRI',
    'referrals.1.specialty': 'checkboxes:الإحالات',
    'next_appointment.appointment_date': 'label:تاريخ الموعد القادم',
  }
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), ...server.api, createVisit: () => invalid(Object.fromEntries(Object.keys(keys).map((key) => [key, ['القيمة غير صالحة.']]))) },
  })
  try {
    await openFromReception(page)
    await radioIn(page, 'حدثت انتكاسة منذ الزيارة السابقة؟', 'لا').check()
    await radioIn(page, 'أُجري MRI جديد؟', 'نعم').check()
    await radioIn(page, 'التعب', '1 خفيف').check()
    await radioIn(page, 'الألم', '2 متوسط').check()
    await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '2.0').check()
    await page.getByLabel('عدد الخطوات', { exact: true }).fill('20')
    await page.getByRole('checkbox', { name: 'MRI', exact: true }).check()
    await page.getByLabel('تفاصيل: MRI', { exact: true }).fill('دماغ')
    await page.getByRole('checkbox', { name: 'نفسية' }).check()
    await page.getByRole('checkbox', { name: 'أخرى' }).check()
    await page.getByLabel('تاريخ الموعد القادم', { exact: true }).fill(addDays(today, 7))
    // قسمان مطويان: يُفتحان عند الخطأ
    await page.getByRole('button', { name: /تقييم الأعراض والوظائف/ }).click()
    await page.getByRole('button', { name: /الفحوص والإحالات المطلوبة/ }).click()

    await saveButton(page).click()
    await page.getByText('لم تُحفظ الزيارة. راجع الحقول المعلّمة').waitFor()
    assert.equal(calls.createVisit, 1)
    for (const [key, target] of Object.entries(keys)) {
      const [kind, ...rest] = target.split(':')
      const name = rest.join(':')
      const field =
        kind === 'label' ? page.getByLabel(name, { exact: true }) : kind === 'radiogroup' ? page.getByRole('radiogroup', { name, exact: true }) : page.getByRole('group', { name })
      assert.equal(await field.getAttribute('aria-invalid'), 'true', `${key} is shown on its field`)
    }
    const summary = page.getByRole('navigation', { name: 'ملخص الأخطاء' })
    assert.equal(await summary.getByRole('button').count(), 7)
    assert.equal(await page.getByRole('button', { name: /تقييم الأعراض والوظائف/ }).getAttribute('aria-expanded'), 'true')
    assert.equal(await page.getByRole('button', { name: /الفحوص والإحالات المطلوبة/ }).getAttribute('aria-expanded'), 'true')
    await page.getByRole('button', { name: /الفحوص والإحالات المطلوبة.*2 أخطاء/ }).waitFor()
    assert.equal(await radioIn(page, 'الألم', '2 متوسط').isChecked(), true, 'values are kept')
    assert.equal(await page.getByLabel('تفاصيل: MRI', { exact: true }).inputValue(), 'دماغ')
    await eventually(() => page.evaluate(() => document.activeElement?.closest('[role="radiogroup"]')?.textContent?.includes('أُجري MRI جديد؟') ?? false), 'first invalid field focused')

    // التحقق في المتصفح قبل أي طلب: موعد قادم في يوم محجوز، وقرار «آخر» بلا توضيح، وملاحظة بلا إجابة
    await page.getByLabel('تاريخ الموعد القادم', { exact: true }).fill(addDays(today, 30))
    await radioIn(page, 'القرار العلاجي', 'آخر').check()
    await page.getByRole('textbox', { name: 'ملاحظة: اشتباه PIRA؟' }).fill('ملاحظة')
    await saveButton(page).click()
    await page.getByText('للمريض موعد متابعة محجوز في هذا التاريخ').first().waitFor()
    await page.getByText('وضّح القرار العلاجي.').waitFor()
    await page.getByText('اختر الإجابة، أو احذف الملاحظة.').waitFor()
    assert.equal(calls.createVisit, 1, 'nothing is sent while the form is invalid')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit: appointment conflicts keep the doctor’s data — a changed appointment is adopted explicitly, a completed one leaves an independent visit', async () => {
  for (const reason of ['appointment_changed', 'appointment_done']) {
    const server = visitServer()
    const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
    try {
      await openFromReception(page)
      await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).fill('خطة اصطناعية')
      // محطة أخرى تغيّر الموعد بعد فتح الزيارة
      server.appointments.set(50, reason === 'appointment_changed' ? { status: 'waiting' } : { status: 'completed', visit_id: 999 })
      await saveButton(page).click()
      await page.getByText('لم تُحفظ الزيارة، وبياناتك كما هي في النموذج.').waitFor()
      assert.equal(await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).inputValue(), 'خطة اصطناعية')
      if (reason === 'appointment_changed') {
        await page.getByText(/تغيّر هذا الموعد من محطة أخرى بعد أن فُتح للزيارة/).waitFor()
        await page.getByRole('button', { name: 'ربط الزيارة بالموعد كما هو الآن' }).click()
      } else {
        await eventually(async () => (await page.getByRole('radio', { name: /موعد في تاريخ الزيارة/ }).count()) === 0, 'the completed appointment is no longer offered')
        await page.getByRole('radio', { name: /زيارة مستقلة دون موعد/ }).check()
      }
      await saveButton(page).click()
      await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
      const [first, second] = requestsTo(calls, 'createVisit')
      assert.notEqual(first.headers['idempotency-key'], second.headers['idempotency-key'], `${reason}: a refused attempt is final; the next save is a new attempt`)
      const row50 = server.appointments.state.rows.find((item) => item.id === 50)
      if (reason === 'appointment_changed') {
        assert.equal(second.json.appointment_revision, revisionOf({ ...row50, status: 'waiting', visit_id: null }))
        assert.deepEqual([row50.status, row50.visit_id], ['completed', 700])
      } else {
        assert.equal(second.json.appointment_id, null)
        assert.equal('appointment_revision' in second.json, false)
        assert.equal(row50.visit_id, 999, 'the other visit keeps its appointment')
        await page.getByText('زيارة مستقلة: لم تُكمل أي موعد.').waitFor()
      }
      assert.equal(server.state.visits.length, 1)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('visit: an uncertain save is verified with the same attempt — one visit, one completion; a failed summary load retries the load only', async () => {
  const server = visitServer()
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      ...server.api,
      // الأول يُحفظ ثم ينقطع الاتصال، والثاني (التحقق) يصل
      createVisit: (route, count) => {
        const result = server.api.createVisit(route)
        return count === 1 ? 'abort' : result
      },
      visit: (route, count) => (count === 1 ? { status: 500, json: { message: 'Server Error' } } : server.api.visit(route)),
    },
  })
  try {
    await openFromReception(page)
    await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '0').check()
    await saveButton(page).click()
    await page.getByText('حفظ الزيارة غير مؤكد.').waitFor()
    assert.equal(await saveButton(page).isDisabled(), true)
    assert.equal(await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '1.0').isDisabled(), true, 'the form is locked until verified')
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()

    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    const [first, second] = requestsTo(calls, 'createVisit')
    assert.equal(second.headers['idempotency-key'], first.headers['idempotency-key'])
    assert.deepEqual(second.json, first.json)
    assert.equal(first.json.assessment.edss, 0, 'EDSS 0 is a value')
    await page.getByText('تبيّن أن الزيارة حُفظت في المحاولة السابقة، فلم تُحفظ مرة ثانية.').waitFor()
    await page.getByText(/الزيارة محفوظة \(رقمها 700\)، وتعذّر عرض ملخصها/).waitFor()
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByText(/اكتمل موعد .* بهذه الزيارة/).waitFor()
    assert.equal(calls.createVisit, 2, 'retrying the summary never saves again')
    assert.equal(server.state.visits.length, 1)
    assert.equal(server.appointments.state.rows.filter((item) => item.visit_id === 700).length, 1)
    assert.deepEqual(errors.filter((message) => !/500/.test(message)), [])
  } finally {
    await context.close()
  }
})

test('visit: from the workspace — no appointment is linked without an explicit choice, unsaved changes are guarded, bad links and missing permission are refused', async () => {
  const server = visitServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.getByRole('link', { name: 'زيارة جديدة' }).click()
    await page.getByRole('heading', { name: 'تسجيل زيارة طبية', level: 1 }).waitFor()
    assert.equal(new URL(page.url()).search, '')
    assert.equal(await page.getByRole('radio', { name: /موعد في تاريخ الزيارة/ }).isChecked(), false)

    await saveButton(page).click()
    await page.getByText('اختر الموعد الذي تكمله هذه الزيارة، أو «زيارة مستقلة».').waitFor()
    await page.getByText('اختر نوع الزيارة.').waitFor()
    // تاريخ مستقبلي مرفوض في المتصفح
    await page.getByLabel(/^تاريخ الزيارة/).fill(addDays(today, 1))
    await page.getByText('تاريخ الزيارة لا يمكن أن يكون في المستقبل.').waitFor()
    await page.getByLabel(/^تاريخ الزيارة/).fill(today)
    assert.equal(calls.createVisit, 0)

    // المغادرة مع قيم غير محفوظة تحتاج تأكيداً
    await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).fill('ملاحظة')
    await page.getByRole('link', { name: 'إلغاء' }).click()
    const dialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()

    await page.getByRole('radio', { name: /زيارة مستقلة دون موعد/ }).check()
    await radioIn(page, 'نوع الزيارة', 'طارئة').check()
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    const [request] = requestsTo(calls, 'createVisit')
    assert.equal(request.json.appointment_id, null)
    assert.equal(server.appointments.state.rows.find((item) => item.id === 50).status, 'with_doctor', 'the appointment is untouched')
    await assertPrivate(page)

    await page.goto(`${base}/patients/abc/visits/new`)
    await page.getByText('لم يُعثر على هذا المريض').waitFor()
    await page.goto(`${base}/patients/${PATIENT}/visits/new?appointment=x`)
    await page.getByText('لم يُعثر على هذا المريض').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  const nurse = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...visitServer().api } })
  try {
    await nurse.page.goto(`${base}/reception`)
    await nurse.page.getByRole('table', { name: 'قائمة مواعيد اليوم' }).getByRole('row', { name: new RegExp(NAME) }).first().waitFor()
    assert.equal(await nurse.page.getByRole('link', { name: 'بدء زيارة' }).count(), 0, 'only clinical.manage starts a visit')
    await nurse.page.goto(`${base}/patients/${PATIENT}/visits/new`)
    await nurse.page.getByText('لا تملك صلاحية الوصول إلى هذه الصفحة').waitFor()
  } finally {
    await nurse.context.close()
  }
})

test('visit: responsive at 1440, 1280, 768 and 390 — no horizontal overflow, the save bar stays reachable', async () => {
  for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844]]) {
    const server = visitServer()
    const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', viewport: { width, height }, api: { user: signedIn(DOCTOR), ...server.api } })
    try {
      await page.goto(`${base}/patients/${PATIENT}/visits/new?appointment=50`)
      await page.getByRole('heading', { name: NAME, level: 2 }).waitFor()
      await page.getByLabel('الملاحظات السريرية وخطة المتابعة', { exact: true }).scrollIntoViewIfNeeded()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 0, `${width}px: no horizontal overflow (${overflow}px)`)
      const box = await saveButton(page).boundingBox()
      assert.ok(box && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, `${width}px: the save button is on screen`)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

/* ───────────── خادم Laravel المحلي (اختياري) ───────────── */

// PATIENT_LIVE_TEST=1 مع TEST_EMAIL/TEST_PASSWORD لحساب طبيب تطوير اصطناعي، والخادم خلف وكيل Vite (/api) على قاعدة معزولة.
// مريض اصطناعي جديد: حجز متابعة اليوم، حضور، عند الطبيب، ثم الزيارة من الاستقبال. كل نتيجة يُتحقق منها بطلب GET جديد.
test('live local Laravel: reception → visit → one visit, one linked assessment, the intended appointment completed, next appointment booked, a retry repeats nothing', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL/TEST_PASSWORD for a local synthetic doctor account')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  let sent = null
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/patients\/\d+\/visits$/.test(new URL(request.url()).pathname)) sent = { key: request.headers()['idempotency-key'], body: request.postDataJSON() }
  })
  const api = async (method, url, data, extra = {}) => {
    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const response = await page.request.fetch(`${base}/api${url}`, { method, data, headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf, ...extra } })
    return { status: response.status(), headers: response.headers(), body: response.status() === 204 ? null : await response.json() }
  }
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const serial = String(Date.now()).slice(-8)
    const name = `مريضة زيارة ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
    const created = await api('POST', '/patients', {
      national_id: `08${serial}`, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1992,
      diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    assert.equal((await api('POST', `/patients/${id}/assessments`, { context: 'baseline', assessment_date: addDays(today, -60), edss: 2 })).status, 201)
    const booked = await api('POST', '/appointments', { patient_id: id, appointment_type: 'follow_up', appointment_date: today, appointment_time: '10:00', visit_type: 'follow_up' }, { 'Idempotency-Key': `live-visit-${serial}-book` })
    assert.equal(booked.status, 201)
    let appointment = booked.body.data
    for (const status of ['waiting', 'with_doctor']) {
      const changed = await api('PUT', `/appointments/${appointment.id}/status`, { status, revision: appointment.revision })
      assert.equal(changed.status, 200)
      appointment = changed.body.data
    }

    // الزيارة من الاستقبال
    await page.goto(`${base}/reception`)
    await page.getByRole('table', { name: 'قائمة مواعيد اليوم' }).getByRole('row', { name: new RegExp(name) }).getByRole('link', { name: 'بدء زيارة' }).click()
    await page.getByRole('heading', { name, level: 2 }).waitFor()
    assert.equal(new URL(page.url()).search, `?appointment=${appointment.id}`)
    await radioIn(page, 'حدثت انتكاسة منذ الزيارة السابقة؟', 'لا').check()
    await radioIn(page, 'التعب', '1 خفيف').check()
    await radioIn(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '2.5').check()
    await page.getByLabel('الهرمي (0–6)', { exact: true }).selectOption('0')
    await radioIn(page, 'القرار العلاجي', 'استمرار').check()
    await page.getByRole('checkbox', { name: 'MRI', exact: true }).check()
    await page.getByRole('checkbox', { name: 'عيون' }).check()
    const next = addDays(today, 21)
    await page.getByLabel('تاريخ الموعد القادم', { exact: true }).fill(next)
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    const visitId = Number(new URL(page.url()).pathname.split('/').pop())

    // طلبات GET جديدة من الخادم
    const visits = await api('GET', `/patients/${id}/visits`)
    assert.deepEqual(visits.body.data.map((visit) => [visit.id, visit.edss]), [[visitId, 2.5]])
    const visit = (await api('GET', `/patients/${id}/visits/${visitId}`)).body.data
    assert.equal(visit.appointment.id, appointment.id)
    assert.equal(visit.assessment.fs_pyramidal, 0)
    assert.deepEqual(visit.symptoms.map((row) => [row.symptom, row.score]), [['fatigue', 1]])
    const rows = (await api('GET', `/appointments?patient_id=${id}`)).body.data
    const original = rows.find((row) => row.id === appointment.id)
    assert.deepEqual([original.status, original.visit_id], ['completed', visitId])
    assert.deepEqual(rows.filter((row) => row.id !== appointment.id).map((row) => [row.appointment_date, row.status]), [[next, 'scheduled']])
    const assessments = (await api('GET', `/patients/${id}/assessments`)).body.data
    assert.deepEqual(assessments.filter((row) => row.context === 'visit').map((row) => [row.visit_id, row.edss]), [[visitId, 2.5]])
    const summary = (await api('GET', `/patients/${id}/summary`)).body.data
    assert.deepEqual([summary.edss.current.edss, summary.edss.change, summary.next_follow_up.date], [2.5, 0.5, next])

    // إعادة المحاولة نفسها (المفتاح والجسم) تعيد الزيارة نفسها ولا تكرر شيئاً
    assert.ok(sent?.key)
    const replay = await api('POST', `/patients/${id}/visits`, sent.body, { 'Idempotency-Key': sent.key })
    assert.deepEqual([replay.status, replay.headers['idempotent-replayed'], replay.body.data.id], [201, 'true', visitId])
    assert.equal((await api('GET', `/patients/${id}/visits`)).body.data.length, 1)
    assert.equal((await api('GET', `/patients/${id}/assessments`)).body.data.filter((row) => row.context === 'visit').length, 1)
    assert.equal((await api('GET', `/appointments?patient_id=${id}`)).body.data.length, 2)

    // الاستقبال يعكس الإكمال
    await page.getByRole('link', { name: 'العودة إلى الاستقبال' }).click()
    const row = page.getByRole('table', { name: 'قائمة مواعيد اليوم' }).getByRole('row', { name: new RegExp(name) })
    await row.getByText('تم', { exact: true }).waitFor()
    assert.equal(await row.getByRole('link', { name: 'بدء زيارة' }).count(), 0)
    assert.equal(consoleLines.filter((line) => line.includes(name) || line.includes(`08${serial}`)).length, 0, 'no patient data in the console')
  } finally {
    await context.close()
  }
})
