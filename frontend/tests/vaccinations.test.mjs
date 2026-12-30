// اللقاحات (Phase 5D). خادم مُحاكى بقواعد VaccineController: القائمة كاملة ببصمتها، والتفاصيل غير المرسلة تبقى،
// وقائمة تغيّرت تُرفض 409 vaccines_changed دون كتابة، إلا إن كان المحفوظ هو المطلوب. كل البيانات اصطناعية.
// اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1 (بحساب ومريض اصطناعيين).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn, summaryOf } from './helpers.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const VIEWER = ['patients.view', 'reports.view']
const PATIENT = 21
const ORDER = ['influenza', 'covid19', 'hepatitis_b', 'pneumococcal', 'vzv', 'other']
const DETAILS = ['last_dose_date', 'dose_number', 'reaction_notes']
const NOT_EVIDENCE = 'تظهر هنا اللقاحات المسجّلة فقط. اللقاح غير المسجّل لا يعني أن المريض لم يتلقَّه.'

let revisions = 0
const stamp = () => String(++revisions).padStart(64, '0')
const row = (vaccine, overrides = {}) => ({ vaccine, vaccine_other: null, last_dose_date: null, dose_number: null, reaction_notes: null, ...overrides })
const sameRows = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function vaccineServer({ permissions = ADMIN, rows = [], listPlan = [] } = {}) {
  const state = { rows, revision: stamp(), putPlan: [], listPlan, denyRead: false, denyWrite: false }
  const listed = () => ({ status: 200, json: { data: state.rows, revision: state.revision } })
  return {
    state,
    api: {
      user: signedIn(permissions),
      patient: () => ({ status: 200, json: { data: patientRecord({ id: PATIENT, code: 'MS-0021', full_name: 'سلمى اختبار' }) } }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      vaccines: () => {
        if (state.denyRead) return { status: 403, json: { message: 'غير مسموح.' } }
        return state.listPlan.shift() ?? listed()
      },
      saveVaccines: (route) => {
        if (state.denyWrite) return { status: 403, json: { message: 'غير مسموح.' } }
        const body = route.request().postDataJSON()
        const stored = new Map(state.rows.map((item) => [item.vaccine, item]))
        const next = body.vaccines
          .map((item) => ({ ...row(item.vaccine), ...Object.fromEntries(DETAILS.map((key) => [key, stored.get(item.vaccine)?.[key] ?? null])), ...item }))
          .sort((a, b) => ORDER.indexOf(a.vaccine) - ORDER.indexOf(b.vaccine))
        if (body.revision !== state.revision && !sameRows(next, state.rows)) return { status: 409, json: { message: 'تغيّر.', reason: 'vaccines_changed' } }
        const planned = state.putPlan.shift()
        if (planned && typeof planned === 'object') return planned
        if (!sameRows(next, state.rows)) [state.rows, state.revision] = [next, stamp()]
        if (planned === 'saved-abort') return 'abort'
        return listed()
      },
    },
    /** «محطة أخرى» تحفظ قائمة جديدة */
    change: (rows) => {
      state.rows = rows
      state.revision = stamp()
    },
  }
}

const puts = (calls) => calls.requests.filter((request) => request.name === 'saveVaccines').map((request) => request.json)
const box = (page, name) => page.getByRole('checkbox', { name, exact: true })
const saveButton = (page) => page.getByRole('button', { name: 'حفظ اللقاحات' })
const tab = (page) => page.locator('#patient-tab')

async function openTab(page) {
  await page.goto(`${base}/patients/${PATIENT}/vaccinations`)
  await page.getByRole('heading', { name: 'اللقاحات', exact: true }).waitFor()
}

async function noPatientDataStored(page) {
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  assert.equal(/اصطناعي|influenza|covid19|vzv/.test(stored), false, 'no vaccine data in browser storage')
  assert.equal(/influenza|covid19|%D9|سلمى/.test(page.url()), false, 'nothing about the patient in the URL')
}

test('load, choose several with «أخرى» and its name, save and show them; saved dose details stay and are never sent; a double click sends one request', async () => {
  const server = vaccineServer({ rows: [row('influenza', { last_dose_date: '2025-10-01', dose_number: 2, reaction_notes: 'حرارة اصطناعية' })] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await tab(page).getByText('الإنفلونزا', { exact: true }).waitFor()
    await tab(page).getByText(/آخر جرعة: .* · رقم الجرعة: 2 · ملاحظات: حرارة اصطناعية/).waitFor()
    await tab(page).getByText(NOT_EVIDENCE).waitFor()

    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    assert.equal(await page.getByRole('checkbox').count(), 6, 'the hospital list: six choices')
    assert.equal(await box(page, 'الإنفلونزا').isChecked(), true)
    await page.getByText(/مسجّل سابقاً: .*يبقى كما هو عند الحفظ/).waitFor()
    await box(page, 'COVID-19').check()
    await box(page, 'الحماق / الحزام الناري (VZV)').check()
    await box(page, 'أخرى').check()
    // «أخرى» بلا اسم لا يُرسل
    await saveButton(page).click()
    await page.getByText('اكتب اسم اللقاح الآخر.').waitFor()
    assert.equal(puts(calls).length, 0)
    await page.getByLabel(/^اسم اللقاح/).fill('  لقاح   اصطناعي ')
    await saveButton(page).dblclick()
    await page.getByText('حُفظت لقاحات المريض.').waitFor()

    const sent = puts(calls)
    assert.equal(sent.length, 1, 'one request for a double click')
    assert.deepEqual(sent[0], {
      revision: '1'.padStart(64, '0'),
      vaccines: [{ vaccine: 'influenza' }, { vaccine: 'covid19' }, { vaccine: 'vzv' }, { vaccine: 'other', vaccine_other: 'لقاح اصطناعي' }],
    })
    // المحفوظ: الأربعة، وتفاصيل الإنفلونزا كما كانت
    assert.deepEqual(server.state.rows.map((item) => item.vaccine), ['influenza', 'covid19', 'vzv', 'other'])
    assert.equal(server.state.rows[0].dose_number, 2)
    await tab(page).getByText('أخرى: لقاح اصطناعي').waitFor()
    await tab(page).getByText('COVID-19', { exact: true }).waitFor()

    // إزالة لقاح له تفاصيل تُنبَّه قبل الحفظ، وإعادته تلغي التنبيه، والإلغاء بلا تعديل لا يسأل
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'الإنفلونزا').uncheck()
    await page.getByText(/عند الحفظ يُزال هذا اللقاح مع ما سُجّل له: آخر جرعة/).waitFor()
    await box(page, 'الإنفلونزا').check()
    await page.getByText(/مسجّل سابقاً:/).waitFor()
    await page.getByRole('button', { name: 'إلغاء' }).click()
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).waitFor()
    assert.equal(puts(calls).length, 1)
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('a list changed by another user: the save is refused (409), the latest is shown, and «حفظ اختياري» saves on the latest revision', async () => {
  const server = vaccineServer({ rows: [row('influenza')] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'المكورات الرئوية').check()
    server.change([row('influenza'), row('covid19', { dose_number: 3 })])
    await saveButton(page).click()
    const conflict = page.getByRole('alert').filter({ hasText: 'عدّل مستخدم آخر لقاحات المريض' })
    await conflict.getByText('COVID-19 (رقم الجرعة: 3)').waitFor()
    assert.deepEqual(server.state.rows.map((item) => item.vaccine), ['influenza', 'covid19'], 'nothing written by the stale save')
    assert.equal(await saveButton(page).isDisabled(), true)

    await conflict.getByRole('button', { name: 'حفظ اختياري فوق آخر نسخة' }).click()
    await page.getByText('حُفظت لقاحات المريض.').waitFor()
    const sent = puts(calls)
    assert.equal(sent.length, 2)
    assert.notEqual(sent[0].revision, sent[1].revision)
    assert.deepEqual(sent[1].vaccines, [{ vaccine: 'influenza' }, { vaccine: 'pneumococcal' }])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('failures: a failed load offers a retry; a save lost in transit is verified with the same request; a refused value shows an error', async () => {
  const failing = { status: 500, json: { message: 'خطأ.' } }
  const server = vaccineServer({ rows: [], listPlan: [failing, failing, failing] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}/vaccinations`)
    await page.getByText(/^تعذّر تحميل اللقاحات\./).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByText('لم يُسجَّل أي لقاح لهذا المريض.').waitFor()

    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'التهاب الكبد B').check()
    server.state.putPlan.push('saved-abort')
    await saveButton(page).click()
    await page.getByText('لم يتأكد حفظ اللقاحات.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('حُفظت لقاحات المريض.').waitFor()
    const sent = puts(calls)
    assert.equal(sent.length, 2)
    assert.deepEqual(sent[1], sent[0], 'the same request, on the same revision')
    assert.deepEqual(server.state.rows.map((item) => item.vaccine), ['hepatitis_b'])

    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'COVID-19').check()
    server.state.putPlan.push({ status: 422, json: { message: 'غير صالح.', errors: { 'vaccines.1.vaccine': ['غير صالح.'] } } })
    await saveButton(page).click()
    await page.getByText('لم تُحفظ اللقاحات. راجع الاختيار: قيمة غير معتمدة أو اسم «أخرى» غير صالح.').waitFor()
    assert.deepEqual(server.state.rows.map((item) => item.vaccine), ['hepatitis_b'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('permissions: a viewer reads without editing; refused reading shows nothing; a refused save rechecks reading and hides the list', async () => {
  const saved = [row('vzv', { reaction_notes: 'ملاحظة اصطناعية' })]
  {
    const { context, page, errors } = await pageFor({ api: vaccineServer({ permissions: VIEWER, rows: saved }).api })
    try {
      await openTab(page)
      await tab(page).getByText('ملاحظات: ملاحظة اصطناعية').waitFor()
      assert.equal(await page.getByRole('button', { name: 'تعديل اللقاحات' }).count(), 0)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const server = vaccineServer({ rows: saved })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'الإنفلونزا').check()
    Object.assign(server.state, { denyWrite: true, denyRead: true })
    await saveButton(page).click()
    await page.getByText('لا تملك صلاحية الاطلاع على لقاحات هذا المريض.').waitFor()
    assert.equal(await tab(page).getByText(/الحماق|ملاحظة اصطناعية|الإنفلونزا/).count(), 0, 'no stored data after the refusal')
    assert.equal(puts(calls).length, 1)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('live vaccinations: choose from the UI, saved dose details kept, a stale save refused then saved over the latest', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const { TEST_EMAIL: email, TEST_PASSWORD: password, LIVE_PATIENT: patientId } = process.env
  assert.ok(email && password && patientId, 'TEST_EMAIL, TEST_PASSWORD and LIVE_PATIENT are required')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const url = `${base}/api/patients/${patientId}/vaccines`
  const read = async () => page.evaluate(async (target) => (await fetch(target, { headers: { Accept: 'application/json' }, credentials: 'include' })).json(), url)
  const put = async (body) =>
    page.evaluate(async ({ target, body }) => {
      const xsrf = decodeURIComponent(document.cookie.split('; ').find((item) => item.startsWith('XSRF-TOKEN='))?.split('=')[1] ?? '')
      const response = await fetch(target, { method: 'PUT', credentials: 'include', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf }, body: JSON.stringify(body) })
      return response.status
    }, { target: url, body })
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    // البداية: سطر تاريخي اصطناعي بتفاصيله
    assert.equal(await put({ revision: (await read()).revision, vaccines: [{ vaccine: 'influenza', last_dose_date: '2025-10-01', dose_number: 2, reaction_notes: 'ملاحظة اصطناعية' }] }), 200)

    // 1. اختيار عدة لقاحات من الواجهة
    await page.goto(`${base}/patients/${patientId}/vaccinations`)
    await tab(page).getByText('ملاحظات: ملاحظة اصطناعية', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await box(page, 'COVID-19').check()
    // تسمية VZV في القاعدة تتبع آخر تشغيل لـ ReferenceDataSeeder
    await page.getByRole('checkbox', { name: /\(VZV\)$/ }).check()
    await box(page, 'أخرى').check()
    await page.getByLabel(/^اسم اللقاح/).fill('لقاح اصطناعي')
    await saveButton(page).click()
    await page.getByText('حُفظت لقاحات المريض.').waitFor()
    let saved = await read()
    assert.deepEqual(saved.data.map((item) => item.vaccine), ['influenza', 'covid19', 'vzv', 'other'])
    assert.deepEqual([saved.data[0].last_dose_date, saved.data[0].dose_number, saved.data[3].vaccine_other], ['2025-10-01', 2, 'لقاح اصطناعي'])

    // 2. نسخة قديمة: محطة أخرى تحفظ بعد فتح النموذج، فيُرفض الحفظ 409 دون كتابة
    await page.getByRole('button', { name: 'تعديل اللقاحات' }).click()
    await page.getByRole('checkbox', { name: /\(VZV\)$/ }).uncheck()
    assert.equal(await put({ revision: saved.revision, vaccines: [...saved.data.map((item) => ({ vaccine: item.vaccine, ...(item.vaccine === 'other' ? { vaccine_other: item.vaccine_other } : {}) })), { vaccine: 'hepatitis_b' }] }), 200)
    const conflictPut = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/vaccines'))
    await saveButton(page).click()
    assert.equal((await conflictPut).status(), 409)
    const conflict = page.getByRole('alert').filter({ hasText: 'عدّل مستخدم آخر لقاحات المريض' })
    await conflict.getByText('التهاب الكبد B').waitFor()
    assert.equal((await read()).data.length, 5, 'nothing written by the stale save')

    // 3. حفظ اختياري فوق آخر نسخة: VZV والتهاب الكبد B يُزالان، وتفاصيل الإنفلونزا باقية
    await conflict.getByRole('button', { name: 'حفظ اختياري فوق آخر نسخة' }).click()
    await page.getByText('حُفظت لقاحات المريض.').waitFor()
    saved = await read()
    assert.deepEqual(saved.data.map((item) => item.vaccine), ['influenza', 'covid19', 'other'])
    assert.deepEqual([saved.data[0].last_dose_date, saved.data[0].dose_number, saved.data[0].reaction_notes], ['2025-10-01', 2, 'ملاحظة اصطناعية'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})
