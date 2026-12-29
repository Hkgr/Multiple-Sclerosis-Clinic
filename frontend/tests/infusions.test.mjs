// جلسات تسريب Rituximab (Phase 5B). خادم مُحاكى بقواعد InfusionController وInfusionRequest وIdempotency وربط المواعيد:
// الإنشاء يذكر موعده صراحة (appointment_id وبصمته أو null)، ومفتاح المحاولة يعيد الجلسة نفسها، والتعديل والحذف ببصمة الجلسة،
// وتغيّر الموعد أو الجلسة يُرفض بـ 409 دون كتابة. كل البيانات اصطناعية.
// اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1 (وحده، بحساب تمريض اصطناعي).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, fixtures, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'
import { ACTIVE, addDays, appointmentServer, receptionDay, revisionOf, row, today } from './appointment-server.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const RESEARCHER = ['patients.view', 'reports.view']
const PATIENT = 13
const MEDS = [
  { id: 11, name_en: 'Dimethyl fumarate', name_ar: 'داي ميثيل فومارات', is_active: true },
  { id: 15, name_en: 'Rituximab', name_ar: 'ريتوكسيماب', is_active: true },
]
const LAB_TESTS = ['WBC', 'ANC', 'ALC'].map((code, index) => ({ id: index + 1, code, name_ar: code, name_en: code, unit: '×10³/µL', result_type: 'numeric', sort_order: index + 1, max: 1000 }))
const PROFILE = { target_disease: 'nmosd', previous_treatment_id: null, previous_treatment_name: null, weight_at_start_kg: 60, start_reason: null, initial_regimen: null, initial_regimen_other: null, hbv_prophylaxis: null }
const LIST_FIELDS = ['id', 'treatment_id', 'infusion_date', 'cycle_number', 'dose_mg', 'timing', 'delay_days', 'dose_completed', 'had_reaction', 'reaction_severity', 'next_dose_decision']

let revisions = 0
const stamp = () => String(++revisions).padStart(64, '0')

function treatments(stopped = false) {
  return [
    treatmentRecord({
      id: 40, medication_id: 15, medication_name: 'Rituximab', line_number: 2, start_date: addDays(today, -300), rituximab: PROFILE, infusions_count: 1, medication_locked: true,
      ...(stopped ? { is_current: false, stop_date: addDays(today, -5), stop_reason: 'side_effect' } : {}),
    }),
    treatmentRecord({ id: 41, medication_id: 11, medication_name: 'Dimethyl fumarate', line_number: 1, start_date: addDays(today, -900), is_current: false, stop_date: addDays(today, -301) }),
  ]
}

/** جلسة سابقة كما يعيدها InfusionResource */
function saved(overrides = {}) {
  return {
    id: 70, treatment_id: 40, infusion_date: addDays(today, -180), cycle_number: 3, dose_mg: 1000, timing: 'on_time', delay_days: null,
    clinical_response: 'stable', disease_activity_since_last: false, relapse_since_last: false, new_mri_activity: 'no', infection_screen: null, recent_infection: null,
    dose_completed: true, incomplete_reason: null, had_reaction: false, reaction_severity: null, was_stopped: null, was_resumed: null,
    post_infusion_effects: null, post_infusion_effects_details: null, next_dose_decision: 'give', postpone_stop_reason: null, notes: 'ملاحظة سابقة اصطناعية',
    premedications: [{ premedication: 'steroid', details: '100 mg' }], reactions: [], actions: [],
    assessment: { id: 5, assessment_date: addDays(today, -180), context: 'infusion', infusion_id: 70, edss: 3, t25fw_unable: false, source_locked: true },
    next_appointment: null, appointment: null,
    treatment: { id: 40, line_number: 2, is_current: true, stop_reason: null, medication_name: 'Rituximab', start_date: addDays(today, -300), stop_date: null },
    lab_panel_id: 9, lab_results: [{ code: 'WBC', value: 5 }, { code: 'ANC', value: 3 }, { code: 'ALC', value: 0 }],
    revision: stamp(),
    ...overrides,
  }
}

/** يوم الاستقبال ومعه متابعة اليوم نفسه للمريض (لا تُمس عند حفظ التسريب) */
function day() {
  return [...receptionDay(), row(50, { patient: PATIENT, time: '12:00', status: 'waiting', visit: 'follow_up' })]
}

/** خادم الجلسات فوق خادم المواعيد: الإنشاء يكمل الموعد المختار وحده ويحجز الموعد القادم، والتعديل والحذف بالبصمة */
function infusionServer({ permissions = ADMIN, rows = [saved()], appointments = day(), stopped = false, treatmentList = treatments(stopped) } = {}) {
  const schedule = appointmentServer(appointments)
  const state = { rows: new Map(rows.map((item) => [item.id, item])), keys: new Map(), nextId: 80, createPlan: [], putPlan: [], deletePlan: [] }
  const idOf = (route) => Number(new URL(route.request().url()).pathname.split('/').pop())
  const appointmentRef = (item) => (item ? { id: item.id, appointment_date: item.appointment_date, appointment_time: item.appointment_time, status: item.status } : null)
  const fromBody = (id, body, kept = {}) => {
    const { revision: _r, appointment_id: _a, appointment_revision: _b, next_appointment: next, lab_results: labs, ...fields } = body
    const treatment = treatmentList.find((item) => item.id === body.treatment_id)
    let nextRow = schedule.state.rows.find((item) => item.source_infusion_id === id && ACTIVE.includes(item.status))
    if (next && !nextRow) {
      nextRow = row(schedule.state.next++, { patient: PATIENT, date: next.appointment_date, time: next.appointment_time, type: 'infusion', source_infusion_id: id })
      schedule.state.rows.push(nextRow)
    } else if (next) Object.assign(nextRow, { appointment_date: next.appointment_date, appointment_time: next.appointment_time })
    else if (nextRow) nextRow.status = 'cancelled'
    return {
      ...kept, ...fields, id,
      assessment: body.assessment ? { id: 900 + id, context: 'infusion', infusion_id: id, assessment_date: body.infusion_date, source_locked: true, ...body.assessment } : null,
      next_appointment: next ? appointmentRef(nextRow) : null,
      treatment: { id: treatment.id, line_number: treatment.line_number, is_current: treatment.is_current, stop_reason: treatment.stop_reason, medication_name: treatment.medication_name, start_date: treatment.start_date, stop_date: treatment.stop_date },
      lab_panel_id: labs.length ? 300 + id : null,
      lab_results: ['WBC', 'ANC', 'ALC'].flatMap((code) => labs.filter((lab) => lab.code === code)),
      revision: stamp(),
    }
  }
  const listed = () => [...state.rows.values()].sort((a, b) => b.infusion_date.localeCompare(a.infusion_date) || b.id - a.id).map((item) => ({ ...Object.fromEntries(LIST_FIELDS.map((key) => [key, item[key] ?? null])), edss: item.assessment?.edss ?? null }))
  return {
    state,
    schedule,
    api: {
      ...schedule.api,
      user: signedIn(permissions),
      lookups: () => ({ status: 200, json: { data: { ...fixtures.lookups.data, medications: MEDS, lab_tests: LAB_TESTS } } }),
      patient: () => ({ status: 200, json: { data: patientRecord({ id: PATIENT, code: 'MS-0013', full_name: 'هالة اختبار' }) } }),
      summary: () => ({
        status: 200,
        json: { data: summaryOf({ edss: { current: { assessment_id: 5, date: addDays(today, -180), context: 'infusion', edss: 3 }, previous: null, change: null, history: [] }, labs: [{ code: 'WBC', unit: '×10³/µL', date: addDays(today, -20), value: 4.8, qualitative_result: null }] }) },
      }),
      treatments: () => ({ status: 200, json: { data: treatmentList } }),
      treatment: (route) => {
        const found = treatmentList.find((item) => item.id === idOf(route))
        return found ? { status: 200, json: { data: found } } : { status: 404, json: {} }
      },
      infusions: () => ({ status: 200, json: { data: listed() } }),
      infusion: (route) => {
        const found = state.rows.get(idOf(route))
        return found ? { status: 200, json: { data: found } } : { status: 404, json: {} }
      },
      createInfusion: (route) => {
        const key = route.request().headers()['idempotency-key']
        const body = route.request().postDataJSON()
        if (state.keys.has(key)) return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: state.rows.get(state.keys.get(key)) } }
        const planned = state.createPlan.shift()
        if (planned === 'abort') return 'abort'
        if (typeof planned === 'number') return { status: planned, json: { message: 'تعذّر.' } }
        if (planned && typeof planned === 'object') return planned
        if (!('appointment_id' in body)) return { status: 422, json: { message: 'خطأ', errors: { appointment_id: ['legacy'] } } }
        const linked = body.appointment_id === null ? null : schedule.state.rows.find((item) => item.id === body.appointment_id)
        if (linked) {
          if (linked.visit_id || linked.infusion_id || linked.status === 'completed') return { status: 409, json: { message: 'تم.', reason: 'appointment_done' } }
          if (body.appointment_revision !== revisionOf(linked)) return { status: 409, json: { message: 'تغيّر.', reason: 'appointment_changed' } }
          if (!ACTIVE.includes(linked.status)) return { status: 409, json: { message: 'غير متاح.', reason: 'appointment_unavailable' } }
        }
        if ([...state.rows.values()].some((item) => item.infusion_date === body.infusion_date)) return { status: 422, json: { message: 'خطأ', errors: { infusion_date: ['توجد تسريبة لهذا المريض في هذا التاريخ.'] } } }
        const id = state.nextId++
        const created = fromBody(id, body, { appointment: null })
        if (linked) {
          Object.assign(linked, { status: 'completed', infusion_id: id })
          created.appointment = appointmentRef(linked)
        }
        state.rows.set(id, created)
        state.keys.set(key, id)
        if (planned === 'saved-abort') return 'abort'
        return { status: 201, json: { data: created } }
      },
      updateInfusion: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        const body = route.request().postDataJSON()
        if (body.revision !== current.revision) return { status: 409, json: { message: 'تغيّرت.', reason: 'infusion_changed' } }
        const planned = state.putPlan.shift()
        if (planned === 'abort') return 'abort'
        if (typeof planned === 'number') return { status: planned, json: { message: 'تعذّر.' } }
        const updated = fromBody(current.id, body, { appointment: current.appointment })
        state.rows.set(updated.id, updated)
        if (planned === 'saved-abort') return 'abort'
        return { status: 200, json: { data: updated } }
      },
      deleteInfusion: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== current.revision) return { status: 409, json: { message: 'تغيّرت.', reason: 'infusion_changed' } }
        const planned = state.deletePlan.shift()
        if (planned && typeof planned === 'object') return planned
        state.rows.delete(current.id)
        return { status: 204 }
      },
    },
    /** «محطة أخرى» تعدّل الجلسة */
    change: (id, values) => state.rows.set(id, { ...state.rows.get(id), ...values, revision: stamp() }),
  }
}

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const label = (scope, text) => scope.getByLabel(new RegExp(`^${escape(text)}\\s*\\*?$`))
/** مجموعة اختيار بعنوانها (legend): الأعمق، لأن النموذج كله داخل fieldset */
const group = (page, text) => page.locator('fieldset').filter({ has: page.locator('legend').filter({ hasText: new RegExp(`^${escape(text)}\\s*\\*?$`) }) }).last()
const choose = (page, legend, option) => group(page, legend).getByText(option, { exact: true }).click()
const save = (page, name = 'حفظ الجلسة') => page.getByRole('button', { name })

async function eventually(condition, message, timeout = 5000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(typeof message === 'function' ? message() : message)
}

async function noPatientDataStored(page) {
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  assert.equal(/اختبار|اصطناعي|Rituximab|00012345678|ستيرويد/.test(stored), false, 'no patient or session data in browser storage')
  assert.equal(/00012345678|%D9|هالة/.test(page.url()), false, 'no name or national ID in the URL')
}

/** جلسة كاملة: كل قسم من 01 إلى 09 */
async function fillFullSession(page) {
  await label(page, 'رقم الدورة').fill('4')
  await choose(page, 'الجرعة', '1000 mg')
  await choose(page, 'توقيت الجلسة', 'متأخر')
  await label(page, 'أيام التأخير').fill('12')
  await choose(page, 'الاستجابة السريرية', 'مستقر')
  await choose(page, 'نشاط المرض منذ آخر جرعة', 'لا')
  await choose(page, 'انتكاسة منذ آخر جرعة', 'لا')
  await choose(page, 'عدوى حديثة', 'لا')
  await choose(page, 'EDSS (درجة واحدة، يحددها الفاحص)', '3.5')
  await label(page, 'WBC').fill('5.2')
  await label(page, 'ALC').fill('0')
  await label(page, 'ANC').fill('3')
  await choose(page, 'الأدوية المسبقة', 'ستيرويد')
  await label(page, 'تفاصيل: ستيرويد').fill('100 mg')
  await choose(page, 'اكتملت الجرعة', 'نعم')
  await choose(page, 'حدث تفاعل أثناء التسريب', 'نعم')
  await choose(page, 'شدة التفاعل (كما قدّرها الفريق)', 'خفيف')
  await choose(page, 'نوع التفاعل', 'آخر')
  await label(page, 'تفاصيل: آخر').fill('حكة اصطناعية')
  await choose(page, 'الإجراءات المتخذة', 'إبطاء')
  await choose(page, 'أُوقف التسريب', 'نعم')
  await choose(page, 'استُؤنف التسريب', 'نعم')
  await choose(page, 'آثار بعد التسريب', 'نعم')
  await label(page, 'تفاصيل الآثار').fill('صداع اصطناعي')
  await choose(page, 'قرار الجرعة القادمة', 'إعطاء')
  await label(page, 'تاريخ موعد التسريب القادم').fill(addDays(today, 180))
  await label(page, 'الوقت').fill('09:30')
  await label(page, 'ملاحظات الجلسة').fill('ملاحظة الجلسة الاصطناعية')
}

async function checkLayout(page, where) {
  const report = await page.evaluate(() => {
    const doc = document.documentElement
    const main = document.querySelector('main') ?? document.body
    const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
    const controls = [...main.querySelectorAll('select, input:not([type=hidden]), textarea, button')].filter(visible)
    const blocked = []
    const name = (el) => el.getAttribute('name') || el.id || el.textContent.trim().slice(0, 30)
    for (const el of controls) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' })
      const r = el.getBoundingClientRect()
      if (r.width <= 2 || r.height <= 2) continue
      if (r.left < -1 || r.right > doc.clientWidth + 1) {
        blocked.push(`outside: ${name(el)}`)
        continue
      }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      if (!hit || !(hit === el || el.contains(hit) || hit.closest('label')?.control === el)) blocked.push(`covered: ${name(el)}`)
    }
    window.scrollTo(0, doc.scrollHeight)
    const bar = [...main.querySelectorAll('.sticky.bottom-0')].find(visible)
    let underBar = null
    if (bar) {
      const top = bar.getBoundingClientRect().top
      const last = controls.filter((el) => !bar.contains(el) && el.getBoundingClientRect().width > 2).at(-1)
      if (last && last.getBoundingClientRect().bottom > top + 1) underBar = name(last)
    }
    return { overflow: doc.scrollWidth - doc.clientWidth, blocked, count: controls.length, underBar }
  })
  assert.ok(report.overflow <= 0, `${where}: horizontal overflow of ${report.overflow}px`)
  assert.deepEqual(report.blocked, [], `${where}: every field and button reachable and uncovered`)
  assert.equal(report.underBar, null, `${where}: the save bar does not cover the last content`)
  assert.ok(report.count >= 2, `${where}: controls found`)
}

/* ───────────── المسار الطبيعي أولاً ───────────── */

test('reception → full session in one save click: the chosen appointment alone completes, the next appointment is booked, details shown, reception refreshed', async () => {
  const server = infusionServer({ permissions: NURSE })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/reception`)
    const action = page.getByRole('link', { name: 'تسجيل تسريبة' })
    await action.waitFor()
    assert.equal(await action.count(), 1, 'only the present infusion patient (with the doctor) has the action')
    await action.click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions/new?appointment=3`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    assert.equal(calls.appointmentStatus, 0, 'opening the form never changes the appointment')
    // سياق الموعد: يومه ووقته وتنبيهه بتسمية قصيرة، وآخر جلسة كسجل سابق لا كجرعة جديدة، ولا «جاهز»
    await page.getByText('بانتظار CBC').waitFor()
    await page.getByText(/آخر جلسة محفوظة \(سجل سابق، وليست قيم هذه الجلسة\)/).waitFor()
    assert.equal(await page.getByText(/جاهز للتسريب/).count(), 0)
    assert.equal(await group(page, 'علاج Rituximab').locator('input:checked').count(), 1, 'the only current Rituximab is preselected')
    assert.equal(await group(page, 'الجرعة').locator('input[value="1000"]:checked').count(), 0, 'no default dose')
    assert.equal(await group(page, 'الموعد الذي تكمله الجلسة').locator('input:checked').count(), 1, 'the reception appointment is chosen')
    assert.equal(await label(page, 'رقم الدورة').inputValue(), '', 'nothing copied from the last session')
    await fillFullSession(page)
    await save(page).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/infusions/80$`))
    await page.getByText('حُفظت جلسة التسريب، واكتمل موعدها.').waitFor()

    const sent = requestsTo(calls, 'createInfusion')
    assert.equal(sent.length, 1, 'one save click, one request')
    const body = sent[0].json
    assert.ok(sent[0].headers['idempotency-key'])
    assert.equal(body.appointment_id, 3)
    assert.equal(body.appointment_revision, revisionOf({ ...day().find((item) => item.id === 3) }))
    assert.equal(body.treatment_id, 40)
    assert.equal(body.dose_mg, 1000)
    assert.equal(body.delay_days, 12)
    assert.equal(body.disease_activity_since_last, false)
    assert.equal(body.new_mri_activity, null)
    assert.equal(body.assessment.edss, 3.5)
    assert.deepEqual(body.lab_results, [{ code: 'WBC', value: 5.2 }, { code: 'ALC', value: 0 }, { code: 'ANC', value: 3 }])
    assert.deepEqual(body.premedications, [{ premedication: 'steroid', details: '100 mg' }])
    assert.deepEqual(body.reactions, [{ reaction: 'other', details: 'حكة اصطناعية' }])
    assert.deepEqual(body.actions, [{ action: 'slow_rate' }])
    assert.equal(body.was_resumed, true)
    assert.deepEqual(body.next_appointment, { appointment_date: addDays(today, 180), appointment_time: '09:30' })
    const rows = server.schedule.state.rows
    assert.equal(rows.find((item) => item.id === 3).status, 'completed')
    assert.equal(rows.find((item) => item.id === 50).status, 'waiting', 'the same-day follow-up is untouched')
    assert.equal(rows.filter((item) => item.source_infusion_id === 80).length, 1, 'one next appointment')
    // التفاصيل من رد الحفظ، ثم الاستقبال بعد التحديث: لا إجراء تسريب للموعد المكتمل
    await page.getByRole('heading', { name: 'أثناء التسريب' }).waitFor()
    await noPatientDataStored(page)
    const before = calls.appointments
    await page.goto(`${base}/reception`)
    await page.getByRole('heading', { name: 'استقبال المرضى' }).waitFor()
    await eventually(() => calls.appointments > before, 'reception reloads today from the server')
    await page.waitForLoadState('networkidle')
    assert.equal(await page.getByRole('link', { name: 'تسجيل تسريبة' }).count(), 0, 'the completed appointment has no infusion action')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('opened from reception: no save before the patient appointments arrive, and a failed load never falls back to a standalone session', async () => {
  const server = infusionServer({ permissions: NURSE })
  let failing = true
  const patientList = (route) => new URL(route.request().url()).searchParams.has('patient_id') && !new URL(route.request().url()).searchParams.has('from')
  const api = {
    ...server.api,
    appointments: async (route, count) => {
      if (!patientList(route)) return server.api.appointments(route, count)
      await new Promise((resolve) => setTimeout(resolve, 700))
      return failing ? { status: 500, json: { message: 'تعذّر.' } } : server.api.appointments(route, count)
    },
  }
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api })
  try {
    const opened = server.schedule.state.rows.find((item) => item.id === 3)
    await page.goto(`${base}/reception`)
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).click()
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    assert.equal(await save(page).isDisabled(), true, 'save waits for the patient appointments')
    await page.getByText('تعذّر تحميل مواعيد المريض، فلا يمكن اختيار موعد تكمله الجلسة.').waitFor({ timeout: 15000 })
    await label(page, 'رقم الدورة').fill('4')
    await save(page).click()
    await page.getByText(/لم تُحمَّل مواعيد المريض، فلا يُعرف الموعد الذي تكمله الجلسة/).first().waitFor()
    assert.equal(calls.createInfusion, 0, 'nothing is saved without knowing the appointment')
    failing = false
    await page.getByRole('button', { name: /إعادة المحاولة/ }).first().click()
    await group(page, 'الموعد الذي تكمله الجلسة').waitFor()
    await save(page).click()
    await page.waitForURL(new RegExp(`/infusions/80$`))
    const sent = requestsTo(calls, 'createInfusion')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].json.appointment_id, 3, 'the reception appointment is completed, not a standalone session')
    assert.equal(opened.status, 'completed')
  } finally {
    await context.close()
  }
})

test('double click on save sends one request, and the session is saved once', async () => {
  const server = infusionServer({ permissions: NURSE })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await group(page, 'الموعد الذي تكمله الجلسة').waitFor()
    await choose(page, 'الموعد الذي تكمله الجلسة', 'جلسة مستقلة (لا تكمل موعداً)')
    await save(page).dblclick()
    await page.waitForURL(new RegExp(`/infusions/80$`))
    assert.equal(calls.createInfusion, 1)
    assert.equal(server.state.rows.size, 2)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── الإنشاء ───────────── */

test('standalone from the tab: no open appointment means appointment_id null; unanswered stays null, zero stays zero, Arabic digits accepted', async () => {
  const server = infusionServer({ appointments: receptionDay().filter((item) => item.id !== 3) })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions`)
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).first().click()
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await page.getByText(/لا موعد تسريب مفتوح للمريض في يوم الجلسة/).waitFor()
    await label(page, 'رقم الدورة').fill('٥')
    await label(page, 'ANC').fill('0')
    await save(page).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    await page.getByText('حُفظت جلسة التسريب.').waitFor()
    const body = requestsTo(calls, 'createInfusion')[0].json
    assert.equal(body.appointment_id, null)
    assert.equal(body.cycle_number, 5)
    assert.deepEqual(body.lab_results, [{ code: 'ANC', value: 0 }])
    for (const key of ['dose_mg', 'had_reaction', 'dose_completed', 'assessment', 'next_appointment']) assert.equal(body[key], null, key)
    assert.deepEqual(body.premedications, [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('an open infusion appointment that day must be chosen explicitly (or standalone); a follow-up is never offered', async () => {
  const server = infusionServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    const chooser = group(page, 'الموعد الذي تكمله الجلسة')
    await chooser.waitFor()
    assert.equal(await chooser.locator('input').count(), 2, 'the infusion appointment and standalone only')
    await save(page).click()
    await page.getByText(/اختر الموعد الذي تكمله الجلسة، أو «جلسة مستقلة»/).waitFor()
    assert.equal(calls.createInfusion, 0)
    await chooser.locator('input').first().check()
    await save(page).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    assert.equal(requestsTo(calls, 'createInfusion')[0].json.appointment_id, 3)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('no Rituximab treatment: a clear message and a link to treatments, no form', async () => {
  const server = infusionServer({ treatmentList: [treatments()[1]], rows: [] })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByText('لا يوجد علاج Rituximab مسجّل لهذا المريض.').waitFor()
    assert.equal(await save(page).count(), 0)
    await page.getByRole('link', { name: 'الانتقال إلى العلاجات الدوائية' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments`)
    assert.equal(calls.createInfusion, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('from a stopped treatment: preselected, its stop date and reason shown as history, and saving never reactivates it', async () => {
  const server = infusionServer({ stopped: true, rows: [] })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/40`)
    await page.getByRole('heading', { name: 'جلسات التسريب لهذا العلاج' }).waitFor()
    await page.getByText('0 جلسة مسجّلة').waitFor()
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions/new?treatment=40`)
    await page.getByText(/هذا العلاج موقوف منذ .*\(السبب: .+\)\. تسجيل الجلسة عليه يناسب إدخال جلسة سابقة/).waitFor()
    await label(page, 'تاريخ التسريب').fill(addDays(today, -10))
    await save(page).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    assert.equal(requestsTo(calls, 'createInfusion')[0].json.treatment_id, 40)
    assert.equal(calls.updateTreatment, 0, 'the treatment is not touched')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('hidden dependent values: confirmation lists what will be dropped, then they are sent as null and []', async () => {
  const server = infusionServer({ appointments: receptionDay().filter((item) => item.id !== 3) })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await choose(page, 'حدث تفاعل أثناء التسريب', 'نعم')
    await choose(page, 'شدة التفاعل (كما قدّرها الفريق)', 'شديد')
    await choose(page, 'نوع التفاعل', 'طفح')
    await choose(page, 'قرار الجرعة القادمة', 'إعطاء')
    await label(page, 'تاريخ موعد التسريب القادم').fill(addDays(today, 30))
    await choose(page, 'حدث تفاعل أثناء التسريب', 'لا')
    await choose(page, 'قرار الجرعة القادمة', 'إيقاف')
    await page.getByText('لا يُحجز موعد قادم مع قرار الإيقاف', { exact: false }).waitFor()
    await save(page).click()
    const confirm = page.getByRole('alertdialog')
    await confirm.getByText('شدة التفاعل').waitFor()
    await confirm.getByText('تاريخ الموعد القادم').waitFor()
    assert.equal(calls.createInfusion, 0)
    await confirm.getByRole('button', { name: 'نعم، احفظ دونها' }).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    const body = requestsTo(calls, 'createInfusion')[0].json
    assert.equal(body.had_reaction, false)
    assert.equal(body.reaction_severity, null)
    assert.deepEqual(body.reactions, [])
    assert.equal(body.next_dose_decision, 'stop')
    assert.equal(body.next_appointment, null)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('409 appointment_changed saves nothing, shows the latest state and asks to choose again; the next attempt uses a new key', async () => {
  const server = infusionServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).click()
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    // محطة أخرى تعيد المريض إلى الانتظار بعد فتح النموذج
    server.schedule.set(3, { status: 'waiting' })
    await save(page).click()
    await page.getByText(/تغيّر موعد التسريب من محطة أخرى بعد أن فتحت النموذج، فلم يُحفظ شيء/).waitFor()
    assert.equal(server.state.rows.size, 1)
    const chooser = group(page, 'الموعد الذي تكمله الجلسة')
    await chooser.getByText(/في الانتظار/).waitFor()
    assert.equal(await chooser.locator('input:checked').count(), 0, 'nothing chosen implicitly')
    await chooser.locator('input').first().check()
    await save(page).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    const sent = requestsTo(calls, 'createInfusion')
    assert.equal(sent.length, 2)
    assert.notEqual(sent[0].headers['idempotency-key'], sent[1].headers['idempotency-key'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('appointment cancelled elsewhere: 409 saves nothing, with no candidate left saving stays blocked until standalone is chosen explicitly', async () => {
  const server = infusionServer({ permissions: NURSE })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).click()
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await label(page, 'رقم الدورة').fill('4')
    // محطة أخرى تلغي الموعد بعد فتح النموذج
    server.schedule.set(3, { status: 'cancelled' })
    await save(page).click()
    await eventually(() => requestsTo(calls, 'createInfusion').length === 1, 'the first save is sent')
    await page.getByRole('alert').filter({ hasText: /موعد التسريب/ }).first().waitFor()
    assert.equal(server.state.rows.size, 1, '409: nothing saved')
    const chooser = group(page, 'الموعد الذي تكمله الجلسة')
    await chooser.getByText('لا موعد تسريب مفتوح للمريض في يوم الجلسة الآن. الحفظ دون موعد يحتاج اختيارك الصريح.').waitFor()
    assert.equal(await chooser.locator('input:checked').count(), 0, 'nothing chosen implicitly')
    // حفظ دون اختيار: لا طلب جديد
    await save(page).click()
    await page.getByText(/الموعد الذي فُتحت منه الجلسة لم يعد متاحاً لإكمالها/).first().waitFor()
    assert.equal(requestsTo(calls, 'createInfusion').length, 1, 'no new POST without an explicit choice')
    assert.equal(await label(page, 'رقم الدورة').inputValue(), '4', 'entered values are kept')
    await choose(page, 'الموعد الذي تكمله الجلسة', 'جلسة مستقلة (لا تكمل موعداً)')
    await save(page).dblclick()
    await page.waitForURL(new RegExp('/infusions/80$'))
    const sent = requestsTo(calls, 'createInfusion')
    assert.equal(sent.length, 2, 'one more POST for the explicit standalone save')
    assert.equal(sent[1].json.appointment_id, null)
    assert.notEqual(sent[0].headers['idempotency-key'], sent[1].headers['idempotency-key'])
    assert.equal(server.schedule.state.rows.find((item) => item.id === 3).status, 'cancelled')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('a treatment link that is no longer available never falls back to the current Rituximab', async () => {
  const server = infusionServer({ permissions: NURSE, appointments: receptionDay().filter((item) => item.id !== 3) })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new?treatment=99`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await page.getByText(/العلاج الذي فُتح منه النموذج لم يعد متاحاً/).waitFor()
    assert.equal(await group(page, 'علاج Rituximab').locator('input:checked').count(), 0, 'the other current Rituximab is not chosen')
    await save(page).click()
    await page.getByText('اختر علاج Rituximab الذي تتبعه الجلسة.').first().waitFor()
    assert.equal(calls.createInfusion, 0, 'nothing sent without an explicit treatment')
    await group(page, 'علاج Rituximab').locator('input').first().check()
    await save(page).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    assert.equal(requestsTo(calls, 'createInfusion')[0].json.treatment_id, 40)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('uncertain save: the form locks, the same attempt is resent once and the saved session is returned, not duplicated', async () => {
  const server = infusionServer({ appointments: receptionDay().filter((item) => item.id !== 3) })
  server.state.createPlan.push('saved-abort')
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await label(page, 'ملاحظات الجلسة').fill('محاولة اصطناعية')
    await save(page).click()
    await page.getByText('حفظ الجلسة غير مؤكد.').waitFor()
    assert.equal(await save(page).isDisabled(), true)
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.waitForURL(new RegExp('/infusions/80$'))
    await page.getByText('تبيّن أن الجلسة حُفظت في المحاولة السابقة، فلم تُحفظ مرة ثانية.').waitFor()
    const sent = requestsTo(calls, 'createInfusion')
    assert.equal(sent.length, 2)
    assert.equal(sent[0].headers['idempotency-key'], sent[1].headers['idempotency-key'])
    assert.equal(sent[0].body, sent[1].body)
    assert.equal(server.state.rows.size, 2)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('422 from the server lands on the field that was sent: a lab row, the date; the rest of the form stays', async () => {
  const server = infusionServer({ appointments: receptionDay().filter((item) => item.id !== 3) })
  server.state.createPlan.push({ status: 422, json: { message: 'خطأ', errors: { 'lab_results.1.value': ['ANC لا يمكن أن يتجاوز الكريات البيض (WBC). تأكد من الوحدة: ×10³/µL.'] } } })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/new`)
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await label(page, 'ALC').fill('1')
    await label(page, 'ANC').fill('2')
    await label(page, 'ملاحظات الجلسة').fill('تبقى')
    await save(page).click()
    await page.getByText(/ANC لا يمكن أن يتجاوز الكريات البيض/).waitFor()
    assert.equal(await label(page, 'ANC').getAttribute('aria-invalid'), 'true')
    assert.equal(await label(page, 'ملاحظات الجلسة').inputValue(), 'تبقى')
    // تحقق محلي قبل الإرسال: الوحدة الخاطئة لا تُرسل
    await label(page, 'WBC').fill('4500')
    await save(page).click()
    await page.getByText('قيمة WBC كبيرة جداً. تأكد أنها بوحدة ×10³/µL.').waitFor()
    assert.equal(calls.createInfusion, 1)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── التعديل ───────────── */

test('edit: a notes-only change sends every other value exactly as saved, with the revision and no appointment', async () => {
  const server = infusionServer()
  const original = server.state.rows.get(70)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70/edit`)
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    assert.equal(await save(page, 'حفظ التعديلات').isDisabled(), true, 'nothing to save yet')
    await label(page, 'ملاحظات الجلسة').fill('ملاحظة معدّلة')
    await save(page, 'حفظ التعديلات').click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions/70`)
    await page.getByText('حُفظت تعديلات الجلسة.').waitFor()
    const body = requestsTo(calls, 'updateInfusion')[0].json
    assert.equal(body.revision, original.revision)
    assert.equal('appointment_id' in body, false)
    assert.equal(body.notes, 'ملاحظة معدّلة')
    assert.equal(body.cycle_number, 3)
    assert.equal(body.disease_activity_since_last, false)
    assert.equal(body.recent_infection, null)
    assert.deepEqual(body.premedications, [{ premedication: 'steroid', details: '100 mg' }])
    assert.deepEqual(body.lab_results, [{ code: 'WBC', value: 5 }, { code: 'ALC', value: 0 }, { code: 'ANC', value: 3 }])
    assert.equal(body.assessment.edss, 3)
    assert.equal(body.assessment.t25fw_unable, false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit conflict 409: nothing saved, changes reviewed by logical unit, conflicting dose resolved explicitly, then saved on the latest revision', async () => {
  const server = infusionServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70/edit`)
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    await choose(page, 'الجرعة', '500 mg')
    await label(page, 'ملاحظات الجلسة').fill('تعديلي')
    server.change(70, { dose_mg: 1000, cycle_number: 4, next_dose_decision: 'postpone' })
    await save(page, 'حفظ التعديلات').click()
    const review = page.locator('section[aria-labelledby="conflict-title"]')
    await review.getByText('عُدّلت هذه الجلسة من محطة أخرى بعد أن فتحتها، فلم يُحفظ شيء من تعديلاتك.').waitFor()
    await review.getByText(/قرار الجرعة القادمة وسببه وموعده: تأجيل/).waitFor()
    const dose = review.locator('fieldset').filter({ hasText: 'الدورة والجرعة والتوقيت' })
    assert.equal(await review.getByRole('button', { name: 'إبقاء تعديلاتي على النسخة الأحدث' }).isDisabled(), true)
    await dose.getByText('تعديلك').click()
    await review.getByRole('button', { name: 'إبقاء تعديلاتي على النسخة الأحدث' }).click()
    await save(page, 'حفظ التعديلات').click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions/70`)
    const sent = requestsTo(calls, 'updateInfusion')
    assert.equal(sent.length, 2)
    const body = sent[1].json
    assert.equal(body.dose_mg, 500)
    assert.equal(body.cycle_number, 3, 'cycle travels with my dose unit')
    assert.equal(body.next_dose_decision, 'postpone', 'their decision kept')
    assert.equal(body.notes, 'تعديلي')
    assert.notEqual(body.revision, sent[0].json.revision)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit: the several-day-panels notice follows the version the form works on, only after the user adopts it', async () => {
  const server = infusionServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  const notice = page.getByText(/للجلسة أكثر من تحليل مسجّل في يوم التسريب/)
  const review = page.locator('section[aria-labelledby="conflict-title"]')
  const conflictThenAdopt = async (changes, notes) => {
    await label(page, 'ملاحظات الجلسة').fill(notes)
    server.change(70, changes)
    await save(page, 'حفظ التعديلات').click()
    await review.getByText('عُدّلت هذه الجلسة من محطة أخرى بعد أن فتحتها، فلم يُحفظ شيء من تعديلاتك.').waitFor()
  }
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70/edit`)
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    assert.equal(await notice.count(), 0)
    // من تحليل واحد إلى عدة تحاليل: لا يتغير التنبيه قبل قرار المستخدم
    await conflictThenAdopt({ day_labs_ambiguous: true, lab_results: [], lab_panel_id: null }, 'أولى')
    assert.equal(await notice.count(), 0, 'the latest version is not the form base until adopted')
    await review.getByRole('button', { name: 'اعتماد النسخة الأحدث' }).click()
    await notice.waitFor()
    // ومن عدة تحاليل إلى تحليل واحد
    await conflictThenAdopt({ day_labs_ambiguous: false, lab_results: [{ code: 'WBC', value: 5 }], lab_panel_id: 9 }, 'ثانية')
    assert.equal(await notice.count(), 1, 'still the adopted version until the user decides')
    await review.getByRole('button', { name: 'اعتماد النسخة الأحدث' }).click()
    await eventually(async () => (await notice.count()) === 0, 'the notice follows the adopted single-panel version')
    assert.equal(await label(page, 'WBC').inputValue(), '5')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit uncertain: verification reads the session (GET) and never resends the PUT', async () => {
  const server = infusionServer()
  server.state.putPlan.push('saved-abort')
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70/edit`)
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    await label(page, 'ملاحظات الجلسة').fill('بعد انقطاع')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حفظ التعديلات غير مؤكد.').waitFor()
    const before = calls.infusion
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions/70`)
    assert.equal(calls.updateInfusion, 1)
    assert.ok(calls.infusion > before)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── الحذف والقائمة والصلاحيات ───────────── */

test('delete: the dialog names the session and its effects, a refused delete explains why, then deletion returns to the list', async () => {
  const next = row(60, { patient: PATIENT, date: addDays(today, 10), type: 'infusion', status: 'scheduled', source_infusion_id: 70 })
  const server = infusionServer({ rows: [saved({ next_appointment: { id: 60, appointment_date: next.appointment_date, appointment_time: null, status: 'scheduled' } })], appointments: [...day(), next] })
  server.state.deletePlan.push({ status: 409, json: { message: 'حاضر.', reason: 'next_appointment_in_progress' } })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70`)
    await page.getByRole('button', { name: 'حذف الجلسة' }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.getByText('هالة اختبار').waitFor()
    await dialog.getByText('MS-0013').waitFor()
    await dialog.getByText(/الدورة 3/).waitFor()
    await dialog.getByText(/يُحذف التقييم العصبي المسجّل مع الجلسة \(EDSS 3.0\)/).waitFor()
    await dialog.getByText(/يُلغى موعد التسريب القادم الذي حجزته/).waitFor()
    await dialog.getByText('تبقى تحاليل يوم الجلسة في سجل التحاليل، ولا تُحذف.').waitFor()
    await dialog.getByRole('button', { name: 'حذف الجلسة' }).click()
    await dialog.getByText(/المريض حاضر الآن لموعد التسريب القادم/).waitFor()
    assert.equal(server.state.rows.size, 1)
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    await page.getByRole('button', { name: 'حذف الجلسة' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: 'حذف الجلسة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/infusions`)
    assert.ok(new URL(requestsTo(calls, 'deleteInfusion').at(-1).url).searchParams.get('revision'))
    assert.equal(server.state.rows.size, 0)
    await page.getByText('لا جلسات تسريب مسجّلة لهذا المريض.').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('list: summary with the booked next appointment, local filters without refetch, no results, mobile cards, error and retry; one request each', async () => {
  const second = saved({ id: 71, infusion_date: addDays(today, -30), cycle_number: 4, dose_mg: 500, had_reaction: true, reaction_severity: 'mild', next_dose_decision: null, assessment: null, revision: stamp() })
  const booked = row(61, { patient: PATIENT, date: addDays(today, 40), time: '08:00', type: 'infusion', status: 'scheduled' })
  // لا موعد تسريب مفتوح اليوم هنا: الموعد القادم المحجوز هو وحده المعروض (موعد اليوم المفتوح، إن وُجد، يُعرض لأنه الأقرب)
  const server = infusionServer({ rows: [saved(), second], appointments: [...day().filter((item) => item.appointment_type !== 'infusion'), booked] })
  let failNext = true
  const api = { ...server.api, infusions: (route, count) => (failNext ? { status: 500, json: { message: 'تعذّر.' } } : server.api.infusions(route, count)) }
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions`)
    await page.getByText(/تعذّر تحميل جلسات التسريب/).waitFor()
    failNext = false
    await page.getByRole('button', { name: /إعادة المحاولة/ }).first().click()
    const summary = page.getByLabel('ملخص جلسات التسريب')
    await summary.waitFor()
    const loaded = calls.infusions
    const text = (await summary.innerText()).replace(/\s+/g, ' ')
    assert.match(text, /عدد الجلسات 2/)
    assert.match(text, /آخر دورة 4/)
    assert.match(text, /آخر جرعة 500 mg/)
    assert.match(text, /08:00/)
    const table = page.getByRole('table')
    assert.equal(await table.locator('tbody tr').count(), 2)
    await page.locator('label').filter({ hasText: /^الجرعة/ }).locator('select').selectOption('500')
    assert.equal(await table.locator('tbody tr').count(), 1)
    await page.locator('label').filter({ hasText: 'تفاعل' }).locator('select').selectOption('false')
    await page.getByText('لا جلسات تطابق الفلاتر المختارة.').waitFor()
    await page.getByRole('button', { name: 'إزالة الفلاتر' }).click()
    await page.locator('label').filter({ hasText: 'القرار' }).locator('select').selectOption('none')
    assert.equal(await table.locator('tbody tr').count(), 1)
    assert.equal(calls.infusions, loaded, 'filters never refetch')
    assert.equal(calls.infusion, 0, 'no request per session')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('list', { name: 'سجل جلسات التسريب' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await noPatientDataStored(page)
    assert.deepEqual(errors.filter((message) => !/500/.test(message)), [])
  } finally {
    await context.close()
  }
})

test('permissions: a researcher reads only; a nurse records and edits but cannot delete; 403 hides the list', async () => {
  for (const [permissions, expected] of [
    [RESEARCHER, { add: 0, edit: 0, del: 0 }],
    [NURSE, { add: 1, edit: 1, del: 0 }],
  ]) {
    const server = infusionServer({ permissions })
    const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
    try {
      await page.goto(`${base}/patients/${PATIENT}/infusions`)
      await page.getByLabel('ملخص جلسات التسريب').waitFor()
      assert.equal(await page.getByRole('link', { name: 'تسجيل تسريبة' }).count(), expected.add)
      await page.goto(`${base}/patients/${PATIENT}/infusions/70`)
      await page.getByRole('heading', { name: 'بيانات الجلسة' }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'تعديل الجلسة' }).count(), expected.edit)
      assert.equal(await page.getByRole('button', { name: 'حذف الجلسة' }).count(), expected.del)
      if (permissions === RESEARCHER) {
        const before = calls.appointments
        await page.goto(`${base}/reception`)
        await eventually(() => calls.appointments > before, 'reception loads today')
        await page.waitForLoadState('networkidle')
        assert.equal(await page.getByRole('link', { name: 'تسجيل تسريبة' }).count(), 0)
      }
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const server = infusionServer()
  const { context, page } = await pageFor({ reducedMotion: 'reduce', api: { ...server.api, infusions: () => ({ status: 403, json: { message: 'ممنوع' } }) } })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions`)
    await page.getByText('لا تملك صلاحية الاطلاع على جلسات تسريب هذا المريض.').waitFor()
  } finally {
    await context.close()
  }
})

test('responsive: list, form with every conditional field open, details and the delete dialog at 1440, 1280, 768 and 390 px', async () => {
  const server = infusionServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  // مغادرة النموذج المعدَّل بإعادة تحميل الصفحة: تأكيد المتصفح يُقبل
  page.on('dialog', (dialog) => void dialog.accept())
  try {
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${base}/patients/${PATIENT}/infusions/70/edit`)
      await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
      await choose(page, 'توقيت الجلسة', 'متأخر')
      await choose(page, 'اكتملت الجرعة', 'لا')
      await choose(page, 'حدث تفاعل أثناء التسريب', 'نعم')
      await choose(page, 'أُوقف التسريب', 'نعم')
      await choose(page, 'نوع التفاعل', 'آخر')
      await choose(page, 'آثار بعد التسريب', 'نعم')
      await choose(page, 'قرار الجرعة القادمة', 'تأجيل')
      await checkLayout(page, `form ${width}`)
      await page.goto(`${base}/patients/${PATIENT}/infusions/70`)
      await page.getByRole('heading', { name: 'بيانات الجلسة' }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `details ${width}`)
      await page.getByRole('button', { name: 'حذف الجلسة' }).click()
      const dialog = page.locator('dialog[open]')
      await dialog.waitFor()
      const box = await dialog.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `delete dialog inside the screen at ${width}`)
      await dialog.getByRole('button', { name: 'إلغاء' }).click()
      await page.goto(`${base}/patients/${PATIENT}/infusions`)
      await page.getByLabel('ملخص جلسات التسريب').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `list ${width}`)
    }
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── حي ───────────── */

test('live infusion: reception → full session in one click as a nurse, verified by GET, then a notes edit from the UI', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const { TEST_EMAIL: email, TEST_PASSWORD: password, LIVE_PATIENT: patientId } = process.env
  assert.ok(email && password && patientId, 'TEST_EMAIL, TEST_PASSWORD and LIVE_PATIENT are required')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)
    await page.goto(`${base}/reception`)
    await page.getByRole('link', { name: 'تسجيل تسريبة' }).click()
    await page.waitForURL(new RegExp(`/patients/${patientId}/infusions/new\\?appointment=\\d+$`))
    await page.getByRole('heading', { name: 'تسجيل جلسة تسريب' }).waitFor()
    await fillFullSession(page)
    const posted = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/patients\/\d+\/infusions$/.test(new URL(response.url()).pathname))
    await save(page).click()
    const response = await posted
    assert.equal(response.status(), 201)
    const { data } = await response.json()
    await page.waitForURL(new RegExp(`/patients/${patientId}/infusions/${data.id}$`))
    await page.getByText('حُفظت جلسة التسريب، واكتمل موعدها.').waitFor()
    // التحقق بـ GET من الخادم الحقيقي
    const fetched = await page.evaluate(async (url) => (await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' })).json(), `${base}/api/patients/${patientId}/infusions/${data.id}`)
    const saved = fetched.data
    assert.equal(saved.dose_mg, 1000)
    assert.equal(saved.assessment.edss, 3.5)
    assert.equal(saved.appointment.status, 'completed')
    assert.equal(saved.next_appointment.appointment_date, addDays(today, 180))
    assert.deepEqual(saved.lab_results.map((lab) => [lab.code, Number(lab.value)]), [['WBC', 5.2], ['ANC', 3], ['ALC', 0]])
    assert.deepEqual(saved.reactions.map((item) => item.reaction), ['other'])
    assert.deepEqual(saved.actions.map((item) => item.action), ['slow_rate'])
    const day = await page.evaluate(async (url) => (await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' })).json(), `${base}/api/appointments?patient_id=${patientId}&from=${today}&to=${today}`)
    assert.equal(day.data.find((item) => item.appointment_type === 'follow_up').status, 'waiting', 'the same-day follow-up is untouched')
    // تعديل الملاحظات من الواجهة
    await page.getByRole('link', { name: 'تعديل الجلسة' }).click()
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    await label(page, 'ملاحظات الجلسة').fill('ملاحظة معدّلة حية')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حُفظت تعديلات الجلسة.').waitFor()
    const after = (await page.evaluate(async (url) => (await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' })).json(), `${base}/api/patients/${patientId}/infusions/${data.id}`)).data
    assert.equal(after.notes, 'ملاحظة معدّلة حية')
    assert.equal(after.dose_mg, 1000)
    assert.equal(after.assessment.edss, 3.5)
    assert.equal(after.next_appointment.appointment_date, addDays(today, 180))
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
