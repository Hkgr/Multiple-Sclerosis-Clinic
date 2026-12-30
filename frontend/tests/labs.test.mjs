// التحاليل المخبرية (Phase 5C). خادم مُحاكى بقواعد LabPanelController وLabPanelRequest وIdempotency:
// الإنشاء بمفتاح محاولة يعيد التحليل نفسه، والتعديل والحذف ببصمة التحليل، وتغيّره يُرفض 409 lab_changed دون كتابة. كل البيانات اصطناعية.
// اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1 (بحساب مدير اصطناعي ومريض وجلسة اصطناعيين).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, fixtures, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'
import { addDays, today } from './appointment-server.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const VIEWER = ['patients.view', 'reports.view']
const PATIENT = 21
const GROUPS = { WBC: 'blood', HB: 'blood', PLT: 'blood', ANC: 'blood', ALC: 'blood', IGG: 'blood', ALT: 'organs', AST: 'organs', CREATININE: 'organs', VIT_D: 'organs', VIT_B12: 'organs', TSH: 'organs' }
const MAX = { WBC: 1000, ANC: 1000, ALC: 1000, HB: 30, PLT: 5000, IGG: 150, CREATININE: 40 }
/** تعريفات التحاليل كما في reference_data وLookupController (21 صفاً: 20 للإدخال، وIgG الكلي موقوف بقرار المشفى، وفيتامين D يقبل «لم يُجرَ») */
const LAB_TESTS = [
  ['WBC', 'الكريات البيض', 'WBC', '×10³/µL', 1], ['HB', 'الخضاب', 'Hemoglobin', 'g/dL', 2], ['PLT', 'الصفيحات', 'Platelets', '×10³/µL', 3],
  ['ANC', 'العدلات', 'Absolute neutrophil count', '×10³/µL', 4], ['ALC', 'اللمفاويات', 'Absolute lymphocyte count', '×10³/µL', 5], ['IGG', 'الغلوبولين المناعي IgG', 'Immunoglobulin G', 'g/L', 6],
  ['ALT', 'ناقلة الأمين ALT', 'ALT', 'U/L', 10], ['AST', 'ناقلة الأمين AST', 'AST', 'U/L', 11], ['CREATININE', 'الكرياتينين', 'Creatinine', 'mg/dL', 12],
  ['VIT_D', 'فيتامين D', 'Vitamin D 25-OH', 'ng/mL', 13], ['VIT_B12', 'فيتامين B12', 'Vitamin B12', 'pg/mL', 14], ['TSH', 'الهرمون المنبه للدرق', 'TSH', 'mIU/L', 15],
  ['HBSAG', 'المستضد السطحي لالتهاب الكبد B', 'HBsAg', null, 16], ['ANTI_HBC', 'أضداد لب التهاب الكبد B', 'Anti-HBc', null, 17], ['ANTI_HBS', 'أضداد سطح التهاب الكبد B', 'Anti-HBs', null, 18],
  ['HIV', 'فيروس نقص المناعة', 'HIV', null, 19], ['HCV', 'التهاب الكبد C', 'HCV', null, 20], ['TB_QUANTIFERON', 'فحص السل - كوانتيفيرون', 'TB - QuantiFERON', null, 21],
  ['TB_TUBERCULIN', 'فحص السل - توبركولين', 'TB - tuberculin test', null, 22], ['TB_CHEST_XRAY', 'فحص السل - صورة الصدر', 'TB - chest X-ray', null, 23], ['VZV_IGG', 'أضداد الحماق', 'VZV IgG', null, 24],
].map(([code, name_ar, name_en, unit, sort_order], index) => ({
  id: index + 1, code, name_ar, name_en, unit, sort_order, result_type: unit ? 'numeric' : 'qualitative', max: unit ? (MAX[code] ?? 100000) : null, group: GROUPS[code] ?? 'infection',
  retired: code === 'IGG', allows_not_done: code === 'VIT_D',
}))
const ORDER = Object.fromEntries(LAB_TESTS.map((item) => [item.code, item.sort_order]))

let revisions = 0
const stamp = () => String(++revisions).padStart(64, '0')

const TREATMENTS = [treatmentRecord({ id: 40, medication_id: 15, medication_name: 'Ocrelizumab', line_number: 2, start_date: addDays(today, -60), is_current: true })]
const INFUSIONS = [{ id: 70, treatment_id: 40, infusion_date: addDays(today, -10), cycle_number: 2, dose_mg: 600, timing: null, delay_days: null, dose_completed: true, had_reaction: false, reaction_severity: null, next_dose_decision: null, edss: null }]

/** تحليل كما يعيده LabPanelResource */
function panel(overrides = {}) {
  return {
    id: 401, panel_date: addDays(today, -30), context: 'pre_treatment', treatment_id: 40, infusion_id: null,
    recent_infection: true, recent_infection_details: 'التهاب اصطناعي', other_tests: 'IgA اصطناعي', interpretation: null,
    results: [{ code: 'WBC', value: 5.2 }, { code: 'HB', value: 0 }, { code: 'ALC', value: 1.125 }, { code: 'HIV', value: 'not_done' }],
    treatment: { id: 40, medication_name: 'Ocrelizumab', line_number: 2, start_date: addDays(today, -60), is_current: true, deleted: false },
    infusion: null, created_at: null, updated_at: null, revision: stamp(),
    ...overrides,
  }
}

const linked = (overrides = {}) =>
  panel({
    id: 402, panel_date: addDays(today, -10), context: 'infusion', treatment_id: null, infusion_id: 70, treatment: null, recent_infection: null, recent_infection_details: null, other_tests: null,
    infusion: { id: 70, infusion_date: addDays(today, -10), cycle_number: 2, deleted: false }, results: [{ code: 'WBC', value: 4 }, { code: 'ALC', value: 0.9 }], ...overrides,
  })

/** خادم التحاليل: الإنشاء بمفتاح محاولة، والتعديل والحذف بالبصمة، وخطط للأعطال (abort، رموز حالة، حفظ ثم انقطاع) */
function labServer({ permissions = ADMIN, rows = [panel(), linked()], alerts = [], labsStatus = 200 } = {}) {
  const state = { rows: new Map(rows.map((item) => [item.id, item])), keys: new Map(), nextId: 500, createPlan: [], putPlan: [], deletePlan: [] }
  const idOf = (route) => Number(new URL(route.request().url()).pathname.split('/').pop())
  const fromBody = (id, body) => {
    const { revision: _revision, ...fields } = body
    const treatment = TREATMENTS.find((item) => item.id === body.treatment_id)
    const infusion = INFUSIONS.find((item) => item.id === body.infusion_id)
    return {
      ...fields, id,
      results: [...body.results].sort((a, b) => ORDER[a.code] - ORDER[b.code]),
      treatment: treatment ? { id: treatment.id, medication_name: treatment.medication_name, line_number: treatment.line_number, start_date: treatment.start_date, is_current: true, deleted: false } : null,
      infusion: infusion ? { id: infusion.id, infusion_date: infusion.infusion_date, cycle_number: infusion.cycle_number, deleted: false } : null,
      created_at: null, updated_at: null, revision: stamp(),
    }
  }
  const listed = () => [...state.rows.values()].sort((a, b) => b.panel_date.localeCompare(a.panel_date) || b.id - a.id).map(({ revision: _revision, ...row }) => row)
  return {
    state,
    api: {
      user: signedIn(permissions),
      lookups: () => ({ status: 200, json: { data: { ...fixtures.lookups.data, lab_tests: LAB_TESTS } } }),
      patient: () => ({ status: 200, json: { data: patientRecord({ id: PATIENT, code: 'MS-0021', full_name: 'سلمى اختبار' }) } }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      alerts: () => ({ status: 200, json: { data: alerts, meta: { total: alerts.length } } }),
      treatments: () => ({ status: 200, json: { data: TREATMENTS } }),
      treatment: (route) => (idOf(route) === 40 ? { status: 200, json: { data: TREATMENTS[0] } } : { status: 404, json: {} }),
      infusions: () => ({ status: 200, json: { data: INFUSIONS } }),
      labs: () => (labsStatus === 200 ? { status: 200, json: { data: listed() } } : { status: labsStatus, json: { message: 'غير مسموح.' } }),
      lab: (route) => {
        const found = state.rows.get(idOf(route))
        return found ? { status: 200, json: { data: found } } : { status: 404, json: {} }
      },
      createLab: (route) => {
        const key = route.request().headers()['idempotency-key']
        if (state.keys.has(key)) return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: state.rows.get(state.keys.get(key)) } }
        const planned = state.createPlan.shift()
        if (planned === 'abort') return 'abort'
        if (planned && typeof planned === 'object') return planned
        const created = fromBody(state.nextId++, route.request().postDataJSON())
        state.rows.set(created.id, created)
        state.keys.set(key, created.id)
        if (planned === 'saved-abort') return 'abort'
        return { status: 201, json: { data: created } }
      },
      updateLab: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        const body = route.request().postDataJSON()
        if (body.revision !== current.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'lab_changed' } }
        const planned = state.putPlan.shift()
        if (planned === 'abort') return 'abort'
        if (planned && typeof planned === 'object') return planned
        const updated = fromBody(current.id, body)
        state.rows.set(updated.id, updated)
        if (planned === 'saved-abort') return 'abort'
        return { status: 200, json: { data: updated } }
      },
      deleteLab: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== current.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'lab_changed' } }
        const planned = state.deletePlan.shift()
        if (planned === 'abort') return 'abort'
        state.rows.delete(current.id)
        if (planned === 'saved-abort') return 'abort'
        return { status: 204 }
      },
    },
    /** «محطة أخرى» (أو نموذج جلسة التسريب) تعدّل التحليل */
    change: (id, values) => state.rows.set(id, { ...state.rows.get(id), ...values, revision: stamp() }),
  }
}

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const label = (scope, text) => scope.getByLabel(new RegExp(`^${escape(text)}\\s*\\*?$`))
const result = (page, code) => page.getByLabel(new RegExp(`\\(${code}\\)$`))
const group = (page, text) => page.locator('fieldset').filter({ has: page.locator('legend').filter({ hasText: new RegExp(`^${escape(text)}\\s*\\*?$`) }) }).last()
const choose = (page, legend, option) => group(page, legend).getByText(option, { exact: true }).click()
const save = (page, name = 'حفظ التحليل') => page.getByRole('button', { name })
const results = (body) => body.results.map((row) => [row.code, row.value])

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
  assert.equal(/اختبار|اصطناعي|WBC|not_done|00012345678/.test(stored), false, 'no patient or lab data in browser storage')
  assert.equal(/00012345678|%D9|سلمى/.test(page.url()), false, 'no name or national ID in the URL')
}

async function openForm(page, path = 'labs/new') {
  await page.goto(`${base}/patients/${PATIENT}/${path}`)
  await page.getByRole('heading', { level: 1, name: path.endsWith('edit') ? 'تعديل تحليل' : 'إضافة تحليل' }).waitFor()
}

/* ───────────── المسار الطبيعي ───────────── */

test('add from the tab: numbers with zero, decimals and Arabic digits, qualitative values and not_done; empty never sent; double click sends one request', async () => {
  const server = labServer({ rows: [] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs`)
    await page.getByText('لا تحاليل مسجّلة لهذا المريض.').waitFor()
    await page.getByRole('link', { name: 'إضافة تحليل', exact: true }).click()
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    // 20 تحليلاً للإدخال من القوائم، بأنواعها (IgG الكلي موقوف فلا حقل له)
    for (const item of LAB_TESTS.filter((test) => !test.retired)) await result(page, item.code).waitFor()
    assert.equal(await page.locator('input[name^="results."]').count(), 11)
    assert.equal(await page.locator('select[name^="results."]').count(), 9)
    await label(page, 'السياق').selectOption('routine')
    await result(page, 'WBC').fill('٥٫٢')
    await result(page, 'HB').fill('0')
    await result(page, 'ALC').fill('1.125')
    await result(page, 'HIV').selectOption('not_done')
    await result(page, 'HBSAG').selectOption('negative')
    await choose(page, 'عدوى حديثة', 'لا')
    await save(page).dblclick()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/500$`))
    await page.getByText('حُفظ التحليل.').waitFor()
    const posts = requestsTo(calls, 'createLab')
    assert.equal(posts.length, 1, 'one request for a double click')
    assert.ok(posts[0].headers['idempotency-key'])
    assert.deepEqual(results(posts[0].json), [['WBC', 5.2], ['HB', 0], ['ALC', 1.125], ['HBSAG', 'negative'], ['HIV', 'not_done']])
    assert.deepEqual([posts[0].json.recent_infection, posts[0].json.treatment_id, posts[0].json.infusion_id, posts[0].json.interpretation], [false, null, null, null])
    // التفاصيل: القيمة بوحدتها، و«لم يُجرَ» نصاً، والصفر صفر
    await page.getByText('5.2 ×10³/µL').waitFor()
    await page.getByText('لم يُجرَ').waitFor()
    await page.getByText('0 g/dL').waitFor()
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit: an interpretation-only change sends every saved value unchanged (zero, not_done, infection, link) with the revision', async () => {
  const server = labServer()
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    const before = server.state.rows.get(401)
    await openForm(page, 'labs/401/edit')
    assert.equal(await result(page, 'HB').inputValue(), '0')
    await label(page, 'التفسير والمراجعة').fill('تفسير الطبيب الاصطناعي')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حُفظت تعديلات التحليل.').waitFor()
    const [put] = requestsTo(calls, 'updateLab')
    assert.deepEqual(put.json, {
      panel_date: before.panel_date, context: 'pre_treatment', treatment_id: 40, infusion_id: null, recent_infection: true, recent_infection_details: 'التهاب اصطناعي',
      other_tests: 'IgA اصطناعي', interpretation: 'تفسير الطبيب الاصطناعي', results: before.results, revision: before.revision,
    })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('links: from a treatment the link is preselected; a context change clears it only after confirmation; an unavailable treatment is never replaced', async () => {
  const server = labServer({ rows: [] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  page.on('dialog', (dialog) => void dialog.accept())
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/40`)
    await page.getByRole('link', { name: 'إضافة تحاليل قبل العلاج' }).click()
    await page.waitForURL(new RegExp(`/labs/new\\?treatment=40$`))
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    assert.equal(await label(page, 'السياق').inputValue(), 'pre_treatment')
    assert.equal(await label(page, 'العلاج المرتبط').inputValue(), '40')
    await label(page, 'السياق').selectOption('routine')
    const dialog = page.locator('dialog[open]')
    await dialog.getByText('الربط بالعلاج').waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(await label(page, 'السياق').inputValue(), 'pre_treatment')
    assert.equal(await label(page, 'العلاج المرتبط').inputValue(), '40')
    await label(page, 'السياق').selectOption('routine')
    await page.locator('dialog[open]').getByRole('button', { name: 'نعم، غيّر السياق' }).click()
    assert.equal(await label(page, 'العلاج المرتبط').count(), 0)
    await result(page, 'PLT').fill('250')
    await save(page).click()
    await page.getByText('حُفظ التحليل.').waitFor()
    const [post] = requestsTo(calls, 'createLab')
    assert.deepEqual([post.json.context, post.json.treatment_id, results(post.json)], ['routine', null, [['PLT', 250]]])

    await openForm(page, 'labs/new?treatment=99')
    await page.getByText('العلاج الذي فُتح منه النموذج لم يعد متاحاً').waitFor()
    assert.equal(await label(page, 'العلاج المرتبط').inputValue(), '', 'no other treatment is chosen instead')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── الأخطاء والتعارض والانقطاع ───────────── */

test('validation: an empty record and ANC above WBC are refused before sending; a 422 lands on the test sent at that position', async () => {
  const server = labServer({ rows: [] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openForm(page)
    await label(page, 'السياق').selectOption('routine')
    await label(page, 'التفسير والمراجعة').fill('تفسير وحده')
    await save(page).click()
    await page.getByText('أدخل نتيجة تحليل واحدة على الأقل، أو تحاليل أخرى، أو حالة العدوى الحديثة.').first().waitFor()
    await result(page, 'WBC').fill('2')
    await result(page, 'ANC').fill('2.5')
    await save(page).click()
    await page.getByText('ANC لا يمكن أن يتجاوز الكريات البيض').waitFor()
    assert.equal(await result(page, 'ANC').getAttribute('aria-invalid'), 'true')
    await result(page, 'WBC').fill('-1')
    await save(page).click()
    await page.getByText('قيمة WBC رقم لا يقل عن صفر.').waitFor()
    assert.equal(calls.createLab, 0, 'nothing sent while the form is invalid')
    await result(page, 'WBC').fill('2')
    await result(page, 'ANC').fill('1')
    await result(page, 'HB').fill('12')
    server.state.createPlan.push({ status: 422, json: { message: 'خطأ', errors: { 'results.1.value': ['قيمة Hemoglobin كبيرة جداً. تأكد أنها بوحدة g/dL.'] } } })
    await save(page).click()
    await page.getByText('قيمة Hemoglobin كبيرة جداً. تأكد أنها بوحدة g/dL.').waitFor()
    assert.equal(await result(page, 'HB').getAttribute('aria-invalid'), 'true', 'results.1 is HB in the body that was sent')
    assert.equal(await result(page, 'WBC').inputValue(), '2', 'the rest of the form stays')
    assert.equal(await page.getByText(/results\.\d|SQL|Exception/).count(), 0, 'no raw keys or technical text')
    assert.deepEqual(errors.filter((text) => !/422/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('edit conflict 409: nothing saved, changes reviewed by test, the same test chosen explicitly, their new result kept, saved on the latest revision', async () => {
  const server = labServer()
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openForm(page, 'labs/401/edit')
    await result(page, 'WBC').fill('6')
    await label(page, 'التفسير والمراجعة').fill('تفسيري')
    // من جلسة التسريب أو محطة أخرى: WBC آخر وALC جديد
    server.change(401, { results: [{ code: 'WBC', value: 7 }, { code: 'HB', value: 0 }, { code: 'PLT', value: 300 }, { code: 'ALC', value: 1.125 }, { code: 'HIV', value: 'not_done' }] })
    await save(page, 'حفظ التعديلات').click()
    const review = page.locator('section[aria-labelledby="conflict-title"]')
    await review.waitFor()
    await review.getByText('الصفيحات (PLT): 300 ×10³/µL').waitFor()
    const keep = review.getByRole('button', { name: 'إبقاء تعديلاتي على النسخة الأحدث' })
    assert.equal(await keep.isDisabled(), true, 'a conflict needs an explicit choice')
    await review.locator('fieldset').filter({ hasText: 'الكريات البيض (WBC)' }).getByText('تعديلك').click()
    await keep.click()
    assert.equal(await result(page, 'WBC').inputValue(), '6')
    assert.equal(await result(page, 'PLT').inputValue(), '300')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حُفظت تعديلات التحليل.').waitFor()
    const puts = requestsTo(calls, 'updateLab')
    assert.equal(puts.length, 2)
    assert.notEqual(puts[1].json.revision, puts[0].json.revision)
    assert.deepEqual(results(puts[1].json), [['WBC', 6], ['HB', 0], ['PLT', 300], ['ALC', 1.125], ['HIV', 'not_done']])
    assert.equal(puts[1].json.interpretation, 'تفسيري')
    assert.deepEqual(errors.filter((text) => !/409/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('uncertain: a create is resent with the same key and body and returns the saved lab; an edit is verified by GET and never resent', async () => {
  const server = labServer()
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openForm(page)
    await label(page, 'السياق').selectOption('other')
    await result(page, 'TSH').fill('2.5')
    server.state.createPlan.push('saved-abort')
    await save(page).click()
    await page.getByText('حفظ التحليل غير مؤكد.').waitFor()
    assert.equal(await result(page, 'TSH').isDisabled(), true, 'the form locks')
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('تبيّن أن التحليل حُفظ في المحاولة السابقة، فلم يُحفظ مرة ثانية.').waitFor()
    const posts = requestsTo(calls, 'createLab')
    assert.equal(posts.length, 2)
    assert.equal(posts[1].headers['idempotency-key'], posts[0].headers['idempotency-key'])
    assert.equal(posts[1].body, posts[0].body)
    assert.equal(server.state.rows.size, 3, 'saved once')

    await openForm(page, 'labs/401/edit')
    await result(page, 'TSH').fill('3')
    server.state.putPlan.push('saved-abort')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حفظ التعديلات غير مؤكد.').waitFor()
    const gets = calls.lab
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByText('حُفظت تعديلات التحليل.').waitFor()
    assert.equal(requestsTo(calls, 'updateLab').length, 1, 'never resent')
    assert.ok(calls.lab > gets, 'verified by GET')
    assert.deepEqual(errors.filter((text) => !/Failed|ERR_/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('delete: the dialog names patient, date, context and effects; an uncertain delete is verified by GET only and stays with its lab; same revision allows a new explicit delete; 404 means deleted', async () => {
  const server = labServer()
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    const revision = server.state.rows.get(402).revision
    await page.goto(`${base}/patients/${PATIENT}/labs/402`)
    await page.getByRole('heading', { name: 'بيانات التحليل' }).waitFor()
    await page.getByRole('button', { name: 'حذف التحليل' }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.getByText('سلمى اختبار').waitFor()
    await dialog.getByText('MS-0021').waitFor()
    await dialog.getByText(/جلسة التسريب المرتبطة .* تبقى كما هي/).waitFor()
    assert.equal(await dialog.getByText('00012345678').count(), 0, 'no national ID')
    // انقطاع قبل الحذف: غير مؤكد
    server.state.deletePlan.push('abort')
    await dialog.getByRole('button', { name: 'حذف التحليل' }).click()
    await dialog.getByText('لم يصل رد مؤكد من الخادم، وقد يكون التحليل حُذف.').waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    // تحليل آخر (تنقّل داخل التطبيق، فالمحاولة في ذاكرة الصفحة): لا محاولة معلّقة له
    await page.getByRole('link', { name: 'السابق', exact: true }).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/401$`))
    await page.getByRole('button', { name: 'حذف التحليل' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: 'حذف التحليل' }).waitFor()
    await page.locator('dialog[open]').getByRole('button', { name: 'إلغاء' }).click()
    // الرجوع: المحاولة ما زالت غير مؤكدة، والتحقق بـ GET يجد النسخة نفسها فيسمح بحذف صريح جديد
    await page.getByRole('link', { name: 'التالي', exact: true }).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/402$`))
    await page.getByRole('button', { name: 'حذف التحليل' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.locator('dialog[open]').getByText('لم يُحذف التحليل: تبيّن بعد التحقق أنه ما زال كما هو.').waitFor()
    assert.equal(requestsTo(calls, 'deleteLab').length, 1, 'verification never deletes')
    // حذف صريح جديد: يُحذف ثم ينقطع الرد، والتحقق يجد 404 = حُذف
    server.state.deletePlan.push('saved-abort')
    await page.locator('dialog[open]').getByRole('button', { name: 'حذف التحليل' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs$`))
    await page.getByText('تبيّن بعد التحقق أن التحليل حُذف.').waitFor()
    const deletes = requestsTo(calls, 'deleteLab')
    assert.equal(deletes.length, 2, 'one DELETE per explicit confirmation')
    assert.deepEqual(deletes.map((request) => request.url.searchParams.get('revision')), [revision, revision])
    assert.deepEqual(errors.filter((text) => !/Failed|ERR_|404/.test(text)), [])
  } finally {
    await context.close()
  }
})

/* ───────────── العروض ───────────── */

test('views: latest cards with their own dates, timeline and chart with same-day panels, keyboard and open-details, compare; view kept in the URL', async () => {
  const rows = [
    panel({ id: 410, panel_date: addDays(today, -90), context: 'routine', treatment_id: null, treatment: null, results: [{ code: 'WBC', value: 5 }, { code: 'HIV', value: 'negative' }] }),
    panel({ id: 411, panel_date: addDays(today, -20), context: 'routine', treatment_id: null, treatment: null, results: [{ code: 'WBC', value: 6.2 }, { code: 'HIV', value: 'positive' }] }),
    panel({ id: 412, panel_date: addDays(today, -20), context: 'other', treatment_id: null, treatment: null, results: [{ code: 'WBC', value: 'not_done' }, { code: 'HB', value: 12 }] }),
  ]
  const server = labServer({ rows, alerts: [{ id: 1, level: 'warning', rule: 'lab_limit', message: 'تنبيه تحليل اصطناعي', raised_at: null, lab_panel_id: 411 }] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs`)
    const cards = page.locator('section[aria-labelledby="latest-labs"] li')
    await cards.first().waitFor()
    const wbc = cards.filter({ hasText: 'الكريات البيض' })
    await wbc.getByText('6.2').waitFor()
    await wbc.getByText('السابقة').waitFor()
    await wbc.getByText('+1.2 ×10³/µL').waitFor()
    await cards.filter({ hasText: 'اللمفاويات' }).getByText('لم يُسجَّل').waitFor()
    await page.getByText('تنبيه تحليل اصطناعي').waitFor()
    await page.getByText('1 تنبيه').first().waitFor()
    const loads = calls.labs

    await page.getByRole('tab', { name: 'الجدول الزمني' }).click()
    await page.waitForURL(/\?view=timeline$/)
    const table = page.getByRole('region', { name: 'الجدول الزمني، يمرَّر أفقياً' })
    await table.getByText('1 من 2').first().waitFor()
    await table.getByText('2 من 2').first().waitFor()

    await page.getByRole('tab', { name: 'المخططات' }).click()
    await page.waitForURL(/view=chart/)
    const point = page.locator('svg circle[tabindex="0"]')
    await point.focus()
    await page.getByRole('status').filter({ hasText: 'WBC' }).waitFor()
    await point.press('End')
    await page.getByRole('status').filter({ hasText: '6.2' }).waitFor()
    assert.equal(await page.locator('svg circle[role="img"]').count(), 2, 'not_done is not a point')
    await page.locator('svg circle[tabindex="0"]').press('Enter')
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/411$`))
    await page.getByText('تنبيه تحليل اصطناعي').waitFor()
    assert.equal(calls.labs, loads, 'the views reuse one list request')

    await page.goto(`${base}/patients/${PATIENT}/labs/compare?a=410&b=412`)
    const compare = page.locator('table')
    await compare.waitFor()
    const row = (code) => compare.locator('tbody tr').filter({ hasText: code })
    await row('WBC').getByText('لم يُجرَ').waitFor()
    assert.equal(await row('WBC').locator('td').last().innerText(), '—', 'no difference with not_done')
    await row('HB').getByText('لم يُسجَّل').waitFor()
    await page.goto(`${base}/patients/${PATIENT}/labs/compare?a=410&b=411`)
    await compare.locator('tbody tr').filter({ hasText: 'WBC' }).getByText('+1.2').waitFor()
    await compare.locator('tbody tr').filter({ hasText: 'HIV' }).getByText('تغيّرت').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('infusion details: one linked lab opens or edits directly, several are listed for review, and a lab added for the session warns about same-day labs', async () => {
  const session = (labs) => ({ id: 70, treatment_id: 40, infusion_date: addDays(today, -10), lab_panel_id: labs.length === 1 ? labs[0].id : null, lab_results: [], day_labs_ambiguous: labs.length > 1, linked_labs: labs, revision: stamp() })
  const server = labServer()
  let linkedLabs = [{ id: 402, panel_date: addDays(today, -10) }]
  const api = { ...server.api, infusion: () => ({ status: 200, json: { data: session(linkedLabs) } }) }
  const { context, page, errors } = await pageFor({ api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/infusions/70`)
    const block = page.locator('[aria-labelledby="infusion-labs"]')
    await block.getByRole('link', { name: 'تعديل التحليل' }).waitFor()
    assert.equal(await block.getByRole('link', { name: 'فتح التحليل' }).getAttribute('href'), `/patients/${PATIENT}/labs/402`)
    linkedLabs = [...linkedLabs, { id: 403, panel_date: addDays(today, -10) }]
    await page.reload()
    await block.getByText('2 تحاليل مرتبطة بالجلسة: راجعها كلها، فلا يُختار أحدها تلقائياً.').waitFor()
    assert.equal(await block.getByRole('link', { name: 'تعديل التحليل' }).count(), 0, 'no arbitrary pick')
    await block.getByRole('link', { name: 'إضافة تحليل لهذه الجلسة' }).click()
    await page.waitForURL(new RegExp(`/labs/new\\?infusion=70$`))
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    assert.equal(await label(page, 'السياق').inputValue(), 'infusion')
    assert.equal(await label(page, 'جلسة التسريب المرتبطة').inputValue(), '70')
    assert.equal(await label(page, 'تاريخ التحليل').inputValue(), addDays(today, -10))
    await page.getByText(/لهذه الجلسة تحليل مسجّل مرتبطة بها أو في يومها/).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── جولة التصحيح: قرارات المشفى، والارتباط عند فشل التحميل، ورفض القراءة، والرابط ───────────── */

test('hospital decisions: total IgG has no field for new labs and stays read-only and resent when historic; vitamin D takes a number or not done', async () => {
  const historic = panel({ id: 420, context: 'routine', treatment_id: null, treatment: null, recent_infection: null, recent_infection_details: null, other_tests: null, results: [{ code: 'WBC', value: 5 }, { code: 'IGG', value: 9.5 }] })
  const server = labServer({ rows: [historic] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openForm(page)
    assert.equal(await result(page, 'IGG').count(), 0, 'no total IgG field for a new lab')
    await result(page, 'VZV_IGG').waitFor()
    await label(page, 'السياق').selectOption('routine')
    await result(page, 'VIT_D').fill('0')
    await page.getByLabel('«لم يُجرَ» لـ VIT_D').check()
    assert.equal(await result(page, 'VIT_D').isDisabled(), true)
    await save(page).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/500$`))
    assert.deepEqual(results(requestsTo(calls, 'createLab')[0].json), [['VIT_D', 'not_done']], 'not done, never zero')
    await save(page).waitFor({ state: 'detached' })
    await page.getByText('لم يُجرَ', { exact: true }).waitFor()

    await openForm(page, 'labs/420/edit')
    const igg = page.getByRole('group', { name: /\(IGG\): قيمة تاريخية/ })
    await igg.getByText('9.5 g/L').waitFor()
    assert.equal(await igg.locator('input').count(), 0, 'read-only')
    await page.getByLabel(/^التفسير والمراجعة/).fill('تفسير اصطناعي')
    await save(page, 'حفظ التعديلات').click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/420$`))
    assert.deepEqual(results(requestsTo(calls, 'updateLab')[0].json), [['WBC', 5], ['IGG', 9.5]], 'the historic value is resent as saved')
    await page.getByText(/\(IGG\) · قيمة تاريخية/).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('chart choice stays in page memory: no test name in the URL, and an old link with one is cleaned', async () => {
  const server = labServer()
  const { context, page, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs?view=chart&test=HB`)
    await page.waitForURL(new RegExp(`/labs\\?view=chart$`))
    const choice = page.locator('section[aria-labelledby="lab-chart"] select').first()
    assert.equal(await choice.inputValue(), 'WBC', 'the old test parameter is ignored')
    await choice.selectOption('HB')
    await page.locator('svg circle[role="img"]').first().waitFor()
    assert.equal(new URL(page.url()).search, '?view=chart')
    assert.equal(await choice.locator('option[value="IGG"]').count(), 0, 'no retired test without a historic value')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('link loading: a failed session list blocks saving until a retry, then the session id and its date are sent', async () => {
  const server = labServer()
  let failing = true
  const api = { ...server.api, infusions: () => (failing ? { status: 500, json: { message: 'عطل اصطناعي' } } : { status: 200, json: { data: INFUSIONS } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs/new?infusion=70`)
    await page.getByText(/تعذّر تحميل جلسات التسريب اللازمة لربط التحليل/).waitFor()
    assert.equal(await save(page).count(), 0, 'no form and no save before the session is known')
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    assert.equal(await label(page, 'جلسة التسريب المرتبطة').inputValue(), '70')
    assert.equal(await label(page, 'تاريخ التحليل').inputValue(), addDays(today, -10), 'the session date, not today')
    await result(page, 'WBC').fill('5')
    await save(page).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/500$`))
    const posts = requestsTo(calls, 'createLab')
    assert.equal(posts.length, 1)
    assert.deepEqual([posts[0].json.context, posts[0].json.infusion_id, posts[0].json.panel_date], ['infusion', 70, addDays(today, -10)])
    assert.deepEqual(errors.filter((text) => !/500|Failed/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('link loading: a failed treatment list blocks saving until a retry, then that treatment is sent', async () => {
  const server = labServer()
  let failing = true
  const api = { ...server.api, treatments: () => (failing ? { status: 500, json: { message: 'عطل اصطناعي' } } : { status: 200, json: { data: TREATMENTS } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs/new?treatment=40`)
    await page.getByText(/تعذّر تحميل علاجات المريض اللازمة لربط التحليل/).waitFor()
    assert.equal(await save(page).count(), 0)
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    assert.equal(await label(page, 'العلاج المرتبط').inputValue(), '40')
    await result(page, 'HB').fill('12')
    await save(page).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/500$`))
    const post = requestsTo(calls, 'createLab')[0].json
    assert.deepEqual([post.context, post.treatment_id], ['pre_treatment', 40])
    assert.deepEqual(errors.filter((text) => !/500|Failed/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('link gone or conflicting: no save without an explicit choice, and a link naming both a treatment and a session is refused', async () => {
  const server = labServer()
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs/new?treatment=40&infusion=70`)
    await page.getByText('رابط الإضافة يحدد علاجاً وجلسة تسريب معاً.').waitFor()
    assert.equal(await save(page).count(), 0)

    await page.goto(`${base}/patients/${PATIENT}/labs/new?infusion=99`)
    await page.getByText(/جلسة التسريب التي فُتح منها النموذج لم تعد متاحة/).waitFor()
    await result(page, 'WBC').fill('5')
    await save(page).click()
    await page.getByText(/لا يُحفظ التحليل قبل ذلك/).waitFor()
    await page.waitForTimeout(300)
    assert.equal(requestsTo(calls, 'createLab').length, 0, 'no silent save without the link')
    await page.getByRole('button', { name: 'متابعة دون ربط' }).click()
    await save(page).click()
    await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/500$`))
    const post = requestsTo(calls, 'createLab')[0].json
    assert.deepEqual([post.context, post.infusion_id], ['infusion', null], 'unlinked only after the explicit choice')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('saved link: a failed or refused treatment list keeps the saved, not deleted link with its id and never marks it deleted', async () => {
  for (const status of [500, 403]) {
    const server = labServer()
    const api = { ...server.api, treatments: () => ({ status, json: { message: 'عطل اصطناعي' } }) }
    const { context, page, calls, errors } = await pageFor({ api })
    try {
      await openForm(page, 'labs/401/edit')
      await page.getByText(status === 403 ? /لا تملك صلاحية الاطلاع على علاجات المريض/ : /تعذّر تحميل علاجات المريض/).waitFor()
      const select = label(page, 'العلاج المرتبط')
      assert.equal(await select.inputValue(), '40')
      const options = await select.locator('option').allInnerTexts()
      assert.equal(options.length, 2, `${status}: only the saved link besides «no link»`)
      assert.equal(options.some((text) => /محذوف/.test(text)), false, `${status}: absence from a failed list is not deletion`)
      await page.getByText(/حُذفت من السجل بعد الربط/).waitFor({ state: 'detached' })
      await page.getByLabel(/^التفسير والمراجعة/).fill('تفسير اصطناعي')
      await save(page, 'حفظ التعديلات').click()
      await page.waitForURL(new RegExp(`/patients/${PATIENT}/labs/401$`))
      const put = requestsTo(calls, 'updateLab')[0].json
      assert.deepEqual([put.context, put.treatment_id], ['pre_treatment', 40], `${status}: the saved link and its id are kept`)
      assert.deepEqual(errors.filter((text) => !/500|403|Failed/.test(text)), [])
    } finally {
      await context.close()
    }
  }
})

test('background refresh: retrying a failed list keeps every value already entered', async () => {
  const server = labServer()
  let failing = true
  const api = { ...server.api, treatments: () => (failing ? { status: 500, json: { message: 'عطل اصطناعي' } } : { status: 200, json: { data: TREATMENTS } }) }
  const { context, page, errors } = await pageFor({ api })
  try {
    await openForm(page)
    await label(page, 'السياق').selectOption('routine')
    await result(page, 'WBC').fill('5.5')
    await result(page, 'HIV').selectOption('negative')
    const banner = page.getByText(/تعذّر تحميل علاجات المريض، فلا يمكن اختيار ارتباط جديد بها الآن/)
    await banner.waitFor()
    failing = false
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await banner.waitFor({ state: 'detached' })
    await label(page, 'السياق').selectOption('pre_treatment')
    await label(page, 'العلاج المرتبط').locator('option[value="40"]').waitFor({ state: 'attached' })
    assert.deepEqual([await result(page, 'WBC').inputValue(), await result(page, 'HIV').inputValue()], ['5.5', 'negative'], 'nothing reset')
    assert.deepEqual(errors.filter((text) => !/500|Failed/.test(text)), [])
  } finally {
    await context.close()
  }
})

test('read denied: a background 403 hides the list, the treatment labs and the delete dialog; a 403 while verifying an edit or a delete hides the data', async () => {
  const server = labServer()
  let denied = false
  const deny = (handler) => (route) => (denied ? { status: 403, json: { message: 'غير مسموح.' } } : handler(route))
  const api = { ...server.api, labs: deny(server.api.labs), lab: deny(server.api.lab) }
  const { context, page, calls } = await pageFor({ api })
  try {
    // القائمة محمّلة، ثم 403 في تحديث خلفي (العودة إلى التبويب ونسختها في الذاكرة)
    await page.goto(`${base}/patients/${PATIENT}/labs`)
    await page.getByRole('link', { name: /^تعديل تحليل/ }).first().waitFor()
    await page.getByRole('link', { name: 'نظرة عامة', exact: true }).first().click()
    // التنقل انتقالي: ينتظر حتى يُزال التبويب فعلاً، فالعودة تنشئه من جديد بنسخة الذاكرة وتحديث خلفي
    await page.locator('section[aria-labelledby="latest-labs"]').waitFor({ state: 'detached' })
    denied = true
    await page.getByRole('link', { name: 'التحاليل المخبرية', exact: true }).first().click()
    await page.getByText('لا تملك صلاحية الاطلاع على تحاليل هذا المريض.').waitFor()
    assert.equal(await page.getByRole('link', { name: /^تعديل تحليل/ }).count(), 0)
    assert.equal(await page.locator('section[aria-labelledby="latest-labs"]').count(), 0)

    // تحاليل العلاج محمّلة في الذاكرة، ثم 403
    denied = false
    await page.goto(`${base}/patients/${PATIENT}/treatments/40`)
    const block = page.locator('[aria-labelledby="treatment-labs"]')
    await block.getByText('1 تحليل مرتبط بهذا العلاج.').waitFor()
    await page.getByRole('link', { name: 'العودة إلى العلاجات الدوائية' }).click()
    await block.waitFor({ state: 'detached' })
    denied = true
    await page.goBack()
    await block.getByText('لا تملك صلاحية الاطلاع على تحاليل هذا المريض.').waitFor()
    assert.equal(await block.getByRole('link').count(), 0, 'no record links, dates or add from a cached copy')

    // تحقق التعديل غير المؤكد يلقى 403
    denied = false
    await openForm(page, 'labs/401/edit')
    await result(page, 'TSH').fill('3')
    server.state.putPlan.push('abort')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حفظ التعديلات غير مؤكد.').waitFor()
    denied = true
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByRole('heading', { name: 'لا تملك صلاحية الاطلاع على تحاليل هذا المريض' }).waitFor()
    assert.equal(await save(page, 'حفظ التعديلات').count(), 0)

    // تحقق الحذف غير المؤكد يلقى 403: تُغلق النافذة وتُخفى البيانات
    denied = false
    await page.goto(`${base}/patients/${PATIENT}/labs/402`)
    await page.getByRole('button', { name: 'حذف التحليل' }).click()
    const dialog = page.locator('dialog[open]')
    server.state.deletePlan.push('abort')
    await dialog.getByRole('button', { name: 'حذف التحليل' }).click()
    await dialog.getByText('لم يصل رد مؤكد من الخادم، وقد يكون التحليل حُذف.').waitFor()
    denied = true
    await dialog.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على هذا التحليل.').waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0, 'the dialog closes')
    assert.equal(await page.getByText('5.2').count(), 0, 'no lab values left on screen')
    assert.equal(requestsTo(calls, 'deleteLab').length, 1, 'the verification never deletes')
  } finally {
    await context.close()
  }
})

/* ───────────── الصلاحيات والتجاوب ───────────── */

test('permissions: view-only reads without actions; a nurse adds and edits but cannot delete; 403 on read hides every value', async () => {
  for (const [permissions, actions] of [[VIEWER, { add: 0, edit: 0, del: 0 }], [NURSE, { add: 1, edit: 2, del: 0 }], [ADMIN, { add: 1, edit: 2, del: 2 }]]) {
    const server = labServer({ permissions })
    const { context, page, errors } = await pageFor({ api: server.api })
    try {
      await page.goto(`${base}/patients/${PATIENT}/labs`)
      await page.locator('section[aria-labelledby="latest-labs"]').waitFor()
      assert.equal(await page.getByRole('link', { name: 'إضافة تحليل', exact: true }).count(), actions.add, `add for ${permissions}`)
      assert.equal(await page.getByRole('link', { name: /^تعديل تحليل/ }).count(), actions.edit, `edit for ${permissions}`)
      assert.equal(await page.getByRole('button', { name: /^حذف تحليل/ }).count(), actions.del, `delete for ${permissions}`)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const server = labServer({ labsStatus: 403 })
  const { context, page } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/labs`)
    await page.getByText('لا تملك صلاحية الاطلاع على تحاليل هذا المريض.').waitFor()
    assert.equal(await page.getByText('5.2').count(), 0)
    assert.equal(await page.getByRole('link', { name: 'إضافة تحليل', exact: true }).count(), 0)
  } finally {
    await context.close()
  }
})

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

const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('responsive: list, timeline, chart, form with every section, details and the delete dialog at 1440, 1280, 768 and 390 px', async () => {
  const server = labServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  page.on('dialog', (dialog) => void dialog.accept())
  try {
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const view of ['', '?view=timeline', '?view=chart']) {
        await page.goto(`${base}/patients/${PATIENT}/labs${view}`)
        await page.locator('section[aria-labelledby="latest-labs"]').waitFor()
        if (view === '?view=chart') await page.locator('svg circle[role="img"]').first().waitFor()
        if (view === '?view=timeline') await page.getByRole('region', { name: 'الجدول الزمني، يمرَّر أفقياً' }).waitFor()
        assert.equal(await noOverflow(page), true, `labs${view} ${width}`)
      }
      await openForm(page, 'labs/401/edit')
      await choose(page, 'عدوى حديثة', 'نعم')
      await checkLayout(page, `form ${width}`)
      await page.goto(`${base}/patients/${PATIENT}/labs/401`)
      await page.getByRole('heading', { name: 'بيانات التحليل' }).waitFor()
      assert.equal(await noOverflow(page), true, `details ${width}`)
      await page.getByRole('button', { name: 'حذف التحليل' }).click()
      const dialog = page.locator('dialog[open]')
      await dialog.waitFor()
      const box = await dialog.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1, `delete dialog inside the screen at ${width}`)
      await dialog.getByRole('button', { name: 'إلغاء' }).click()
    }
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── حي ───────────── */

test('live labs: create from the UI, the session CBC edited from labs and from the infusion, a stale edit refused, the summary updated, delete keeps the session', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const { TEST_EMAIL: email, TEST_PASSWORD: password, LIVE_PATIENT: patientId, LIVE_INFUSION: infusionId } = process.env
  assert.ok(email && password && patientId && infusionId, 'TEST_EMAIL, TEST_PASSWORD, LIVE_PATIENT and LIVE_INFUSION are required')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const get = async (path) => (await page.evaluate(async (url) => (await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' })).json(), `${base}/api${path}`)).data
  const wbcOf = (rows) => rows.find((row) => row.code === 'WBC')?.value
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    // 1. إنشاء تحليل من الواجهة والتحقق بـ GET
    await page.goto(`${base}/patients/${patientId}/labs`)
    await page.getByRole('link', { name: 'إضافة تحليل', exact: true }).click()
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    await label(page, 'السياق').selectOption('routine')
    await result(page, 'PLT').fill('251')
    await result(page, 'HB').fill('0')
    await result(page, 'HIV').selectOption('not_done')
    await save(page).click()
    await page.getByText('حُفظ التحليل.').waitFor()
    const createdId = Number(page.url().split('/').pop())
    const created = await get(`/patients/${patientId}/labs/${createdId}`)
    assert.deepEqual(created.results.map((row) => [row.code, row.value]), [['HB', 0], ['PLT', 251], ['HIV', 'not_done']])
    // الملخص يعرض آخر PLT
    const summary = await get(`/patients/${patientId}/summary`)
    assert.equal(Number(summary.labs.find((row) => row.code === 'PLT').value), 251)

    // 2. تحليل الجلسة: تعديل WBC من التحاليل يظهر في الجلسة
    const session = await get(`/patients/${patientId}/infusions/${infusionId}`)
    assert.equal(session.linked_labs.length, 1, 'the synthetic session has exactly one linked panel')
    const panelId = session.linked_labs[0].id
    await page.goto(`${base}/patients/${patientId}/infusions/${infusionId}`)
    await page.locator('[aria-labelledby="infusion-labs"]').getByRole('link', { name: 'تعديل التحليل' }).click()
    await page.getByRole('heading', { level: 1, name: 'تعديل تحليل' }).waitFor()
    await result(page, 'WBC').fill('6.4')
    await save(page, 'حفظ التعديلات').click()
    await page.getByText('حُفظت تعديلات التحليل.').waitFor()
    assert.equal(Number(wbcOf((await get(`/patients/${patientId}/infusions/${infusionId}`)).lab_results)), 6.4)

    // 3. تعديل WBC من نموذج الجلسة يظهر في التحاليل
    await page.goto(`${base}/patients/${patientId}/infusions/${infusionId}/edit`)
    await page.getByRole('heading', { name: 'تعديل جلسة تسريب' }).waitFor()
    await label(page, 'WBC').fill('6.6')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات الجلسة.').waitFor()
    assert.equal(Number(wbcOf((await get(`/patients/${patientId}/labs/${panelId}`)).results)), 6.6)

    // 4. نسخة قديمة: تعديل من التحاليل بعد تغيير من الجلسة يُرفض 409 ويعرض المراجعة
    await page.goto(`${base}/patients/${patientId}/labs/${panelId}/edit`)
    await page.getByRole('heading', { level: 1, name: 'تعديل تحليل' }).waitFor()
    await result(page, 'WBC').fill('6.9')
    const fresh = await get(`/patients/${patientId}/infusions/${infusionId}`)
    const status = await page.evaluate(async ({ url, body }) => {
      const xsrf = decodeURIComponent(document.cookie.split('; ').find((item) => item.startsWith('XSRF-TOKEN='))?.split('=')[1] ?? '')
      const response = await fetch(url, { method: 'PUT', credentials: 'include', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf }, body: JSON.stringify(body) })
      return response.status
    }, { url: `${base}/api/patients/${patientId}/infusions/${infusionId}`, body: liveInfusionForm(fresh, '6.7') })
    assert.equal(status, 200, 'another station edits the session CBC')
    const conflictPut = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith(`/labs/${panelId}`))
    await save(page, 'حفظ التعديلات').click()
    assert.equal((await conflictPut).status(), 409)
    await page.locator('section[aria-labelledby="conflict-title"]').waitFor()
    assert.equal(Number(wbcOf((await get(`/patients/${patientId}/labs/${panelId}`)).results)), 6.7, 'nothing written by the stale edit')
    await page.getByRole('button', { name: 'اعتماد النسخة الأحدث' }).click()

    // 5. ربط تحليل جديد بالجلسة ثم حذفه بحساب مسموح: الجلسة تبقى
    await page.goto(`${base}/patients/${patientId}/infusions/${infusionId}`)
    await page.locator('[aria-labelledby="infusion-labs"]').getByRole('link', { name: 'إضافة تحليل لهذه الجلسة' }).click()
    await page.getByRole('heading', { level: 1, name: 'إضافة تحليل' }).waitFor()
    // التحليل الروتيني من الخطوة 1 في يوم الجلسة نفسه: التنبيه يذكر كل تحاليل اليوم ومنها التحليل المرتبط
    const sameDay = page.getByRole('alert').filter({ hasText: /^لهذه الجلسة / })
    await sameDay.waitFor()
    await sameDay.locator(`a[href$="/labs/${panelId}"]`).waitFor()
    await result(page, 'TSH').fill('2.5')
    await save(page).click()
    await page.getByText('حُفظ التحليل.').waitFor()
    const extraId = Number(page.url().split('/').pop())
    assert.equal((await get(`/patients/${patientId}/labs/${extraId}`)).infusion_id, Number(infusionId))
    await page.getByRole('button', { name: 'حذف التحليل' }).click()
    await page.locator('dialog[open]').getByRole('button', { name: 'حذف التحليل' }).click()
    await page.waitForURL(new RegExp(`/patients/${patientId}/labs$`))
    const kept = await get(`/patients/${patientId}/infusions/${infusionId}`)
    assert.equal(kept.id, Number(infusionId), 'the session remains')
    assert.deepEqual(kept.linked_labs.map((row) => row.id), [panelId])
    assert.equal(Number(wbcOf(kept.lab_results)), 6.7)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/** جسم تعديل الجلسة كما ترسله واجهتها، بـ WBC جديد */
function liveInfusionForm(record, wbc) {
  const skip = ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id', 'day_labs_ambiguous', 'linked_labs']
  const form = Object.fromEntries(Object.entries(record).filter(([key]) => !skip.includes(key)))
  const assessmentSkip = ['id', 'infusion_id', 'visit_id', 'relapse_id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']
  form.assessment = record.assessment ? Object.fromEntries(Object.entries(record.assessment).filter(([key]) => !assessmentSkip.includes(key))) : null
  form.next_appointment = record.next_appointment ? { appointment_date: record.next_appointment.appointment_date, appointment_time: record.next_appointment.appointment_time } : null
  form.lab_results = [{ code: 'WBC', value: Number(wbc) }, ...record.lab_results.filter((row) => row.code !== 'WBC')]
  return form
}
