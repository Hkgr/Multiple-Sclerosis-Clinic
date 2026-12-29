// سجل الزيارات الطبية ومراجعتها وتعديلها وحذفها (Phase 4C). خادم مُحاكى بقواعد VisitController:
// بصمة الزيارة (revision) تُرسل مع PUT وDELETE، والنسخة القديمة تُرفض بـ 409 visit_changed دون أي كتابة.
// كل البيانات اصطناعية. اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'
import { addDays, appointmentServer, row, today } from './appointment-server.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const PATIENT = 142
const NAME = 'مريضة اختبار اصطناعية'
const NEXT = addDays(today, 20)
const ASSESSMENT_FIELDS = [
  'fs_pyramidal', 'fs_cerebellar', 'fs_brainstem', 'fs_sensory', 'fs_bowel_bladder', 'fs_visual', 'fs_cerebral', 'edss', 'walking_distance_m', 'walking_aid',
  'power_upper_right', 'power_upper_left', 'power_lower_right', 'power_lower_left', 'visual_acuity_right', 'visual_acuity_left', 'rapd', 'color_vision_right',
  'color_vision_left', 't25fw_steps', 't25fw_trial1_sec', 't25fw_trial2_sec', 'sdmt_correct', 'phq9_severity', 'notes',
]
const TREATMENTS = [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab', dose_regimen: '600 mg', start_date: '2025-01-01', stop_date: null, is_current: true })]

let revisions = 0
const stamp = (visit) => ({ ...visit, revision: String(++revisions).padStart(64, '0') })

function assessment(id, visitId, date, values) {
  return {
    id, assessment_date: date, context: 'visit', visit_id: visitId, infusion_id: null, relapse_id: null, assessed_by: 3, assessor: null, source_locked: true,
    t25fw_unable: false, ...Object.fromEntries(ASSESSMENT_FIELDS.map((field) => [field, null])), ...values,
  }
}

function visit(id, date, values = {}) {
  return {
    id, hospital_id: 2, visit_date: date, visit_type: 'follow_up', doctor_id: 3, doctor_name: 'طبيب تجريبي', treatment_id: null, adherence: null, weight_kg: null,
    employment_status: null, smoking_status: null, most_bothersome_symptom: null, disease_status: null, treatment_decision: null, treatment_decision_other: null,
    clinical_notes: null, answers: [], symptoms: [], orders: [], referrals: [], assessment: null, appointment: null, next_appointment: null, ...values,
  }
}

/** ثلاث زيارات: بلا EDSS ولا طبيب، ثم EDSS 3.0، ثم زيارة كاملة (EDSS 4.0، أصفار، «لا»، «آخر»، قوائم، موعد مكتمل وموعد قادم) */
function visits() {
  const older = addDays(today, -200)
  const middle = addDays(today, -100)
  const latest = addDays(today, -1)
  return [
    stamp(visit(10, older, { visit_type: 'first', doctor_id: null, doctor_name: null })),
    stamp(
      visit(11, middle, {
        disease_status: 'stable', treatment_decision: 'continue', weight_kg: 70.5,
        assessment: assessment(81, 11, middle, { edss: 3, fs_pyramidal: 1, t25fw_trial1_sec: 6.5, sdmt_correct: 41 }),
        symptoms: [{ symptom: 'fatigue', score: 2 }],
      }),
    ),
    stamp(
      visit(12, latest, {
        treatment_id: 5, adherence: 'good', weight_kg: null, employment_status: 'employed', smoking_status: 'never', most_bothersome_symptom: 'التعب صباحاً',
        disease_status: 'clinical_activity', treatment_decision: 'other', treatment_decision_other: 'متابعة دون تغيير', clinical_notes: 'ملاحظة أولى',
        answers: [{ question: 'relapse_since_last', answer: 'no', notes: null }, { question: 'new_mri', answer: 'yes', notes: 'في المركز' }],
        symptoms: [{ symptom: 'fatigue', score: 0 }, { symptom: 'pain', score: 2 }],
        orders: [{ order_type: 'mri', details: 'مع تباين' }, { order_type: 'cbc', details: null }],
        referrals: [{ specialty: 'ophthalmology', details: null }],
        assessment: assessment(82, 12, latest, { edss: 4, fs_pyramidal: 0, fs_visual: 1, walking_aid: 'none', t25fw_unable: true, sdmt_correct: 0, rapd: false, phq9_severity: 'minimal' }),
        appointment: { id: 60, appointment_date: latest, appointment_time: '10:00:00', appointment_type: 'follow_up', visit_type: 'follow_up', status: 'completed' },
        next_appointment: { id: 61, appointment_date: NEXT, appointment_time: '09:30:00', appointment_type: 'follow_up', visit_type: 'follow_up', status: 'scheduled' },
      }),
    ),
  ]
}

const listRow = (item) => ({
  id: item.id, visit_date: item.visit_date, visit_type: item.visit_type, doctor_id: item.doctor_id, doctor_name: item.doctor_name,
  disease_status: item.disease_status, treatment_decision: item.treatment_decision, edss: item.assessment?.edss ?? null,
})
const idOf = (route) => Number(new URL(route.request().url()).pathname.split('/').pop())

/** خادم الزيارات: القائمة الأحدث أولاً، والتفصيل، والتعديل الكامل والحذف ببصمة النسخة */
function historyServer(permissions = ADMIN) {
  // visitReads: ردود مخطَّطة لقراءات الزيارة التالية بالترتيب (رقم حالة أو 'abort')، ثم الرد العادي.
  // deleteMode: 403 يرفض الحذف، و'abort' يحذف ثم يقطع الاتصال قبل الرد (نتيجة غير مؤكدة)، و'lost' يقطعه دون أن يحذف
  const state = { visits: new Map(visits().map((item) => [item.id, item])), visitStatus: null, listStatus: null, putStatus: null, visitReads: [], deleteMode: null }
  const appointments = appointmentServer([
    row(60, { patient: PATIENT, date: addDays(today, -1), time: '10:00', visit: 'follow_up', status: 'completed', visit_id: 12 }),
    row(61, { patient: PATIENT, date: NEXT, time: '09:30', visit: 'follow_up', source_visit_id: 12 }),
  ])
  const sorted = () => [...state.visits.values()].sort((a, b) => b.visit_date.localeCompare(a.visit_date) || b.id - a.id)
  return {
    state,
    /** تغيير من مستخدم آخر: بصمة جديدة */
    change: (id, values) => state.visits.set(id, stamp({ ...state.visits.get(id), ...values })),
    api: {
      ...appointments.api,
      user: signedIn(permissions),
      patient: () => ({ status: 200, json: { data: patientRecord() } }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      treatments: () => ({ status: 200, json: { data: TREATMENTS } }),
      visits: () => (state.listStatus ? { status: state.listStatus, json: { message: 'تعذّر.' } } : { status: 200, json: { data: sorted().map(listRow) } }),
      visit: (route) => {
        if (state.visitReads.length) {
          const planned = state.visitReads.shift()
          if (planned === 'abort') return 'abort'
          return { status: planned, json: { message: 'تعذّر.' } }
        }
        if (state.visitStatus) return { status: state.visitStatus, json: { message: 'مرفوض.' } }
        const found = state.visits.get(idOf(route))
        return found ? { status: 200, json: { data: found } } : { status: 404, json: {} }
      },
      updateVisit: (route) => {
        if (state.putStatus) return { status: state.putStatus, json: { message: 'تعذّر.' } }
        const current = state.visits.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        const { revision, next_appointment: next, assessment: sent, ...fields } = route.request().postDataJSON()
        if (revision !== current.revision) return { status: 409, json: { message: 'تغيّرت الزيارة.', reason: 'visit_changed' } }
        const updated = stamp({
          ...current, ...fields,
          assessment: sent ? { ...current.assessment, ...sent } : null,
          next_appointment: next ? { ...current.next_appointment, appointment_date: next.appointment_date, appointment_time: next.appointment_time } : null,
        })
        state.visits.set(updated.id, updated)
        return { status: 200, json: { data: updated } }
      },
      deleteVisit: (route) => {
        if (state.deleteMode === 403) return { status: 403, json: { message: 'غير مصرح.' } }
        if (state.deleteMode === 'lost') return 'abort'
        const current = state.visits.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== current.revision) return { status: 409, json: { message: 'تغيّرت الزيارة.', reason: 'visit_changed' } }
        state.visits.delete(current.id)
        if (state.deleteMode === 'abort') return 'abort'
        return { status: 204 }
      },
    },
  }
}

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)

async function eventually(condition, message, timeout = 5000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

async function assertPrivate(page) {
  const stored = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))))
  assert.deepEqual(stored, [])
  assert.doesNotMatch(decodeURIComponent(page.url()), /[\u0600-\u06FF]|00012345678/, 'no names or national IDs in the URL')
}

const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

test('visit history: summary, local filters, details and back — one list request, no per-visit requests, labels not codes', async () => {
  const server = historyServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits`)
    await page.getByRole('heading', { name: /الزيارات الطبية/, level: 2 }).waitFor()
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
    const summary = page.getByRole('definition').filter({ hasText: 'الفرق' })
    assert.match(await summary.innerText(), /4\.0[\s\S]*الفرق عن الزيارة السابقة التي فيها EDSS \(3\.0\):\s*\+1\.0/)
    await page.getByText('من الزيارات وحدها').waitFor()

    const table = page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' })
    const bodyRows = table.locator('tbody tr')
    assert.equal(await bodyRows.count(), 3)
    assert.match(await bodyRows.nth(0).innerText(), /متابعة[\s\S]*طبيب تجريبي[\s\S]*4\.0[\s\S]*نشاط سريري[\s\S]*آخر/)
    assert.match(await bodyRows.nth(2).innerText(), /أولى[\s\S]*لم يُسجَّل/)
    assert.doesNotMatch(await table.innerText(), /follow_up|clinical_activity|stable/)
    await page.getByRole('link', { name: 'تسجيل زيارة جديدة' }).waitFor()

    await page.getByLabel('نوع الزيارة').selectOption('first')
    assert.equal(await bodyRows.count(), 1)
    await page.getByLabel('حالة المرض').selectOption('stable')
    await page.getByText('لا زيارات تطابق الفلاتر المختارة.').waitFor()
    await page.getByRole('button', { name: 'إزالة الفلاتر' }).first().click()
    assert.equal(await bodyRows.count(), 3)
    await page.getByLabel('الطبيب').selectOption('none')
    assert.equal(await bodyRows.count(), 1)
    await page.getByRole('button', { name: 'إزالة الفلاتر' }).click()
    assert.ok(await noHorizontalScroll(page))

    assert.equal(calls.visits, 1)
    assert.equal(calls.visit, 0, 'the history never fetches each visit')

    await bodyRows.nth(0).getByRole('link', { name: /تفاصيل زيارة/ }).click()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    await page.getByText('الموعد الذي أكملته الزيارة').waitFor()
    await page.getByText(/موعد المتابعة الذي حددته الزيارة/).waitFor()
    await page.getByRole('link', { name: 'تعديل الزيارة' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'حذف الزيارة' }).count(), 0, 'no delete without patients.delete')
    await page.getByRole('link', { name: /^الزيارة السابقة/ }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits/11`)
    await page.getByRole('link', { name: 'العودة إلى الزيارات الطبية' }).first().click()
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit compare: latest two by default, older first, a difference only when both values exist — missing is not zero, “unable” is not a number', async () => {
  const server = historyServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/compare`)
    const neuro = page.getByRole('table', { name: 'التقييم العصبي وEDSS' })
    await neuro.waitFor()
    const line = (table, name) => table.getByRole('row', { name: new RegExp(`^${name}`) })
    assert.match(await line(neuro, 'EDSS').innerText(), /3\.0\s+4\.0\s+\+1\.0/)
    assert.match(await line(neuro, 'FS الهرمي').innerText(), /1\s+0\s+−1/)
    assert.match(await line(neuro, 'SDMT').innerText(), /41\s+0\s+−41/)
    assert.match(await line(neuro, 'T25FW المحاولة 1').innerText(), /6\.5 ث\s+غير قادر على الإجراء\s+—/)
    const general = page.getByRole('table', { name: 'العلاج والحالة العامة' })
    assert.match(await line(general, 'الوزن').innerText(), /70\.5 كغ\s+لم يُسجَّل\s+—/)
    const symptoms = page.getByRole('table', { name: 'الأعراض (0 إلى 3)' })
    assert.match(await line(symptoms, 'الألم').innerText(), /لم يُسجَّل\s+2\s+—/)
    assert.doesNotMatch(await page.locator('body').innerText(), /تحسّن|تدهور|انتكاس مؤكد|توصية/)
    assert.deepEqual(
      requestsTo(calls, 'visit').map((request) => request.url.pathname.split('/').pop()).sort(),
      ['11', '12'],
      'only the two compared visits are fetched',
    )

    await page.getByRole('button', { name: 'تبديل الزيارتين' }).click()
    await eventually(async () => new URL(page.url()).searchParams.get('a') === '12', 'swap updates the link')
    assert.match(await line(neuro, 'EDSS').innerText(), /3\.0\s+4\.0\s+\+1\.0/, 'still older first after a swap')
    await page.getByLabel('الزيارة الأولى').selectOption('10')
    // الأولى صارت 10 (بلا تقييم) والثانية ما زالت 11
    await eventually(async () => (await line(neuro, 'EDSS').innerText()).includes('لم يُسجَّل'), 'a visit without EDSS shows “not recorded”')
    assert.match(await line(neuro, 'EDSS').innerText(), /لم يُسجَّل\s+3\.0\s+—/)
    await page.getByRole('link', { name: 'العودة إلى الزيارات الطبية' }).first().click()
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit edit: a full visit opens with every saved value; editing only the notes sends everything else unchanged, with the revision and no link fields', async () => {
  const server = historyServer(DOCTOR)
  const original = server.state.visits.get(12)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    await page.getByRole('heading', { name: 'تعديل زيارة طبية', level: 1 }).waitFor()
    const save = page.getByRole('button', { name: 'حفظ التعديلات' })
    await save.waitFor()
    assert.equal(await save.isDisabled(), true, 'nothing to save before a change')
    await page.getByText('مقفل: مرتبط بالموعد الذي أكملته.').waitFor()
    assert.equal(await page.getByLabel('الطبيب', { exact: true }).inputValue(), '3')
    assert.equal(await page.getByLabel('العلاج وقت الزيارة', { exact: true }).inputValue(), '5')

    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.fill('ملاحظة معدّلة')
    await save.click()
    await page.getByText('حُفظت تعديلات الزيارة الطبية.').waitFor()
    assert.equal(new URL(page.url()).pathname, `/patients/${PATIENT}/visits/12`)

    const [put] = requestsTo(calls, 'updateVisit')
    const body = put.json
    for (const key of ['appointment_id', 'appointment_revision', 'doctor_name', 'appointment', 'id']) assert.equal(key in body, false, `${key} is not sent`)
    assert.equal(body.revision, original.revision)
    assert.equal(body.clinical_notes, 'ملاحظة معدّلة')
    assert.deepEqual(
      {
        hospital_id: body.hospital_id, visit_date: body.visit_date, visit_type: body.visit_type, doctor_id: body.doctor_id, treatment_id: body.treatment_id,
        adherence: body.adherence, weight_kg: body.weight_kg, employment_status: body.employment_status, smoking_status: body.smoking_status,
        most_bothersome_symptom: body.most_bothersome_symptom, disease_status: body.disease_status, treatment_decision: body.treatment_decision,
        treatment_decision_other: body.treatment_decision_other,
      },
      {
        hospital_id: 2, visit_date: original.visit_date, visit_type: 'follow_up', doctor_id: 3, treatment_id: 5, adherence: 'good', weight_kg: null,
        employment_status: 'employed', smoking_status: 'never', most_bothersome_symptom: 'التعب صباحاً', disease_status: 'clinical_activity',
        treatment_decision: 'other', treatment_decision_other: 'متابعة دون تغيير',
      },
    )
    assert.deepEqual(body.answers, original.answers)
    assert.deepEqual(body.symptoms, original.symptoms, 'a zero score stays a zero')
    assert.deepEqual(body.orders, original.orders)
    assert.deepEqual(body.referrals, original.referrals)
    assert.deepEqual(body.next_appointment, { appointment_date: NEXT, appointment_time: '09:30' })
    for (const field of ASSESSMENT_FIELDS) {
      const expected = original.assessment[field]
      assert.equal(body.assessment[field] ?? null, expected, `assessment.${field}`)
    }
    assert.equal(body.assessment.t25fw_unable, true)
    for (const field of ['context', 'assessment_date', 'assessed_by']) assert.equal(field in body.assessment, false)
    assert.equal(calls.updateVisit, 1)
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit edit: a stale copy is refused (409) and the form keeps the edits — untouched fields come from the latest, a field changed by both needs a choice, nothing saves itself', async () => {
  const server = historyServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.waitFor()
    await notes.fill('ملاحظتي')
    // زميل غيّر الزيارة بعد فتح النموذج: الوزن والملاحظات
    server.change(12, { weight_kg: 72, clinical_notes: 'ملاحظة زميل' })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()

    const review = page.getByRole('region', { name: /تغيّرت الزيارة من مكان آخر/ })
    await review.waitFor()
    assert.match(await review.innerText(), /الوزن: 72/)
    assert.equal(await notes.inputValue(), 'ملاحظتي', 'the edits stay in the form')
    const keep = review.getByRole('button', { name: 'إبقاء تعديلاتي على النسخة الأحدث' })
    assert.equal(await keep.isDisabled(), true, 'a conflict is never decided silently')
    await review.getByRole('radiogroup', { name: 'الملاحظات السريرية' }).getByRole('radio', { name: /تعديلك/ }).check()
    await keep.click()
    await review.waitFor({ state: 'detached' })
    assert.equal(await notes.inputValue(), 'ملاحظتي')
    assert.equal(calls.updateVisit, 1, 'no automatic save after resolving')

    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات الزيارة الطبية.').waitFor()
    const [first, second] = requestsTo(calls, 'updateVisit').map((request) => request.json)
    assert.notEqual(first.revision, second.revision)
    assert.deepEqual([second.weight_kg, second.clinical_notes], [72, 'ملاحظتي'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit delete: the dialog names the patient and the real effects; a stale copy is refused whole; the confirmed delete returns to a refreshed list', async () => {
  const server = historyServer(ADMIN)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12`)
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    const dialog = page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' })
    await dialog.waitFor()
    const text = await dialog.innerText()
    for (const part of [NAME, 'MS-0142', 'طبيب تجريبي', 'EDSS 4.0', 'التقييمات المستقلة لا تتأثر', 'إلى «مجدول»', 'يُلغى موعد المتابعة القادم']) assert.ok(text.includes(part), part)
    assert.doesNotMatch(text, /00012345678/)

    // تغيّرت الزيارة بعد فتح النافذة: الحذف كله مرفوض
    server.change(12, { clinical_notes: 'تعديل من محطة أخرى' })
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByText(/تغيّرت الزيارة أو مواعيدها من مكان آخر/).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'حذف الزيارة' }).isDisabled(), true)
    assert.ok(server.state.visits.has(12))
    await dialog.getByRole('button', { name: 'إلغاء' }).click()

    await eventually(async () => (await page.getByText('تعديل من محطة أخرى').count()) > 0, 'the summary shows the latest copy')
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits`)
    await page.getByText('حُذفت الزيارة الطبية.').waitFor()
    const table = page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' })
    await eventually(async () => (await table.locator('tbody tr').count()) === 2, 'the list no longer shows the deleted visit')
    const deletes = requestsTo(calls, 'deleteVisit')
    assert.equal(deletes.length, 2)
    assert.notEqual(deletes[0].url.searchParams.get('revision'), deletes[1].url.searchParams.get('revision'))
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit access: read-only users see no create, edit or delete; the edit route is refused; a 403 on the visit hides it without retrying', async () => {
  const server = historyServer(NURSE)
  const { context, page, calls } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits`)
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'تسجيل زيارة جديدة' }).count(), 0)
    await page.goto(`${base}/patients/${PATIENT}/visits/12`)
    await page.getByText('ملاحظة أولى').waitFor()
    assert.equal(await page.getByRole('link', { name: 'تعديل الزيارة' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'حذف الزيارة' }).count(), 0)

    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    await page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(calls.updateVisit, 0)

    server.state.visitStatus = 403
    const before = calls.visit
    await page.goto(`${base}/patients/${PATIENT}/visits/11`)
    await page.getByText('لا تملك صلاحية الاطلاع على هذه الزيارة.').waitFor()
    assert.equal(await page.getByRole('region', { name: 'بيانات الزيارة' }).count(), 0)
    assert.equal(calls.visit - before, 1, 'a 403 is not retried')
  } finally {
    await context.close()
  }
})

test('visit failures: a failed history load offers a retry; an uncertain save is checked with GET only and keeps the edits', async () => {
  const server = historyServer(DOCTOR)
  server.state.listStatus = 503
  const { context, page, calls } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits`)
    await page.getByText(/تعذّر تحميل الزيارات الطبية/).waitFor({ timeout: 10000 })
    server.state.listStatus = null
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()

    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.fill('ملاحظة بعد انقطاع')
    server.state.putStatus = 503
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حفظ التعديلات غير مؤكد.').waitFor()
    assert.equal(await notes.inputValue(), 'ملاحظة بعد انقطاع')
    const visitsBefore = calls.visit
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByText(/تبيّن بعد التحقق أن التعديلات لم تُحفظ/).waitFor()
    assert.equal(calls.updateVisit, 1, 'no automatic resend')
    assert.equal(calls.visit - visitsBefore, 1)
    assert.equal(await notes.inputValue(), 'ملاحظة بعد انقطاع')
  } finally {
    await context.close()
  }
})

test('visit history: responsive at 1280, 768 and 390 — cards on mobile, no horizontal overflow on history, compare and edit', async () => {
  const server = historyServer(DOCTOR)
  const { context, page, errors } = await pageFor({ api: server.api, viewport: { width: 390, height: 844 } })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits`)
    await page.getByRole('list', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
    assert.equal(await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).isVisible(), false)
    assert.ok(await noHorizontalScroll(page), 'history at 390')
    for (const width of [768, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).waitFor()
      assert.ok(await noHorizontalScroll(page), `history at ${width}`)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${base}/patients/${PATIENT}/visits/compare`)
    await page.getByRole('table', { name: 'التقييم العصبي وEDSS' }).waitFor()
    assert.ok(await noHorizontalScroll(page), 'compare at 390 (tables scroll inside their cards)')
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    await page.getByRole('button', { name: 'حفظ التعديلات' }).waitFor()
    assert.ok(await noHorizontalScroll(page), 'edit at 390')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit delete: an uncertain delete stays uncertain until a GET is decisive — failed checks keep it, closing keeps it, one DELETE only', async () => {
  const server = historyServer(ADMIN)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12`)
    await page.getByText('ملاحظة أولى').waitFor()
    const readsBefore = calls.visit
    server.state.deleteMode = 'abort'
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    const dialog = page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' })
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    const check = dialog.getByRole('button', { name: 'التحقق من النتيجة' })
    await check.waitFor()
    await dialog.getByText(/لم يصل رد مؤكد من الخادم/).waitFor()

    // GET الأول يفشل (503) والثاني ينقطع: النتيجة تبقى غير مؤكدة، والزر للتحقق فقط
    server.state.visitReads = [503, 'abort']
    await check.click()
    await dialog.getByText(/النتيجة ما زالت غير مؤكدة/).waitFor()
    assert.equal(await check.isEnabled(), true)
    // الإغلاق وإعادة الفتح لا يعيدان زر الحذف
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await check.waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'حذف الزيارة' }).count(), 0)
    await check.click()
    await eventually(async () => server.state.visitReads.length === 0 && (await check.isEnabled()), 'the second check failed and can be repeated')
    assert.equal(await check.count(), 1, 'still uncertain after the second failed check')

    // GET الثالث حاسم: الزيارة لم تعد موجودة
    await check.click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits`)
    await page.getByText('تبيّن بعد التحقق أن الزيارة حُذفت.').waitFor()
    assert.equal(calls.deleteVisit, 1, 'DELETE was sent once')
    assert.equal(calls.visit - readsBefore, 3, 'three verification reads, nothing else')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit delete: an uncertain attempt belongs to its own visit — the previous visit offers a normal delete and never checks or deletes the other; returning keeps it uncertain', async () => {
  const server = historyServer(ADMIN)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  const dialog = page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' })
  const deletes = () => requestsTo(calls, 'deleteVisit').map((request) => request.url.pathname)
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12`)
    await page.getByText('ملاحظة أولى').waitFor()
    server.state.deleteMode = 'lost'
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    server.state.deleteMode = null

    // إلى الزيارة السابقة داخل الصفحة نفسها: حذف عادي، بلا أثر لمحاولة الزيارة 12
    await page.getByRole('link', { name: /^الزيارة السابقة/ }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits/11`)
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).count(), 0)
    assert.equal(await dialog.getByText(/لم يصل رد مؤكد|غير مؤكدة/).count(), 0, 'no uncertain message from visit 12')
    await dialog.getByRole('button', { name: 'إلغاء' }).click()

    // العودة إلى الزيارة 12: ما زالت غير مؤكدة، فلا حذف ثانٍ قبل التحقق
    await page.getByRole('link', { name: /^الزيارة التالية/ }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits/12`)
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).waitFor()
    await dialog.getByText(/لم يصل رد مؤكد من الخادم/).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'حذف الزيارة' }).count(), 0)
    await dialog.getByRole('button', { name: 'إلغاء' }).click()

    // حذف الزيارة 11 يرسل DELETE لها هي، ولا يقرأ الزيارة 12 ولا يحذفها
    await page.getByRole('link', { name: /^الزيارة السابقة/ }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits/11`)
    const reads12 = requestsTo(calls, 'visit').filter((request) => request.url.pathname.endsWith('/visits/12')).length
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/visits`)
    await page.getByText('حُذفت الزيارة الطبية.').waitFor()
    assert.deepEqual(deletes(), [`/api/patients/${PATIENT}/visits/12`, `/api/patients/${PATIENT}/visits/11`], 'one DELETE each, 12 never repeated')
    assert.equal(requestsTo(calls, 'visit').filter((request) => request.url.pathname.endsWith('/visits/12')).length, reads12, 'visit 12 was not checked')
    assert.equal(server.state.visits.has(12), true)
    assert.equal(server.state.visits.has(11), false)
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('visit access: a 403 on a direct read (conflict review, uncertain edit, uncertain delete) hides the visit and the form, closes the dialog, and cached data does not return', async () => {
  const server = historyServer(ADMIN)
  const { context, page, calls } = await pageFor({ api: server.api })
  try {
    // مراجعة التعارض: أحدث نسخة مرفوضة القراءة
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.fill('ملاحظتي')
    server.change(12, { clinical_notes: 'ملاحظة زميل' })
    server.state.visitStatus = 403
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByRole('heading', { name: 'لا تملك صلاحية الاطلاع على هذه الزيارة' }).waitFor()
    assert.equal(await notes.count(), 0, 'the form is gone')
    assert.equal(calls.updateVisit, 1)
    // البيانات المخزنة لا تعود: الملخص يُقرأ من جديد ويُرفض
    await page.getByRole('link', { name: 'العودة إلى ملخص الزيارة' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على هذه الزيارة.').waitFor()
    assert.equal(await page.getByText(/ملاحظة (أولى|زميل)/).count(), 0)

    // تعديل غير مؤكد ثم قراءة التحقق مرفوضة
    server.state.visitStatus = null
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    await notes.fill('ملاحظة أخرى')
    server.state.putStatus = 503
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حفظ التعديلات غير مؤكد.').waitFor()
    server.state.visitStatus = 403
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByRole('heading', { name: 'لا تملك صلاحية الاطلاع على هذه الزيارة' }).waitFor()
    assert.equal(await notes.count(), 0)

    // حذف غير مؤكد ثم قراءة التحقق مرفوضة: تُغلق النافذة وتُزال بياناتها
    server.state.visitStatus = null
    server.state.putStatus = null
    await page.goto(`${base}/patients/${PATIENT}/visits/11`)
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    const dialog = page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' })
    server.state.deleteMode = 'abort'
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).waitFor()
    server.state.visitStatus = 403
    await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على هذه الزيارة.').waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0, 'the dialog is closed')
    assert.equal(await page.getByText('MS-0142').count(), 0, 'no patient identity left on the page')
    assert.equal(calls.deleteVisit, 1)
  } finally {
    await context.close()
  }
})

test('visit access: a write-only 403 keeps what the user may read; a delete is refused while the patient attends the next appointment', async () => {
  const server = historyServer(ADMIN)
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/visits/12/edit`)
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.fill('ملاحظة لا تُحفظ')
    server.state.putStatus = 403
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText(/لا يملك صلاحية تعديل الزيارات الطبية/).waitFor()
    await eventually(async () => calls.visit >= 2, 'the visit is read again to check read access')
    assert.equal(await notes.inputValue(), 'ملاحظة لا تُحفظ', 'the values stay visible')
    assert.equal(await page.getByRole('heading', { name: 'لا تملك صلاحية الاطلاع على هذه الزيارة' }).count(), 0)

    await page.goto(`${base}/patients/${PATIENT}/visits/12`)
    server.state.deleteMode = 403
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    const dialog = page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' })
    await dialog.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByText('لم تُحذف الزيارة: حسابك لا يملك صلاحية حذف الزيارات.').waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    await page.getByText('ملاحظة أولى').waitFor()

    // الموعد القادم صار «في الانتظار»: النافذة تشرح، والحذف معطّل
    server.state.deleteMode = null
    const current = server.state.visits.get(12)
    server.change(12, { next_appointment: { ...current.next_appointment, status: 'waiting' } })
    await page.reload()
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await dialog.getByText(/المريض حاضر الآن لموعد المتابعة/).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'حذف الزيارة' }).isDisabled(), true)
    assert.equal(calls.deleteVisit, 1)
    assert.deepEqual(errors.filter((message) => !/403/.test(message)), [])
  } finally {
    await context.close()
  }
})

test('live local Laravel: a full visit → history → details → edit the notes → GET confirms only the notes changed → a stale write is refused → delete with permission → assessment and appointments', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.ADMIN_EMAIL
  const password = process.env.ADMIN_PASSWORD
  assert.ok(email && password, 'Set ADMIN_EMAIL/ADMIN_PASSWORD for a local synthetic admin account (delete needs patients.delete)')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  // الطلب الكامل الذي أرسلته الواجهة عند التعديل: يُعاد لاحقاً ببصمة قديمة
  let sentPut = null
  page.on('request', (request) => {
    if (request.method() === 'PUT' && /\/api\/patients\/\d+\/visits\/\d+$/.test(new URL(request.url()).pathname)) sentPut = request.postDataJSON()
  })
  const api = async (method, url, data, extra = {}) => {
    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const response = await page.request.fetch(`${base}/api${url}`, { method, data, headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf, ...extra } })
    return { status: response.status(), body: response.status() === 204 ? null : await response.json() }
  }
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const serial = String(Date.now()).slice(-8)
    const name = `مريضة سجل ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
    const created = await api('POST', '/patients', {
      national_id: `09${serial}`, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1990, diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    const independent = await api('POST', `/patients/${id}/assessments`, { context: 'baseline', assessment_date: addDays(today, -60), edss: 2 })
    assert.equal(independent.status, 201)
    const booked = await api('POST', '/appointments', { patient_id: id, appointment_type: 'follow_up', appointment_date: today, appointment_time: '10:00', visit_type: 'follow_up' }, { 'Idempotency-Key': `live-history-${serial}-book` })
    assert.equal(booked.status, 201)
    const appointment = booked.body.data
    const next = addDays(today, 21)
    const visitBody = {
      hospital_id: 1, visit_date: today, visit_type: 'follow_up', appointment_id: appointment.id, appointment_revision: appointment.revision,
      adherence: 'good', weight_kg: 64.5, answers: [{ question: 'relapse_since_last', answer: 'no' }], symptoms: [{ symptom: 'fatigue', score: 0 }],
      assessment: { edss: 3, fs_pyramidal: 0, sdmt_correct: 0 }, disease_status: 'stable', treatment_decision: 'continue',
      orders: [{ order_type: 'mri', details: 'مع تباين' }], clinical_notes: 'ملاحظة أولى', next_appointment: { appointment_date: next, appointment_time: '09:30' },
    }
    const saved = await api('POST', `/patients/${id}/visits`, visitBody, { 'Idempotency-Key': `live-history-${serial}-visit` })
    assert.equal(saved.status, 201)
    const visitId = saved.body.data.id
    const before = (await api('GET', `/patients/${id}/visits/${visitId}`)).body.data

    // السجل ← التفاصيل ← التعديل
    await page.goto(`${base}/patients/${id}/visits`)
    await page.getByRole('table', { name: 'الزيارات الطبية، الأحدث أولاً' }).getByRole('link', { name: /تفاصيل زيارة/ }).click()
    await page.getByRole('heading', { name: 'ملخص الزيارة الطبية', level: 1 }).waitFor()
    await page.getByRole('link', { name: 'تعديل الزيارة' }).click()
    const notes = page.getByLabel('الملاحظات السريرية وخطة المتابعة')
    await notes.fill('ملاحظة معدّلة')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات الزيارة الطبية.').waitFor()

    const after = (await api('GET', `/patients/${id}/visits/${visitId}`)).body.data
    assert.equal(after.clinical_notes, 'ملاحظة معدّلة')
    assert.notEqual(after.revision, before.revision)
    const strip = (record) => {
      // updated_at يتغير مع أي كتابة: ليس قيمة سريرية
      const { clinical_notes: _notes, revision: _revision, updated_at: _updated, assessment, ...rest } = record
      const { id: _id, ...fields } = assessment ?? {}
      return { ...rest, assessment: fields }
    }
    assert.deepEqual(strip(after), strip(before), 'only the notes changed')

    // نسخة قديمة: مرفوضة دون كتابة
    assert.ok(sentPut, 'the edit sent a full PUT')
    const stalePut = await api('PUT', `/patients/${id}/visits/${visitId}`, { ...sentPut, clinical_notes: 'كتابة قديمة', revision: before.revision })
    assert.deepEqual([stalePut.status, stalePut.body?.reason], [409, 'visit_changed'])
    assert.equal((await api('GET', `/patients/${id}/visits/${visitId}`)).body.data.clinical_notes, 'ملاحظة معدّلة', 'the stale write changed nothing')
    const staleDelete = await api('DELETE', `/patients/${id}/visits/${visitId}?revision=${before.revision}`)
    assert.deepEqual([staleDelete.status, staleDelete.body?.reason], [409, 'visit_changed'])

    // الحذف من الواجهة
    await page.goto(`${base}/patients/${id}/visits/${visitId}`)
    await page.getByRole('button', { name: 'حذف الزيارة' }).click()
    await page.getByRole('dialog', { name: 'حذف الزيارة الطبية؟' }).getByRole('button', { name: 'حذف الزيارة' }).click()
    await page.waitForURL(`${base}/patients/${id}/visits`)
    assert.equal((await api('GET', `/patients/${id}/visits/${visitId}`)).status, 404)
    const assessments = (await api('GET', `/patients/${id}/assessments`)).body.data
    assert.deepEqual(assessments.map((row) => [row.context, row.edss]), [['baseline', 2]], 'only the visit assessment is gone')
    const rows = (await api('GET', `/appointments?patient_id=${id}`)).body.data
    assert.deepEqual(rows.find((row) => row.id === appointment.id).status, 'scheduled')
    assert.deepEqual(rows.filter((row) => row.id !== appointment.id).map((row) => [row.appointment_date, row.status]), [[next, 'cancelled']])
    assert.equal(consoleLines.filter((line) => line.includes(name) || line.includes(`09${serial}`)).length, 0, 'no patient data in the console')
  } finally {
    await context.close()
  }
})
