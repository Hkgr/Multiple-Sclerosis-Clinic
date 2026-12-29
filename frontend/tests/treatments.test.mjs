// العلاجات الدوائية وملف Rituximab (Phase 5A). خادم مُحاكى بقواعد TreatmentController وTreatmentRequest وIdempotency:
// البصمة (revision) تُرسل مع PUT وDELETE، والنسخة القديمة تُرفض بـ 409 treatment_changed دون كتابة، والإنشاء بمفتاح محاولة لا يتكرر.
// كل البيانات اصطناعية. اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, fixtures, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'
import { addDays, today } from './appointment-server.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const PATIENT = 142
const MEDS = [
  { id: 11, name_en: 'Dimethyl fumarate', name_ar: 'داي ميثيل فومارات', is_active: true },
  { id: 12, name_en: 'Fingolimod', name_ar: 'فينغوليمود', is_active: true },
  { id: 15, name_en: 'Rituximab', name_ar: 'ريتوكسيماب', is_active: true },
  { id: 16, name_en: 'Other', name_ar: 'دواء آخر', is_active: true },
]
const PROFILE = {
  target_disease: 'ms', previous_treatment_id: 39, previous_treatment_name: 'Fingolimod', weight_at_start_kg: 70.5, start_reason: 'previous_failure',
  initial_regimen: 'other', initial_regimen_other: 'نظام اصطناعي', hbv_prophylaxis: 'yes',
}

let revisions = 0
const stamp = (row) => ({ ...row, revision: String(++revisions).padStart(64, '0') })
const nameOf = (body) => body.medication_other ?? MEDS.find((medication) => medication.id === body.medication_id)?.name_en ?? 'Unknown'

function initialRows() {
  return [
    stamp(treatmentRecord({
      id: 40, medication_id: 15, medication_name: 'Rituximab', line_number: 2, dose_regimen: '1000 mg', start_date: addDays(today, -300), drug_source: 'free',
      relapses_1y_before: 0, relapses_2y_before: 1, edss_at_start: 0, gd_lesions_before: 'yes', adherence: 'good', effectiveness: 'effective', main_side_effect: 'none',
      switch_type: 'escalation', notes: 'ملاحظة اصطناعية', infusions_count: 3, medication_locked: true, rituximab: PROFILE,
    })),
    stamp(treatmentRecord({ id: 41, medication_id: 11, medication_name: 'Dimethyl fumarate', line_number: 3, start_date: addDays(today, -100), adherence: 'partial' })),
    stamp(treatmentRecord({
      id: 39, medication_id: 12, medication_name: 'Fingolimod', is_current: false, line_number: 1, start_date: addDays(today, -1500), stop_date: addDays(today, -310),
      stop_reason: 'side_effect', switch_type: 'escalation', effectiveness: 'partial',
    })),
  ]
}

/** خادم العلاجات: القائمة بترتيب الخادم، والتفصيل، والإنشاء بمفتاح محاولة، والتحديث الكامل والحذف ببصمة النسخة */
function treatmentServer(permissions = ADMIN, rows = initialRows()) {
  // createPlan/putPlan: ردود مخطَّطة للطلبات التالية بالترتيب: رقم حالة (دون حفظ)، أو 'abort' (دون حفظ)، أو 'saved-abort' (يحفظ ثم يقطع)
  const state = { rows: new Map(rows.map((row) => [row.id, row])), keys: new Map(), nextId: 60, createPlan: [], putPlan: [], deletePlan: [], listStatus: null }
  const sorted = () => [...state.rows.values()].sort((a, b) => Number(b.is_current) - Number(a.is_current) || (b.start_date ?? '').localeCompare(a.start_date ?? '') || b.id - a.id)
  const idOf = (route) => Number(new URL(route.request().url()).pathname.split('/').pop())
  const fromBody = (id, body, kept = {}) => {
    const { revision: _ignored, rituximab, ...fields } = body
    return {
      ...kept, ...fields, id, medication_name: nameOf(body),
      rituximab: rituximab ? { ...rituximab, previous_treatment_name: state.rows.get(rituximab.previous_treatment_id)?.medication_name ?? null } : null,
    }
  }
  return {
    state,
    change: (id, values) => state.rows.set(id, stamp({ ...state.rows.get(id), ...values })),
    api: {
      user: signedIn(permissions),
      lookups: () => ({ status: 200, json: { data: { ...fixtures.lookups.data, medications: MEDS } } }),
      patient: () => ({ status: 200, json: { data: patientRecord() } }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      treatments: () => (state.listStatus ? { status: state.listStatus, json: { message: 'مرفوض.' } } : { status: 200, json: { data: sorted() } }),
      treatment: (route) => {
        const found = state.rows.get(idOf(route))
        return found ? { status: 200, json: { data: found } } : { status: 404, json: {} }
      },
      createTreatment: (route) => {
        const key = route.request().headers()['idempotency-key']
        const body = route.request().postDataJSON()
        if (state.keys.has(key)) return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: state.rows.get(state.keys.get(key)) } }
        const planned = state.createPlan.shift()
        if (planned === 'abort') return 'abort'
        if (typeof planned === 'number') return { status: planned, json: { message: 'تعذّر.' } }
        if (body.is_current && sorted().some((row) => row.is_current && row.medication_id === body.medication_id && (row.medication_other ?? null) === (body.medication_other ?? null)))
          return { status: 422, json: { message: 'مكرر.', errors: { medication_id: ['هذا الدواء مسجّل علاجاً حالياً لهذا المريض.'] } } }
        const row = stamp(treatmentRecord(fromBody(state.nextId++, body)))
        state.rows.set(row.id, row)
        state.keys.set(key, row.id)
        if (planned === 'saved-abort') return 'abort'
        return { status: 201, json: { data: row } }
      },
      updateTreatment: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        const body = route.request().postDataJSON()
        if (body.revision !== current.revision) return { status: 409, json: { message: 'تغيّر العلاج.', reason: 'treatment_changed' } }
        const planned = state.putPlan.shift()
        if (planned === 'abort') return 'abort'
        if (typeof planned === 'number') return { status: planned, json: { message: 'تعذّر.' } }
        const updated = stamp(treatmentRecord(fromBody(current.id, body, { infusions_count: current.infusions_count, medication_locked: current.medication_locked })))
        state.rows.set(updated.id, updated)
        if (planned === 'saved-abort') return 'abort'
        return { status: 200, json: { data: updated } }
      },
      deleteTreatment: (route) => {
        const current = state.rows.get(idOf(route))
        if (!current) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== current.revision) return { status: 409, json: { message: 'تغيّر العلاج.', reason: 'treatment_changed' } }
        if (current.infusions_count > 0) return { status: 409, json: { message: 'له تسريبات.', reason: 'treatment_has_infusions' } }
        const planned = state.deletePlan.shift()
        if (planned === 'abort') return 'abort'
        state.rows.delete(current.id)
        if (planned === 'saved-abort') return 'abort'
        return { status: 204 }
      },
    },
  }
}

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** الحقل باسمه، والنجمة البصرية للحقل الإلزامي جزء من نص التسمية */
const label = (scope, text) => scope.getByLabel(new RegExp(`^${escape(text)}\\s*\\*?$`))
/** فلاتر السجل: التسمية تحيط بالحقل */
const filter = (page, text) => page.locator('label').filter({ hasText: text }).locator('select, input')
const dialog = (page) => page.locator('dialog[open]')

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
  assert.equal(/اصطناعي|Rituximab|Fingolimod|00012345678/.test(stored), false, 'no patient or treatment data in browser storage')
  assert.equal(page.url().includes('00012345678'), false)
}

/* ───────────── التبويب ───────────── */

test('tab: summary, current cards with Rituximab highlighted, history with local filters from the list only, mobile cards, empty and no-current states', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments`)
    await page.getByRole('heading', { name: /^العلاجات الدوائية/, level: 2 }).waitFor()
    const summary = page.getByLabel('ملخص العلاجات')
    await summary.waitFor()
    assert.match((await summary.innerText()).replace(/\s+/g, ' '), /العلاجات الحالية.*2.*العلاجات السابقة.*1/)
    const current = page.getByRole('region', { name: 'العلاجات الحالية' }).or(page.locator('section[aria-labelledby="current-treatments"]'))
    await current.getByText(/Rituximab · 3 تسريبة مسجّلة/).waitFor()
    assert.equal(await current.getByText('علاج حالي', { exact: true }).count(), 2)
    // التبويب يقرأ القائمة وحدها
    assert.equal(calls.treatments, 1)
    assert.equal(calls.treatment, 0, 'no per-treatment request for the list')

    // فلاتر محلية بلا طلبات جديدة
    const table = page.getByRole('table')
    assert.equal(await table.locator('tbody tr').count(), 3)
    await filter(page, 'الدواء').selectOption('Fingolimod')
    assert.equal(await table.locator('tbody tr').count(), 1)
    await filter(page, 'الدواء').selectOption('')
    await filter(page, 'حالة العلاج').selectOption('past')
    assert.equal(await table.locator('tbody tr').count(), 1)
    await filter(page, 'سبب الإيقاف').selectOption('side_effect')
    assert.equal(await table.locator('tbody tr').count(), 1)
    await filter(page, 'بدأ من').fill(addDays(today, -200))
    await page.getByText('لا علاجات تطابق الفلاتر المختارة.').waitFor()
    await page.getByRole('button', { name: 'إزالة الفلاتر' }).click()
    assert.equal(await table.locator('tbody tr').count(), 3)
    assert.equal(calls.treatments, 1, 'filters never refetch')

    // الجوال: بطاقات بلا تمرير أفقي
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}`)
    }
    await page.getByRole('list', { name: 'التاريخ العلاجي' }).waitFor()
    await page.setViewportSize({ width: 1440, height: 900 })

    // سجل سابق بلا علاج حالي، ثم لا شيء
    for (const row of [...server.state.rows.values()]) if (row.is_current) server.state.rows.delete(row.id)
    await page.reload()
    await page.getByText('لا يوجد علاج حالي مسجل.').waitFor()
    server.state.rows.clear()
    await page.reload()
    await page.getByText('لا علاجات دوائية مسجّلة لهذا المريض.').waitFor()
    await page.getByRole('link', { name: 'إضافة أول علاج' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/new`)
    await page.getByRole('heading', { name: 'إضافة علاج دوائي' }).waitFor()
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── الإضافة ───────────── */

test('add: errors summarized and focused, a duplicate current drug refused with the form kept, Other needs its name, zero kept apart from empty, one POST with an attempt key', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/new`)
    await page.getByRole('heading', { name: 'إضافة علاج دوائي' }).waitFor()
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.getByText(/حقول تحتاج مراجعة/).first().waitFor()
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'medication_id', 'focus moves to the first error')
    assert.equal(calls.createTreatment, 0)

    // دواء حالي مسجّل من قبل: يرفضه الخادم، والنموذج يبقى
    await label(page, 'اسم الدواء').selectOption('11')
    await page.getByText('نعم، علاج حالي').click()
    await label(page, 'تاريخ بدء العلاج').fill(addDays(today, -10))
    await label(page, 'الانتكاسات خلال السنة السابقة للبدء').fill('0')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.getByText('هذا الدواء مسجّل علاجاً حالياً لهذا المريض.').waitFor()
    assert.equal(await label(page, 'الانتكاسات خلال السنة السابقة للبدء').inputValue(), '0')
    const refusedKey = requestsTo(calls, 'createTreatment')[0].headers['idempotency-key']

    // «دواء آخر» يحتاج اسماً
    await label(page, 'اسم الدواء').selectOption('16')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.getByText('اكتب اسم الدواء الآخر.').waitFor()
    assert.equal(calls.createTreatment, 1)
    await label(page, 'اسم الدواء الآخر').fill('دواء اصطناعي')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/60`)
    await page.getByText('حُفظ العلاج.').waitFor()

    const sent = requestsTo(calls, 'createTreatment')
    assert.equal(sent.length, 2)
    assert.ok(sent[1].headers['idempotency-key'] && sent[1].headers['idempotency-key'] !== refusedKey, 'a refused attempt is never reused')
    const body = sent[1].json
    assert.equal(body.medication_id, 16)
    assert.equal(body.medication_other, 'دواء اصطناعي')
    assert.equal(body.is_current, true)
    assert.equal(body.relapses_1y_before, 0)
    assert.equal(body.relapses_2y_before, null)
    assert.equal(body.stop_date, null)
    assert.equal(body.rituximab, null)
    assert.equal('revision' in body, false)
    // التفاصيل من رد الحفظ، والقائمة تُحدَّث
    await page.getByRole('heading', { name: 'معلومات العلاج' }).waitFor()
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Rituximab: its profile appears and is required, other regimen needs detail, another drug drops it with a warning, an uncertain save resends the same attempt once', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/new`)
    await page.getByRole('heading', { name: 'إضافة علاج دوائي' }).waitFor()
    assert.equal(await page.getByRole('heading', { name: /ملف ريتوكسيماب — Rituximab/ }).count(), 0)
    await label(page, 'اسم الدواء').selectOption('15')
    await page.getByRole('heading', { name: /ملف ريتوكسيماب — Rituximab/ }).waitFor()
    await page.getByText('لا، علاج سابق').click()
    await label(page, 'تاريخ بدء العلاج').fill(addDays(today, -40))
    await label(page, 'النظام العلاجي الابتدائي').selectOption('other')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.getByText('اختر المرض المستهدف.').waitFor()
    await page.getByText('اكتب تفاصيل النظام الآخر.').waitFor()
    await label(page, 'المرض المستهدف').selectOption('nmosd')
    await label(page, 'تفاصيل النظام الآخر').fill('نظام اصطناعي')
    await label(page, 'العلاج السابق').selectOption('39')
    await label(page, 'الوزن عند البدء').fill('٦٥')

    // دواء آخر: تنبيه، ثم العودة تعيد القيم
    await label(page, 'اسم الدواء').selectOption('12')
    await page.getByText(/في ملف Rituximab معلومات أدخلتها، ولن تُرسل مع هذا الدواء/).waitFor()
    await label(page, 'اسم الدواء').selectOption('15')
    assert.equal(await label(page, 'تفاصيل النظام الآخر').inputValue(), 'نظام اصطناعي')

    // حُفظ ثم انقطع الرد: المحاولة نفسها تعيده ولا تكرره
    server.state.createPlan.push('saved-abort')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.getByText('حفظ العلاج غير مؤكد.').waitFor()
    assert.equal(await page.locator('fieldset[disabled]').count() > 0, true, 'the form is locked while the save is uncertain')
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/60`)
    await page.getByText('تبيّن أن العلاج حُفظ في المحاولة السابقة، فلم يُحفظ مرة ثانية.').waitFor()
    const sent = requestsTo(calls, 'createTreatment')
    assert.equal(sent.length, 2)
    assert.equal(sent[0].headers['idempotency-key'], sent[1].headers['idempotency-key'])
    assert.deepEqual(sent[0].json, sent[1].json)
    assert.equal(server.state.rows.size, 4, 'saved once')
    assert.deepEqual(sent[0].json.rituximab, {
      target_disease: 'nmosd', previous_treatment_id: 39, weight_at_start_kg: 65, start_reason: null, initial_regimen: 'other', initial_regimen_other: 'نظام اصطناعي', hbv_prophylaxis: null,
    })
    await page.getByRole('heading', { name: 'ملف ريتوكسيماب — Rituximab' }).waitFor()
    await page.getByText('Fingolimod', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── التعديل ───────────── */

test('edit: a notes-only edit of a full Rituximab record sends everything else unchanged with the revision; a stale save is refused, reviewed and merged without losing input', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    const before = server.state.rows.get(40)
    await page.goto(`${base}/patients/${PATIENT}/treatments/40/edit`)
    await page.getByRole('heading', { name: 'تعديل علاج دوائي' }).waitFor()
    await page.getByText(/سُجّلت تسريبات لهذا العلاج/).first().waitFor()
    await label(page, 'الملاحظات الطبية').fill('ملاحظة معدّلة اصطناعية')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/40`)
    await page.getByText('حُفظت تعديلات العلاج.').waitFor()
    const body = requestsTo(calls, 'updateTreatment')[0].json
    assert.equal(body.revision, before.revision)
    assert.equal(body.notes, 'ملاحظة معدّلة اصطناعية')
    const { previous_treatment_name: _name, ...profile } = PROFILE
    assert.deepEqual(body.rituximab, profile)
    for (const key of ['medication_id', 'line_number', 'dose_regimen', 'start_date', 'drug_source', 'relapses_1y_before', 'relapses_2y_before', 'edss_at_start', 'gd_lesions_before', 'adherence', 'effectiveness', 'main_side_effect', 'is_current', 'switch_type'])
      assert.deepEqual(body[key], before[key], key)
    assert.equal(body.medication_other, null)

    // نسخة قديمة: 409 دون كتابة، ثم مراجعة ودمج صريح
    await page.goto(`${base}/patients/${PATIENT}/treatments/41/edit`)
    await page.getByRole('heading', { name: 'تعديل علاج دوائي' }).waitFor()
    await label(page, 'الملاحظات الطبية').fill('ملاحظتي')
    server.change(41, { adherence: 'poor' })
    const latestRevision = server.state.rows.get(41).revision
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('عُدّل هذا العلاج من محطة أخرى بعد أن فتحته، فلم يُحفظ شيء من تعديلاتك.').waitFor()
    assert.equal(server.state.rows.get(41).notes, null, 'nothing written')
    assert.equal(await label(page, 'الملاحظات الطبية').inputValue(), 'ملاحظتي')
    await page.getByRole('button', { name: 'إبقاء تعديلاتي على النسخة الأحدث' }).click()
    assert.equal(await label(page, 'الالتزام بالعلاج').inputValue(), 'poor')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/41`)
    const merged = requestsTo(calls, 'updateTreatment').at(-1).json
    assert.deepEqual([merged.notes, merged.adherence, merged.revision], ['ملاحظتي', 'poor', latestRevision], 'the merge is saved on the latest version')
    assert.equal(server.state.rows.get(41).notes, 'ملاحظتي')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── الإيقاف ───────────── */

test('stop: explicit date and reason, the same record becomes past, other current treatments stay, a stale stop is refused', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments`)
    await page.getByRole('button', { name: 'إيقاف Dimethyl fumarate' }).click()
    const box = dialog(page)
    await box.getByText(/يصبح العلاج «سابقاً» بهذا التاريخ والسبب/).waitFor()
    await box.getByRole('button', { name: 'إيقاف العلاج' }).click()
    await box.getByText('حدّد تاريخ الإيقاف.').waitFor()
    await box.getByText('اختر سبب الإيقاف.').waitFor()
    assert.equal(calls.updateTreatment, 0)
    await label(box, 'تاريخ الإيقاف').fill(addDays(today, -1))
    await label(box, 'سبب الإيقاف').selectOption('side_effect')
    await box.getByRole('button', { name: 'إيقاف العلاج' }).click()
    await box.waitFor({ state: 'detached' })
    const put = requestsTo(calls, 'updateTreatment')[0]
    assert.equal(put.url.pathname, `/api/patients/${PATIENT}/treatments/41`)
    assert.deepEqual([put.json.is_current, put.json.stop_date, put.json.stop_reason, put.json.medication_id, put.json.line_number], [false, addDays(today, -1), 'side_effect', 11, 3])
    assert.equal(calls.createTreatment + calls.deleteTreatment, 0, 'no new record and no delete')
    assert.equal(server.state.rows.get(40).is_current, true, 'the other current treatment is untouched')
    await eventually(async () => (await page.getByLabel('ملخص العلاجات').innerText()).replace(/\s+/g, ' ').match(/العلاجات الحالية.*1.*العلاجات السابقة.*2/) !== null, 'summary refreshed')

    // تغيّر Rituximab بعد فتح النافذة
    await page.getByRole('button', { name: 'إيقاف Rituximab' }).click()
    server.change(40, { notes: 'من محطة أخرى' })
    await label(box, 'تاريخ الإيقاف').fill(addDays(today, -1))
    await label(box, 'سبب الإيقاف').selectOption('other')
    await box.getByRole('button', { name: 'إيقاف العلاج' }).click()
    await box.getByText(/لم يُوقف العلاج: عُدّل من محطة أخرى/).waitFor()
    assert.equal(await box.getByRole('button', { name: 'إيقاف العلاج' }).isDisabled(), true)
    assert.equal(server.state.rows.get(40).is_current, true)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── التبديل ───────────── */

test('switch: both steps validated first; an uncertain stop is verified, never resent; a duplicate added elsewhere after the check fails the add, which keeps its data and retries alone', async () => {
  const server = treatmentServer(DOCTOR)
  // لا Rituximab حالياً عند الفتح، فيجتاز التحقق المسبق
  server.change(40, { is_current: false, stop_date: addDays(today, -5), stop_reason: 'other' })
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/41/switch`)
    await page.getByRole('heading', { name: 'تبديل علاج دوائي' }).waitFor()
    await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()
    await page.getByText('حدّد تاريخ الإيقاف.').waitFor()
    await label(page, 'تاريخ الإيقاف').fill(addDays(today, -2))
    await label(page, 'سبب الإيقاف').selectOption('clinical_activity')
    await label(page, 'نوع التبديل (إن انطبق)').selectOption('escalation')
    await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()

    // العلاج الجديد: Rituximab، والعلاج الموقوف مقترح علاجاً سابقاً
    await label(page, 'اسم الدواء').selectOption('15')
    assert.equal(await label(page, 'العلاج السابق').inputValue(), '41')
    await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
    await page.getByText('اختر المرض المستهدف.').waitFor()
    await label(page, 'المرض المستهدف').selectOption('ms')
    await label(page, 'تاريخ بدء العلاج').fill(addDays(today, -1))
    await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
    await page.getByRole('heading', { name: '٣. المراجعة والتنفيذ' }).waitFor()
    assert.equal(calls.updateTreatment + calls.createTreatment, 0, 'nothing is sent before review')

    // الإيقاف حُفظ ثم انقطع الرد، والإضافة فشلت بخطأ خادم
    server.state.putPlan.push('saved-abort')
    server.state.createPlan.push(500)
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await page.getByText('إيقاف العلاج الحالي غير مؤكد، ولم يُضَف العلاج الجديد بعد.').waitFor()
    assert.equal(calls.createTreatment, 0, 'the add waits for a confirmed stop')
    // محطة أخرى تضيف Rituximab حالياً بعد التحقق المسبق وقبل الإضافة
    server.state.rows.set(70, stamp(treatmentRecord({ id: 70, medication_id: 15, medication_name: 'Rituximab', start_date: addDays(today, -3), rituximab: { ...PROFILE, previous_treatment_id: null, previous_treatment_name: null } })))
    await page.getByRole('button', { name: 'التحقق من النتيجة' }).first().click()
    await page.getByText('أُوقف العلاج السابق، وإضافة العلاج الجديد غير مؤكدة.').waitFor()
    await page.getByText(/أُوقف العلاج السابق \(.*\) في هذه العملية/).waitFor()
    assert.equal(calls.updateTreatment, 1, 'the stop is verified by reading, never resent')
    assert.equal(server.state.rows.get(41).is_current, false)
    assert.equal(server.state.rows.has(60), false, 'the new treatment is not saved yet')

    // الخادم يرفض الإضافة رفضاً مؤكداً (Rituximab الحالي الذي أضافته المحطة الأخرى): البيانات باقية، والإيقاف لا يُعاد
    await page.getByRole('button', { name: 'التحقق وإكمال الإضافة' }).first().click()
    await page.getByText('أُوقف العلاج السابق، ولم يُضَف العلاج الجديد.').first().waitFor()
    await page.getByText('هذا الدواء مسجّل علاجاً حالياً لهذا المريض.').waitFor()
    assert.equal(await label(page, 'العلاج السابق').inputValue(), '41', 'the new treatment data is kept')
    assert.equal(await label(page, 'المرض المستهدف').inputValue(), 'ms')
    // أُوقف Rituximab الآخر من تلك المحطة، فتُعاد الإضافة وحدها بمحاولة جديدة
    server.change(70, { is_current: false, stop_date: addDays(today, -1), stop_reason: 'other' })
    await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
    await page.getByRole('button', { name: 'إضافة العلاج الجديد' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/treatments/60`)
    await page.getByText('اكتمل تبديل العلاج: أُوقف العلاج السابق وأُضيف هذا العلاج.').waitFor()
    const posts = requestsTo(calls, 'createTreatment')
    assert.equal(posts.length, 3)
    assert.equal(posts[0].headers['idempotency-key'], posts[1].headers['idempotency-key'], 'an uncertain add is resent as the same attempt')
    assert.notEqual(posts[2].headers['idempotency-key'], posts[0].headers['idempotency-key'], 'a refused attempt is never reused')
    assert.equal(calls.updateTreatment, 1, 'the stop is never resent')
    const stop = requestsTo(calls, 'updateTreatment')[0].json
    assert.deepEqual([stop.is_current, stop.stop_reason, stop.switch_type], [false, 'clinical_activity', 'escalation'])
    const added = server.state.rows.get(60)
    assert.deepEqual([added.is_current, added.medication_id, added.rituximab.previous_treatment_id, added.stop_date], [true, 15, 41, null])

    // الخطوة الأولى تُرفض (تغيّر العلاج): لا إضافة
    await page.goto(`${base}/patients/${PATIENT}/treatments/60/switch`)
    await label(page, 'تاريخ الإيقاف').fill(today)
    await label(page, 'سبب الإيقاف').selectOption('other')
    await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()
    await label(page, 'اسم الدواء').selectOption('12')
    await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
    server.change(60, { notes: 'من محطة أخرى' })
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await page.getByText(/لم يُنفَّذ التبديل: تغيّر العلاج الحالي من محطة أخرى/).waitFor()
    assert.equal(calls.createTreatment, 3, 'no add after a refused stop')
    assert.equal(server.state.rows.get(60).is_current, true)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/** يملأ خطوتي التبديل حتى المراجعة: إيقاف بتاريخ وسبب، ثم دواء جديد بتاريخ بدء */
async function fillSwitch(page, { medication, stopDate = addDays(today, -1) }) {
  await page.getByRole('heading', { name: '١. إيقاف العلاج الحالي' }).waitFor()
  await label(page, 'تاريخ الإيقاف').fill(stopDate)
  await label(page, 'سبب الإيقاف').selectOption('clinical_activity')
  await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()
  await label(page, 'اسم الدواء').selectOption(medication)
  await label(page, 'تاريخ بدء العلاج').fill(today)
  await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
  await page.getByRole('heading', { name: '٣. المراجعة والتنفيذ' }).waitFor()
}

test('switch normal path: one click stops the current treatment and adds the new one; a double click sends each request once', async () => {
  // مريض بعلاج حالي واحد (DMF)، وFingolimod علاج سابق فقط
  const server = treatmentServer(DOCTOR, initialRows().filter((row) => row.id !== 40))
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/41/switch`)
    await fillSwitch(page, { medication: '12' })
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await eventually(() => page.url() === `${base}/patients/${PATIENT}/treatments/60`, () => `one click stops, adds and opens the new treatment (PUT ${calls.updateTreatment}, POST ${calls.createTreatment})`)
    await page.getByText('اكتمل تبديل العلاج: أُوقف العلاج السابق وأُضيف هذا العلاج.').waitFor()
    assert.equal(calls.updateTreatment, 1, 'one PUT')
    assert.equal(calls.createTreatment, 1, 'one POST')
    assert.equal(requestsTo(calls, 'updateTreatment')[0].url.pathname.endsWith('/treatments/41'), true)
    assert.equal(server.state.rows.get(41).is_current, false, 'the old treatment is past')
    assert.deepEqual([server.state.rows.get(60).is_current, server.state.rows.get(60).medication_id], [true, 12], 'the new treatment is current')

    // نقر مزدوج على التنفيذ: طلب واحد لكل خطوة
    await page.goto(`${base}/patients/${PATIENT}/treatments/60/switch`)
    await fillSwitch(page, { medication: '11', stopDate: today })
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).dblclick()
    await eventually(() => page.url() === `${base}/patients/${PATIENT}/treatments/61`, 'a double click still completes the switch')
    await page.getByText('اكتمل تبديل العلاج: أُوقف العلاج السابق وأُضيف هذا العلاج.').waitFor()
    assert.equal(calls.updateTreatment, 2, 'the double click sent one more PUT, not two')
    assert.equal(calls.createTreatment, 2, 'the double click sent one more POST, not two')
    assert.equal(server.state.rows.get(60).is_current, false)
    assert.deepEqual([server.state.rows.get(61).is_current, server.state.rows.get(61).medication_id], [true, 11])
    assert.equal(server.state.rows.size, 4)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('switch duplicate check: a fresh list is read on confirm; a failed read or a current duplicate sends nothing and keeps the input; a different drug proceeds', async () => {
  const server = treatmentServer(DOCTOR, initialRows().filter((row) => row.id !== 40))
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/41/switch`)
    await fillSwitch(page, { medication: '12' })
    const listReads = calls.treatments

    // تعذّرت القراءة الحديثة: لا اعتماد على القائمة المحمّلة سابقاً
    server.state.listStatus = 500
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await page.getByText(/تعذّر التحقق من علاجات المريض الحالية، فلم يُنفَّذ التبديل ولم يُرسل شيء/).waitFor()
    assert.equal(calls.updateTreatment + calls.createTreatment, 0, 'nothing is sent without a fresh list')

    // محطة أخرى سجّلت Fingolimod علاجاً حالياً بعد فتح الصفحة: القائمة الحديثة تكشفه قبل الإيقاف
    server.state.listStatus = null
    server.state.rows.set(71, stamp(treatmentRecord({ id: 71, medication_id: 12, medication_name: 'Fingolimod', start_date: addDays(today, -2) })))
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await page.getByText('لم يُنفَّذ التبديل: الدواء الجديد (Fingolimod) مسجّل علاجاً حالياً آخر لهذا المريض.').waitFor()
    assert.ok(calls.treatments >= listReads + 2, 'each confirm reads the list again')
    assert.equal(calls.updateTreatment + calls.createTreatment, 0, 'no PUT and no POST for a duplicate')
    assert.equal(server.state.rows.get(41).is_current, true, 'the old treatment is not stopped')
    await page.getByRole('button', { name: 'السابق', exact: true }).click()
    assert.equal(await label(page, 'اسم الدواء').inputValue(), '12', 'the new treatment input is kept')
    await page.getByText('هذا الدواء مسجّل علاجاً حالياً آخر لهذا المريض.').first().waitFor()
    await page.getByRole('button', { name: 'السابق', exact: true }).click()
    assert.equal(await label(page, 'تاريخ الإيقاف').inputValue(), addDays(today, -1), 'the stop input is kept')

    // دواء مختلف مع بقاء Fingolimod حالياً: مسموح
    await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()
    await label(page, 'اسم الدواء').selectOption('16')
    await label(page, 'اسم الدواء الآخر').fill('Ocrelizumab تجريبي')
    await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await eventually(() => page.url() === `${base}/patients/${PATIENT}/treatments/60`, () => `a different drug switches (PUT ${calls.updateTreatment}, POST ${calls.createTreatment})`)
    assert.deepEqual([calls.updateTreatment, calls.createTreatment], [1, 1])
    assert.deepEqual([server.state.rows.get(60).medication_other, server.state.rows.get(71).is_current, server.state.rows.get(41).is_current], ['Ocrelizumab تجريبي', true, false])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('switch isolation: a route change to another treatment while the page stays mounted shows only that treatment, with no input, revision or attempt carried over', async () => {
  const server = treatmentServer(DOCTOR)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/41/switch`)
    await page.getByText('Dimethyl fumarate', { exact: false }).first().waitFor()
    await label(page, 'تاريخ الإيقاف').fill(addDays(today, -1))
    await label(page, 'الملاحظات الطبية').fill('إدخال للعلاج 41')
    // تنقّل داخل التطبيق إلى تبديل علاج آخر (المكوّن نفسه يبقى محمّلاً)
    await page.evaluate((url) => {
      const index = window.history.state?.idx ?? 0
      window.history.pushState({ usr: null, key: 'switch-isolation', idx: index + 1 }, '', url)
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
    }, `/patients/${PATIENT}/treatments/40/switch`)
    await page.getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await eventually(() => page.url() === `${base}/patients/${PATIENT}/treatments/40/switch`, 'the route moves to the other treatment')
    const stepOne = page.locator('[data-switch-stop]')
    await stepOne.getByText('Rituximab').first().waitFor()
    assert.equal(await stepOne.getByText('Dimethyl fumarate').count(), 0, 'the previous treatment is not shown')
    assert.equal(await label(page, 'تاريخ الإيقاف').inputValue(), '', 'no stop input carried over')
    assert.equal(await label(page, 'الملاحظات الطبية').inputValue(), 'ملاحظة اصطناعية', 'the notes are those of the new treatment')

    const revisions40 = server.state.rows.get(40).revision
    await fillSwitch(page, { medication: '12', stopDate: today })
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await eventually(() => page.url() === `${base}/patients/${PATIENT}/treatments/60`, () => `the switch completes (PUT ${calls.updateTreatment}, POST ${calls.createTreatment})`)
    const puts = requestsTo(calls, 'updateTreatment')
    assert.equal(puts.length, 1)
    assert.equal(puts[0].url.pathname.endsWith('/treatments/40'), true, 'the stop goes to the treatment on screen')
    assert.equal(puts[0].json.revision, revisions40, 'sent with the revision of the treatment on screen')
    assert.equal(puts[0].json.notes, 'ملاحظة اصطناعية')
    assert.equal(server.state.rows.get(41).is_current, true, 'the other treatment is untouched')
    assert.equal(server.state.rows.get(40).is_current, false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/**
 * العرض: لا تمرير أفقي؛ كل حقل وزر في المحتوى يمكن الوصول إليه وغير مغطّى عند توسيطه؛
 * وشريط الحفظ اللاصق في أسفل الصفحة لا يغطي آخر المحتوى.
 */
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
      if (r.width <= 2 || r.height <= 2) continue // حقل مخفي بصرياً داخل تسميته (الخيارات)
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

async function seen(locator, where) {
  await locator.scrollIntoViewIfNeeded()
  assert.ok(await locator.isVisible(), `${where}: visible`)
}

test('responsive: add, edit and the three switch steps at 390 and 1440 px, with the Rituximab profile, no horizontal scroll and nothing covered', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const at = (where) => `${where} @${viewport.width}`
    const server = treatmentServer(DOCTOR)
    const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', viewport, api: server.api })
    try {
      const profile = page.getByRole('heading', { name: /ملف ريتوكسيماب/ })
      await page.goto(`${base}/patients/${PATIENT}/treatments/new`)
      await label(page, 'اسم الدواء').selectOption('15')
      await seen(profile, at('add: Rituximab profile'))
      await checkLayout(page, at('add'))
      await seen(page.getByRole('button', { name: 'حفظ العلاج' }), at('add: save'))

      await page.goto(`${base}/patients/${PATIENT}/treatments/40/edit`)
      await seen(profile, at('edit: Rituximab profile'))
      await checkLayout(page, at('edit'))
      await seen(page.getByRole('button', { name: 'حفظ التعديلات' }), at('edit: save'))

      await page.goto(`${base}/patients/${PATIENT}/treatments/41/switch`)
      await page.getByRole('heading', { name: '١. إيقاف العلاج الحالي' }).waitFor()
      await checkLayout(page, at('switch step 1'))
      await seen(page.getByRole('button', { name: 'التالي: العلاج الجديد' }), at('switch step 1: next'))
      await label(page, 'تاريخ الإيقاف').fill(addDays(today, -1))
      await label(page, 'سبب الإيقاف').selectOption('other')
      await page.getByText('يمكنك توضيح التفاصيل في الملاحظات الطبية.').waitFor()
      await page.getByRole('button', { name: 'التالي: العلاج الجديد' }).click()
      await label(page, 'اسم الدواء').selectOption('15')
      await seen(profile, at('switch step 2: Rituximab profile'))
      await label(page, 'المرض المستهدف').selectOption('ms')
      await label(page, 'تاريخ بدء العلاج').fill(today)
      await label(page, 'سبب بدء العلاج').selectOption('other')
      await label(page, 'الأثر الجانبي الرئيسي').selectOption('other')
      assert.equal(await page.getByText('يمكنك توضيح التفاصيل في الملاحظات الطبية.').count(), 2, at('the Other hint under start reason and side effect'))
      await checkLayout(page, at('switch step 2'))
      await seen(page.getByRole('button', { name: 'التالي: المراجعة' }), at('switch step 2: next'))
      await seen(page.getByRole('button', { name: 'السابق', exact: true }), at('switch step 2: previous'))
      await page.getByRole('button', { name: 'التالي: المراجعة' }).click()
      await page.getByRole('heading', { name: '٣. المراجعة والتنفيذ' }).waitFor()
      await checkLayout(page, at('switch review'))
      await seen(page.getByRole('heading', { name: 'يُوقف' }), at('review: stopped side'))
      await seen(page.getByRole('heading', { name: 'يُضاف علاجاً حالياً' }), at('review: added side'))
      await seen(page.getByText('ملف Rituximab:'), at('review: Rituximab profile row'))
      await seen(page.getByRole('button', { name: 'تنفيذ التبديل' }), at('review: execute'))
      await seen(page.getByRole('button', { name: 'السابق', exact: true }), at('review: previous'))
      assert.equal(server.state.rows.get(41).is_current, true, 'nothing was sent')
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

/* ───────────── الحذف والصلاحيات ───────────── */

test('delete: effects shown, refused with active infusions, sent with the revision, an uncertain delete verified by reading and never resent', async () => {
  const server = treatmentServer(ADMIN)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments/40`)
    await page.getByRole('heading', { name: 'ملف ريتوكسيماب — Rituximab' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /تسريب/ }).count(), 0, 'no infusion actions in 5A')
    await page.getByRole('button', { name: 'حذف العلاج' }).click()
    const box = dialog(page)
    await box.getByText(/ليس هذا إيقافاً للعلاج/).waitFor()
    assert.equal(await box.getByRole('button', { name: 'حذف العلاج' }).isDisabled(), true, 'active infusions block the delete')
    await box.getByRole('button', { name: /إلغاء|تراجع|إغلاق/ }).first().click()

    await page.goto(`${base}/patients/${PATIENT}/treatments/39`)
    await page.getByRole('heading', { name: 'الإيقاف والتبديل' }).waitFor()
    const revision = server.state.rows.get(39).revision
    server.state.deletePlan.push('saved-abort')
    await page.getByRole('button', { name: 'حذف العلاج' }).click()
    await box.getByRole('button', { name: 'حذف العلاج' }).click()
    await box.getByText(/لم يصل رد مؤكد من الخادم، وقد يكون العلاج حُذف/).waitFor()
    await box.getByRole('button', { name: 'التحقق من النتيجة' }).click()
    await page.getByText('تبيّن بعد التحقق أن العلاج حُذف.').waitFor()
    const deletes = requestsTo(calls, 'deleteTreatment')
    assert.equal(deletes.length, 1, 'verified by reading, never resent')
    assert.equal(deletes[0].url.searchParams.get('revision'), revision)
    assert.equal(server.state.rows.has(39), false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('permissions and privacy: read-only users get no actions and no write routes, a refused read hides everything, nothing clinical stored', async () => {
  const server = treatmentServer(NURSE)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/treatments`)
    await page.getByLabel('ملخص العلاجات').waitFor()
    assert.equal(await page.getByRole('link', { name: 'إضافة علاج' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /^إيقاف / }).count() + (await page.getByRole('link', { name: /^(تعديل|تبديل) / }).count()), 0)
    await page.goto(`${base}/patients/${PATIENT}/treatments/40`)
    await page.getByRole('heading', { name: 'معلومات العلاج' }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'تعديل العلاج' }).count() + (await page.getByRole('button', { name: /^(إيقاف|حذف) العلاج$/ }).count()), 0)
    for (const path of ['new', '40/edit', '40/switch']) {
      await page.goto(`${base}/patients/${PATIENT}/treatments/${path}`)
      await page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    }
    assert.equal(calls.createTreatment + calls.updateTreatment + calls.deleteTreatment, 0)

    // رفض القراءة: لا بيانات
    server.state.listStatus = 403
    await page.goto(`${base}/patients/${PATIENT}/treatments`)
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات هذا المريض.').waitFor()
    assert.equal(await page.getByLabel('ملخص العلاجات').count() + (await page.getByRole('table').count()), 0, 'no treatment data after a refused read')
    await noPatientDataStored(page)
    assert.deepEqual(errors.filter((line) => !/403/.test(line)), [])
  } finally {
    await context.close()
  }
})

/* ───────────── خادم Laravel المحلي (اختياري) ───────────── */

// PATIENT_LIVE_TEST=1 مع TEST_EMAIL/TEST_PASSWORD لحساب مدير تطوير اصطناعي (يملك الحذف)، والخادم خلف وكيل Vite (/api) على قاعدة معزولة.
test('live local Laravel: add, edit notes, stop, Rituximab linked to the stopped one, summary, stale and duplicate refusals, delete', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL/TEST_PASSWORD for a local synthetic admin account')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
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
    const created = await api('POST', '/patients', {
      national_id: `09${serial}`, full_name: `مريضة علاج ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1991,
      diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    const lookups = await api('GET', '/lookups')
    const med = (name) => lookups.body.data.medications.find((item) => item.name_en === name).id

    // إضافة من الواجهة
    await page.goto(`${base}/patients/${id}/treatments/new`)
    await label(page, 'اسم الدواء').selectOption(String(med('Fingolimod')))
    await page.getByText('نعم، علاج حالي').click()
    await label(page, 'تاريخ بدء العلاج').fill(addDays(today, -200))
    await label(page, 'الانتكاسات خلال السنة السابقة للبدء').fill('0')
    await page.getByRole('button', { name: 'حفظ العلاج' }).click()
    await page.waitForURL(new RegExp(`/patients/${id}/treatments/\\d+$`))
    const first = Number(page.url().split('/').pop())

    // تعديل الملاحظات، ثم قراءة جديدة
    await page.goto(`${base}/patients/${id}/treatments/${first}/edit`)
    await label(page, 'الملاحظات الطبية').fill('ملاحظة حية اصطناعية')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات العلاج.').waitFor()
    const read = await api('GET', `/patients/${id}/treatments/${first}`)
    assert.deepEqual([read.body.data.notes, read.body.data.relapses_1y_before, read.body.data.is_current], ['ملاحظة حية اصطناعية', 0, true])
    const stale = read.body.data.revision

    // تكرار الدواء الحالي مرفوض
    const duplicate = await api('POST', `/patients/${id}/treatments`, { medication_id: med('Fingolimod'), is_current: true }, { 'Idempotency-Key': `live-treat-${serial}-dup` })
    assert.equal(duplicate.status, 422)

    // إيقاف من الواجهة
    await page.getByRole('button', { name: 'إيقاف العلاج' }).click()
    const box = dialog(page)
    await label(box, 'تاريخ الإيقاف').fill(addDays(today, -1))
    await label(box, 'سبب الإيقاف').selectOption('side_effect')
    await box.getByRole('button', { name: 'إيقاف العلاج' }).click()
    await box.waitFor({ state: 'detached' })
    const stopped = await api('GET', `/patients/${id}/treatments/${first}`)
    assert.deepEqual([stopped.body.data.is_current, stopped.body.data.stop_reason, stopped.body.data.notes], [false, 'side_effect', 'ملاحظة حية اصطناعية'])

    // بصمة قديمة مرفوضة دون كتابة
    const refused = await api('PUT', `/patients/${id}/treatments/${first}`, { ...stopped.body.data, revision: stale, notes: 'لا تُحفظ' })
    assert.deepEqual([refused.status, refused.body.reason], [409, 'treatment_changed'])

    // Rituximab مرتبط بالعلاج الموقوف
    const rituximab = await api('POST', `/patients/${id}/treatments`, {
      medication_id: med('Rituximab'), is_current: true, start_date: today, rituximab: { target_disease: 'ms', previous_treatment_id: first, weight_at_start_kg: 60 },
    }, { 'Idempotency-Key': `live-treat-${serial}-rtx` })
    assert.equal(rituximab.status, 201)
    assert.deepEqual([rituximab.body.data.rituximab.previous_treatment_id, rituximab.body.data.rituximab.previous_treatment_name], [first, 'Fingolimod'])
    await page.goto(`${base}/patients/${id}/treatments`)
    assert.match((await page.getByLabel('ملخص العلاجات').innerText()).replace(/\s+/g, ' '), /العلاجات الحالية.*1.*العلاجات السابقة.*1/)

    // حذف بالبصمة الحالية
    const current = await api('GET', `/patients/${id}/treatments/${first}`)
    assert.equal((await api('DELETE', `/patients/${id}/treatments/${first}?revision=${current.body.data.revision}`)).status, 204)
    const after = await api('GET', `/patients/${id}/treatments/${rituximab.body.data.id}`)
    assert.equal(after.body.data.rituximab.previous_treatment_name, 'Fingolimod', 'the deleted treatment keeps its name in the profile')
    assert.equal(consoleLines.some((line) => line.includes(`09${serial}`)), false)
  } finally {
    await context.close()
  }
})

// تبديل حي من الواجهة الفعلية بنقرة تنفيذ واحدة، ثم قراءة العلاجين عبر GET. نفس شروط الاختبار الحي أعلاه.
test('live switch: one click on the real switch page stops the old treatment and adds the new one, verified by GET', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL/TEST_PASSWORD for a local synthetic admin account')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  const writes = []
  page.on('request', (request) => {
    if (/\/api\/patients\/\d+\/treatments/.test(request.url()) && ['POST', 'PUT'].includes(request.method())) writes.push(request.method())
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
    const created = await api('POST', '/patients', {
      national_id: `08${serial}`, full_name: `مريض تبديل ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`, sex: 'male', hospital_id: 1, registration_date: today, birth_year: 1988,
      diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    const lookups = await api('GET', '/lookups')
    const med = (name) => lookups.body.data.medications.find((item) => item.name_en === name).id
    const old = await api('POST', `/patients/${id}/treatments`, { medication_id: med('Fingolimod'), is_current: true, start_date: addDays(today, -200) }, { 'Idempotency-Key': `live-switch-${serial}` })
    assert.equal(old.status, 201)

    await page.goto(`${base}/patients/${id}/treatments/${old.body.data.id}/switch`)
    await fillSwitch(page, { medication: String(med('Dimethyl fumarate')) })
    writes.length = 0
    await page.getByRole('button', { name: 'تنفيذ التبديل' }).click()
    await page.waitForURL((url) => /\/treatments\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/treatments/${old.body.data.id}`))
    await page.getByText('اكتمل تبديل العلاج: أُوقف العلاج السابق وأُضيف هذا العلاج.').waitFor()
    const added = Number(new URL(page.url()).pathname.split('/').pop())
    assert.deepEqual(writes, ['PUT', 'POST'], 'one stop, then one add, from a single click')

    const stopped = await api('GET', `/patients/${id}/treatments/${old.body.data.id}`)
    assert.deepEqual([stopped.body.data.is_current, stopped.body.data.stop_date, stopped.body.data.stop_reason], [false, addDays(today, -1), 'clinical_activity'])
    const fresh = await api('GET', `/patients/${id}/treatments/${added}`)
    assert.deepEqual([fresh.body.data.is_current, fresh.body.data.medication_id, fresh.body.data.start_date], [true, med('Dimethyl fumarate'), today])
    const list = await api('GET', `/patients/${id}/treatments`)
    assert.deepEqual(list.body.data.filter((row) => row.is_current).map((row) => row.id), [added])
    assert.equal(consoleLines.some((line) => line.includes(`08${serial}`)), false)
  } finally {
    await context.close()
  }
})
