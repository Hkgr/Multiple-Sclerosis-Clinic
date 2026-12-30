// الحمل والصحة الإنجابية (Phase 5E). خادم مُحاكى بقواعد PregnancyController: السجل ببصمته، ونسخة قديمة تُرفض 409،
// والإنشاء بـ Idempotency-Key لا يتكرر، وحمل مستمر واحد، والحالة الإنجابية ببصمتها. كل البيانات اصطناعية.
// اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1 (بحساب اصطناعي)، وينشئ مريضته الاصطناعية وينظّف ما أنشأه وحده.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord, updatedRecord } from './helpers.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage']
const VIEWER = ['patients.view', 'reports.view']
const PATIENT = 21
const FIELDS = ['pregnancy_start_date', 'treatment_id', 'treatment_stop_date', 'exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3', 'outcome', 'relapse_12m_postpartum', 'treatment_resume_date', 'notes']

let revisions = 0
const stamp = () => String(++revisions).padStart(64, '0')
const pregnancy = (id, values = {}) => ({ id, ...Object.fromEntries(FIELDS.map((key) => [key, null])), treatment_name: null, treatment_deleted: false, revision: stamp(), ...values })

function pregnancyServer({ permissions = ADMIN, sex = 'female', records = [], status = null, treatments = [] } = {}) {
  const state = { records, status, statusRevision: stamp(), keys: new Map(), nextId: 100, denyRead: false, createPlan: [] }
  const sorted = () => [...state.records].sort((a, b) => (b.pregnancy_start_date ?? '').localeCompare(a.pregnancy_start_date ?? '') || b.id - a.id)
  const find = (route) => state.records.find((row) => row.id === Number(new URL(route.request().url()).pathname.split('/').pop()))
  const ongoingTaken = (body, id) => body.outcome === 'ongoing' && state.records.some((row) => row.outcome === 'ongoing' && row.id !== id)
  const named = (body) => {
    const treatment = treatments.find((row) => row.id === body.treatment_id)
    return treatment ? { treatment_name: treatment.medication_name } : {}
  }
  return {
    state,
    api: {
      user: signedIn(permissions),
      patient: () => ({
        status: 200,
        json: { data: patientRecord({ id: PATIENT, code: 'MS-0021', full_name: 'سلمى اختبار', sex, reproductive_status: state.status, reproductive_revision: state.statusRevision }) },
      }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      treatments: () => ({ status: 200, json: { data: treatments } }),
      pregnancies: () => (state.denyRead ? { status: 403, json: { message: 'غير مسموح.' } } : { status: 200, json: { data: sorted() } }),
      pregnancy: (route) => {
        const row = find(route)
        return row ? { status: 200, json: { data: row } } : { status: 404, json: {} }
      },
      createPregnancy: (route) => {
        const body = route.request().postDataJSON()
        const key = route.request().headers()['idempotency-key']
        if (state.keys.has(key)) return { status: 201, json: { data: state.keys.get(key) }, headers: { 'idempotent-replayed': 'true' } }
        if (ongoingTaken(body, null)) return { status: 422, json: { message: 'غير صالح.', errors: { outcome: ['للمريضة حمل مستمر مسجّل. حدّد نتيجته أولاً.'] } } }
        const row = pregnancy(state.nextId++, { ...body, ...named(body) })
        state.records.push(row)
        state.keys.set(key, row)
        return state.createPlan.shift() === 'saved-abort' ? 'abort' : { status: 201, json: { data: row } }
      },
      updatePregnancy: (route) => {
        const row = find(route)
        const { revision, ...body } = route.request().postDataJSON()
        if (!row) return { status: 404, json: {} }
        if (revision !== row.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'pregnancy_changed' } }
        if (ongoingTaken(body, row.id)) return { status: 422, json: { message: 'غير صالح.', errors: { outcome: ['حمل مستمر آخر.'] } } }
        Object.assign(row, body, row.treatment_id === body.treatment_id ? {} : { treatment_deleted: false, ...named(body) }, { revision: stamp() })
        return { status: 200, json: { data: row } }
      },
      deletePregnancy: (route) => {
        const row = find(route)
        if (!row) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== row.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'pregnancy_changed' } }
        state.records = state.records.filter((item) => item !== row)
        return { status: 204 }
      },
      saveStatus: (route) => {
        const body = route.request().postDataJSON()
        if (body.revision !== state.statusRevision) return { status: 409, json: { message: 'تغيّرت.', reason: 'reproductive_status_changed' } }
        ;[state.status, state.statusRevision] = [body.reproductive_status, stamp()]
        return { status: 200, json: { data: { reproductive_status: state.status, reproductive_revision: state.statusRevision } } }
      },
    },
    /** «محطة أخرى» تعدّل سجلاً أو الحالة */
    change: (id, values) => Object.assign(state.records.find((row) => row.id === id), values, { revision: stamp() }),
    changeStatus: (status) => {
      ;[state.status, state.statusRevision] = [status, stamp()]
    },
  }
}

const requestsOf = (calls, name) => calls.requests.filter((request) => request.name === name)
const tabArea = (page) => page.locator('#patient-tab')
const items = (page) => page.getByRole('list', { name: 'الأحمال المسجّلة' }).getByRole('listitem')
const radio = (page, group, name) => page.getByRole('group', { name: group, exact: true }).getByRole('radio', { name, exact: true })

async function openTab(page) {
  await page.goto(`${base}/patients/${PATIENT}/pregnancy`)
  await page.getByRole('heading', { name: 'سجل الأحمال', exact: true }).waitFor()
}

async function noPatientDataStored(page) {
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  assert.equal(/ongoing|live_birth|pregnant|ملاحظة|سلمى/.test(stored), false, 'no pregnancy data in browser storage')
  assert.equal(/ongoing|pregnant|%D9|سلمى/.test(page.url()), false, 'nothing about the patient in the URL')
}

test('female only: the tab shows for a female patient, is hidden for a male, and a direct link refuses without loading anything', async () => {
  {
    const { context, page, errors } = await pageFor({ api: pregnancyServer().api })
    try {
      await page.goto(`${base}/patients/${PATIENT}`)
      await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'الحمل والصحة الإنجابية' }).click()
      await page.waitForURL(`${base}/patients/${PATIENT}/pregnancy`)
      await page.getByRole('heading', { name: 'الحالة الإنجابية الحالية' }).waitFor()
      await tabArea(page).getByText('لم يُسجَّل أي حمل لهذه المريضة.').waitFor()
      await tabArea(page).getByText('غير مسجّلة').waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const { context, page, calls, errors } = await pageFor({ api: pregnancyServer({ sex: 'male' }).api })
  try {
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'اللقاحات' }).waitFor()
    assert.equal(await page.getByRole('link', { name: 'الحمل والصحة الإنجابية' }).count(), 0)
    await page.goto(`${base}/patients/${PATIENT}/pregnancy`)
    await tabArea(page).getByText('هذا القسم للإناث فقط.').waitFor()
    assert.equal(calls.pregnancies + calls.saveStatus, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('status: saved alone with its revision; another doctor\'s change is refused 409 and shown, then the user chooses again', async () => {
  const server = pregnancyServer({ status: 'not_pregnant' })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'تعديل الحالة' }).click()
    await radio(page, 'الحالة الإنجابية', 'تخطيط للحمل').check()
    server.changeStatus('breastfeeding')
    await page.getByRole('button', { name: 'حفظ الحالة' }).click()
    await page.getByText('عدّل مستخدم آخر الحالة الإنجابية إلى «رضاعة» بعد أن فتحتها، فلم يُحفظ اختيارك «تخطيط للحمل».', { exact: false }).waitFor()
    assert.equal(server.state.status, 'breastfeeding', 'nothing written over the other doctor')
    await page.getByRole('button', { name: 'حفظ الحالة' }).click()
    await page.getByText('حُفظت الحالة الإنجابية.').waitFor()
    await tabArea(page).getByText('تخطيط للحمل').waitFor()
    const [stale, fresh] = requestsOf(calls, 'saveStatus').map((request) => request.json)
    assert.equal(fresh.revision !== stale.revision, true)
    assert.deepEqual([fresh.reproductive_status, Object.keys(fresh).sort()], ['planning', ['reproductive_status', 'revision']], 'the status alone, never the whole patient')
    assert.equal(calls.updatePatient, 0)

    // «غير مسجّلة» = null
    await page.getByRole('button', { name: 'تعديل الحالة' }).click()
    await radio(page, 'الحالة الإنجابية', 'غير مسجّلة').check()
    await page.getByRole('button', { name: 'حفظ الحالة' }).click()
    await page.getByText('حُفظت الحالة الإنجابية.').nth(0).waitFor()
    await page.waitForFunction(() => document.querySelector('#patient-tab')?.textContent?.includes('الحالة: غير مسجّلة'))
    assert.equal(server.state.status, null)
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('history: newest first with the ongoing one marked; several trimesters, «no exposure» kept apart from unrecorded; one ongoing; ending it asks to review the status', async () => {
  const server = pregnancyServer({
    status: 'pregnant',
    records: [pregnancy(1, { pregnancy_start_date: '2019-02-01', outcome: 'live_birth' }), pregnancy(2, { pregnancy_start_date: '2026-03-01', outcome: 'ongoing' })],
  })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    assert.equal(await items(page).count(), 2)
    await items(page).nth(0).getByText('حمل مستمر', { exact: true }).waitFor()
    await items(page).nth(1).getByText('ولادة حية', { exact: true }).waitFor()

    // حمل سابق (قبل التشخيص) بأكثر من ثلث
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await page.getByLabel('تاريخ بدء الحمل').fill('2015-05-01')
    await page.getByRole('checkbox', { name: 'الثلث الأول' }).check()
    await page.getByRole('checkbox', { name: 'الثلث الثالث' }).check()
    await radio(page, 'نتيجة الحمل', 'ولادة حية').check()
    await page.getByRole('button', { name: 'حفظ الحمل' }).click()
    await page.getByText('سُجّل الحمل.').waitFor()
    let body = requestsOf(calls, 'createPregnancy').at(-1).json
    assert.deepEqual([body.exposure_trimester_1, body.exposure_trimester_2, body.exposure_trimester_3], [true, null, true], 'an unchosen trimester is unrecorded, not «no»')

    // «لا يوجد تعرض» يلغي الأثلاث، واختيار ثلث يلغيه
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await page.getByRole('checkbox', { name: 'الثلث الثاني' }).check()
    await page.getByRole('checkbox', { name: 'لا يوجد تعرض' }).check()
    assert.equal(await page.getByRole('checkbox', { name: 'الثلث الثاني' }).isChecked(), false)
    await radio(page, 'نتيجة الحمل', 'إجهاض تلقائي').check()
    await page.getByRole('button', { name: 'حفظ الحمل' }).click()
    await page.getByText('سُجّل الحمل.').nth(0).waitFor()
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="الأحمال المسجّلة"] > li').length === 4)
    body = requestsOf(calls, 'createPregnancy').at(-1).json
    assert.deepEqual([body.exposure_trimester_1, body.exposure_trimester_2, body.exposure_trimester_3], [false, false, false])
    await items(page).nth(2).getByRole('button', { name: 'التفاصيل' }).click()
    await items(page).nth(2).getByText('تعرض في الثلث الأول والثلث الثالث').waitFor()

    // حمل مستمر ثانٍ يُرفض قبل الإرسال
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await radio(page, 'نتيجة الحمل', 'مستمر').check()
    await page.getByRole('button', { name: 'حفظ الحمل' }).click()
    await page.getByText('للمريضة حمل مستمر مسجّل. حدّد نتيجته أولاً.').first().waitFor()
    assert.equal(requestsOf(calls, 'createPregnancy').length, 2)
    await page.getByRole('button', { name: 'إلغاء' }).click()
    // النموذج معدّل: الإغلاق يُسأل عنه أولاً (حماية التعديلات غير المحفوظة)
    await page.getByRole('dialog').getByRole('button').nth(1).click()
    await page.getByRole('heading', { name: 'إضافة حمل' }).waitFor({ state: 'detached' })

    // تسجيل نتيجة الحمل المستمر: تُطلب مراجعة الحالة، ولا تتغير تلقائياً
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await radio(page, 'نتيجة الحمل', 'ولادة حية').check()
    await radio(page, 'انتكاسة خلال 12 شهراً بعد الولادة', 'لا').check()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('سُجّل انتهاء حمل، والحالة الإنجابية ما زالت «حمل حالي». راجعها.').waitFor()
    assert.equal(calls.saveStatus, 0)
    assert.equal(server.state.status, 'pregnant')
    const update = requestsOf(calls, 'updatePregnancy').at(-1).json
    assert.equal(update.revision.length, 64)
    assert.deepEqual([update.outcome, update.relapse_12m_postpartum], ['live_birth', 'no'])

    // العودة إلى «مستمر» مع بيانات ما بعد الولادة: لا تُمسح بصمت، ولا يُرسل شيء حتى تُمسح صراحة
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await radio(page, 'نتيجة الحمل', 'مستمر').check()
    await page.getByText('لن يُمسحا تلقائياً', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('لا تُسجَّل انتكاسة ما بعد الولادة مع حمل مستمر.').waitFor()
    assert.equal(requestsOf(calls, 'updatePregnancy').length, 1)
    await page.getByRole('button', { name: 'مسح الحقلين' }).click()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الحمل.').nth(0).waitFor()
    assert.deepEqual([server.state.records.find((row) => row.id === 2).outcome, server.state.records.find((row) => row.id === 2).relapse_12m_postpartum], ['ongoing', null])
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('two doctors on one pregnancy: 409, independent changes kept, the real conflict chosen; then an archived delete with the revision seen', async () => {
  const server = pregnancyServer({ records: [pregnancy(3, { pregnancy_start_date: '2026-03-01', outcome: 'ongoing' })] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات').fill('ملاحظتي الاصطناعية')
    await page.getByRole('checkbox', { name: 'الثلث الأول' }).check()
    server.change(3, { outcome: 'live_birth', exposure_trimester_1: false, exposure_trimester_2: false, exposure_trimester_3: false })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const conflict = page.getByRole('alert', { name: 'تعارض مع تعديل آخر' })
    await conflict.getByText('نتيجة الحمل: ولادة حية').waitFor()
    await conflict.getByText('ملاحظات: ملاحظتي الاصطناعية').waitFor()
    assert.equal(await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).isDisabled(), true, 'nothing decided implicitly')
    await conflict.getByRole('radio', { name: /^قيمتي/ }).check()
    await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).click()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الحمل.').waitFor()
    const saved = server.state.records[0]
    assert.deepEqual([saved.outcome, saved.notes, saved.exposure_trimester_1, saved.exposure_trimester_2], ['live_birth', 'ملاحظتي الاصطناعية', true, null])
    const [stale, merged] = requestsOf(calls, 'updatePregnancy').map((request) => request.json)
    assert.notEqual(stale.revision, merged.revision)

    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الحمل' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الحمل (مؤرشف).').waitFor()
    await tabArea(page).getByText('لم يُسجَّل أي حمل لهذه المريضة.').waitFor()
    assert.equal(requestsOf(calls, 'deletePregnancy')[0].url.searchParams.get('revision'), saved.revision)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('retry and history: a create lost in transit is resent with the same key and not repeated; a deleted treatment keeps its link', async () => {
  const treatments = [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab' })]
  const server = pregnancyServer({
    permissions: DOCTOR,
    treatments,
    records: [pregnancy(4, { pregnancy_start_date: '2021-01-01', outcome: 'live_birth', treatment_id: 9, treatment_name: 'Teriflunomide', treatment_deleted: true })],
  })
  server.state.createPlan.push('saved-abort')
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    assert.equal(await items(page).nth(0).getByRole('button', { name: 'حذف سجل الحمل' }).count(), 0, 'deleting needs patients.delete')
    await items(page).nth(0).getByRole('button', { name: 'التفاصيل' }).click()
    await items(page).nth(0).getByText('Teriflunomide (محذوف من سجل العلاجات، والارتباط محفوظ)').waitFor()

    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await page.getByLabel('العلاج وقت الحمل').selectOption('5')
    await radio(page, 'نتيجة الحمل', 'مستمر').check()
    await page.getByRole('button', { name: 'حفظ الحمل' }).click()
    await page.getByText('لم يتأكد حفظ سجل الحمل.').waitFor()
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('سجل الحمل كان قد حُفظ، ولم يتكرر.').waitFor()
    const [first, again] = requestsOf(calls, 'createPregnancy')
    assert.equal(first.headers['idempotency-key'], again.headers['idempotency-key'])
    assert.equal(first.body, again.body)
    assert.equal(server.state.records.length, 2)

    // تعديل السجل ذي العلاج المحذوف: الارتباط يُرسل كما هو
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    assert.equal(await page.getByLabel('العلاج وقت الحمل').inputValue(), '9')
    await page.getByLabel('ملاحظات').fill('تصحيح اصطناعي')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الحمل.').waitFor()
    assert.equal(requestsOf(calls, 'updatePregnancy').at(-1).json.treatment_id, 9)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('permissions: a viewer reads without editing; refused reading shows nothing and keeps nothing', async () => {
  const records = [pregnancy(5, { pregnancy_start_date: '2022-04-01', outcome: 'live_birth', notes: 'ملاحظة اصطناعية' })]
  const server = pregnancyServer({ permissions: VIEWER, records, status: 'planning' })
  const { context, page, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByText('ولادة حية', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /إضافة حمل|تعديل|حذف سجل الحمل/ }).count(), 0)
    server.state.denyRead = true
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.goto(`${base}/patients/${PATIENT}/pregnancy`)
    await page.getByText('لا تملك صلاحية الاطلاع على سجل الحمل لهذه المريضة.').waitFor()
    assert.equal(await tabArea(page).getByText(/ولادة حية|ملاحظة اصطناعية/).count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/** ينتظر شرطاً على عدّاد الطلبات في الخادم المُحاكى */
async function until(page, condition) {
  for (let i = 0; i < 60 && !condition(); i++) await page.waitForTimeout(100)
  assert.ok(condition())
}

test('409 and the latest copy cannot be read: nothing stays pending, retry works, leaving is possible, nothing saved on the old version', async () => {
  const server = pregnancyServer({ records: [pregnancy(6, { pregnancy_start_date: '2026-02-01', outcome: 'ongoing' })] })
  let failLatest = true
  const api = { ...server.api, pregnancy: (route) => (failLatest ? { status: 500, json: { message: 'خطأ.' } } : server.api.pregnancy(route)) }
  const { context, page, calls, errors } = await pageFor({ api })
  try {
    await openTab(page)
    const edit = async () => {
      await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
      await page.getByLabel('ملاحظات').fill('ملاحظة محلية اصطناعية')
      server.change(6, { notes: `من طبيب آخر ${revisions}` })
      await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
      await page.getByText('وتعذّر جلب آخر نسخة', { exact: false }).waitFor()
    }
    await edit()
    assert.equal(await page.getByRole('button', { name: 'حفظ التعديلات' }).isDisabled(), true, 'no save on the old version')
    assert.equal(await page.getByRole('button', { name: 'إلغاء', exact: true }).isEnabled(), true, 'not pending')
    assert.equal(await page.getByLabel('ملاحظات').inputValue(), 'ملاحظة محلية اصطناعية', 'local edits kept')
    // إعادة المحاولة تفشل مجدداً: لا تعلق في «جارٍ»
    await page.getByRole('status').getByRole('button', { name: 'إعادة المحاولة' }).click()
    await until(page, () => calls.pregnancy === 2)
    await page.getByText('وتعذّر جلب آخر نسخة', { exact: false }).waitFor()
    // الإلغاء بعد تأكيد ترك التعديلات
    await page.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' }).getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await page.getByLabel('ملاحظات').waitFor({ state: 'detached' })

    // مرة ثانية: تنجح الإعادة فتظهر المراجعة، ولا حفظ قبلها
    await page.goto(`${base}/patients/${PATIENT}/pregnancy`)
    await page.getByRole('heading', { name: 'سجل الأحمال', exact: true }).waitFor()
    await edit()
    failLatest = false
    await page.getByRole('status').getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByRole('alert', { name: 'تعارض مع تعديل آخر' }).waitFor()
    assert.equal(requestsOf(calls, 'updatePregnancy').length, 2, 'only the two refused attempts')
    assert.match(server.state.records[0].notes, /^من طبيب آخر/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('treatments refused (403) after being read: the cached list is dropped, no new link, the saved historical link stays', async () => {
  let denyTreatments = false
  const treatments = [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab' })]
  const server = pregnancyServer({
    permissions: DOCTOR,
    treatments,
    records: [pregnancy(7, { pregnancy_start_date: '2023-01-01', outcome: 'live_birth', treatment_id: 9, treatment_name: 'Teriflunomide', treatment_deleted: true })],
  })
  const api = { ...server.api, treatments: () => (denyTreatments ? { status: 403, json: { message: 'غير مسموح.' } } : { status: 200, json: { data: treatments } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  const select = () => page.getByLabel('العلاج وقت الحمل')
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await select().locator('option', { hasText: 'Ocrelizumab' }).waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'إلغاء', exact: true }).click()

    // سُحبت صلاحية قراءة العلاجات: لا يُعرض ما في الذاكرة
    denyTreatments = true
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات المريضة. الارتباط المحفوظ باقٍ، ولا يمكن ربط علاج جديد.').waitFor()
    assert.equal(await select().locator('option', { hasText: 'Ocrelizumab' }).count(), 0, 'the cached list is not shown')
    assert.equal(await select().inputValue(), '9', 'the historical link stays')
    await select().locator('option', { hasText: 'Teriflunomide' }).waitFor({ state: 'attached' })
    await page.getByLabel('ملاحظات').fill('تصحيح اصطناعي')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الحمل.').waitFor()
    assert.equal(requestsOf(calls, 'updatePregnancy').at(-1).json.treatment_id, 9)

    // نموذج جديد: يسأل الخادم مجدداً، ولا يعرض شيئاً من قائمة مرفوضة أُزيلت من الذاكرة
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات المريضة.', { exact: false }).waitFor()
    assert.deepEqual(await select().locator('option').evaluateAll((options) => options.map((option) => option.value)), [''])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('delete pins the version it showed: a change while the dialog is open is refused 409, and the refreshed list does not re-arm it', async () => {
  const server = pregnancyServer({ records: [pregnancy(8, { pregnancy_start_date: '2024-05-01', outcome: 'live_birth' })] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    const shown = server.state.records[0].revision
    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الحمل' }).click()
    const dialog = page.getByRole('dialog')
    server.change(8, { notes: 'تعديل من محطة أخرى' })
    const listed = calls.pregnancies
    await dialog.getByRole('button', { name: 'حذف السجل' }).click()
    await dialog.getByText('عُدّل هذا السجل من مكان آخر بعد أن عُرض، فلم يُحذف.', { exact: false }).waitFor()
    assert.equal(requestsOf(calls, 'deletePregnancy')[0].url.searchParams.get('revision'), shown)
    assert.equal(server.state.records.length, 1)
    // التحديث في الخلفية جلب النسخة الجديدة: لا تحل محل المثبّتة، والتأكيد يبقى معطلاً
    await until(page, () => calls.pregnancies > listed)
    assert.equal(await dialog.getByRole('button', { name: 'حذف السجل' }).isDisabled(), true)
    assert.equal(requestsOf(calls, 'deletePregnancy').length, 1)

    // بعد الإغلاق وإعادة الفتح على النسخة الجديدة: يُحذف بها
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    const latest = server.state.records[0].revision
    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الحمل' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الحمل (مؤرشف).').waitFor()
    assert.equal(requestsOf(calls, 'deletePregnancy')[1].url.searchParams.get('revision'), latest)
    assert.equal(server.state.records.length, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('personal form: correcting the sex to male clears the status only after confirming, with its revision; without clinical.manage it stays read-only and is not cleared', async () => {
  const STATUS_REVISION = 'a'.repeat(64)
  const record = () => patientRecord({ id: PATIENT, code: 'MS-0021', full_name: 'سلمى اختبار', sex: 'female', reproductive_status: 'pregnant', reproductive_revision: STATUS_REVISION })
  {
    let current = record()
    const { context, page, calls, errors } = await pageFor({
      reducedMotion: 'reduce',
      api: {
        user: signedIn(DOCTOR),
        patient: () => ({ status: 200, json: { data: current } }),
        updatePatient: (route) => {
          current = updatedRecord(current, route.request().postDataJSON())
          return { status: 200, json: { data: current } }
        },
      },
    })
    try {
      await page.goto(`${base}/patients/${PATIENT}/edit`)
      await page.getByRole('heading', { name: 'تعديل بيانات المريض', level: 1 }).waitFor()
      await page.getByRole('radio', { name: 'ذكر', exact: true }).check()
      await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
      const dialog = page.getByRole('dialog', { name: 'مسح الحالة الإنجابية' })
      await dialog.getByText('«حمل حالي»', { exact: false }).waitFor()
      await dialog.getByRole('button', { name: 'إلغاء' }).click()
      assert.equal(calls.updatePatient, 0, 'nothing sent before confirming')
      await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
      await dialog.getByRole('button', { name: 'تصحيح الجنس ومسح الحالة' }).click()
      await page.waitForURL(`${base}/patients/${PATIENT}`)
      const body = requestsOf(calls, 'updatePatient')[0].json
      assert.deepEqual([body.sex, body.reproductive_status, body.reproductive_revision, body.clear_reproductive_status], ['male', null, STATUS_REVISION, true])
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(['patients.view', 'patients.manage']), patient: () => ({ status: 200, json: { data: record() } }) },
  })
  try {
    await page.goto(`${base}/patients/${PATIENT}/edit`)
    await page.getByRole('heading', { name: 'تعديل بيانات المريض', level: 1 }).waitFor()
    await page.getByText('يعدّلها من يملك صلاحية البيانات السريرية.').waitFor()
    assert.equal(await page.getByRole('radiogroup', { name: 'الحالة الإنجابية الحالية' }).count(), 0, 'read-only without clinical.manage')
    await page.getByRole('radio', { name: 'ذكر', exact: true }).check()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('تصحيح الجنس إلى ذكر يمسح الحالة الإنجابية المحفوظة، وهذا يحتاج صلاحية البيانات السريرية. لم يُحفظ شيء.').waitFor()
    assert.equal(calls.updatePatient, 0)
    // بقية البيانات الأساسية تُحفظ دون الحالة
    await page.getByRole('radio', { name: 'أنثى', exact: true }).check()
    await page.getByRole('textbox', { name: 'المهنة', exact: true }).fill('معلمة اصطناعية')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}`)
    const body = requestsOf(calls, 'updatePatient')[0].json
    assert.equal(body.occupation, 'معلمة اصطناعية')
    assert.equal('reproductive_status' in body || 'clear_reproductive_status' in body, false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/** نموذج البيانات الشخصية على خادم مُحاكى بقواعد PatientController للحالة الإنجابية: تغييرها ببصمتها، والمسح بتأكيد صريح */
function editServer() {
  const state = {
    record: patientRecord({ id: PATIENT, code: 'MS-0021', full_name: 'سلمى اختبار', sex: 'female', reproductive_status: 'pregnant', reproductive_revision: stamp() }),
    read: 'ok',
    history: 'ok',
    gate: null,
  }
  const reply = () => ({ status: 200, json: { data: state.record } })
  return {
    state,
    /** «محطة أخرى» تغيّر الحالة */
    changeStatus: (value) => {
      state.record = { ...state.record, reproductive_status: value, reproductive_revision: stamp() }
    },
    /** يؤخر قراءة الملف حتى يُستدعى ما يعيده */
    hold: () => {
      let release
      state.gate = new Promise((resolve) => {
        release = resolve
      })
      return () => {
        state.gate = null
        release()
      }
    },
    api: {
      user: signedIn(DOCTOR),
      patient: async () => {
        if (state.gate) await state.gate
        if (state.read === 'fail') return { status: 500, json: { message: 'خطأ.' } }
        if (state.read === 'deny') return { status: 403, json: { message: 'غير مسموح.' } }
        return reply()
      },
      updatePatient: (route) => {
        const { reproductive_revision: revision, clear_reproductive_status: clear, ...body } = route.request().postDataJSON()
        const current = state.record.reproductive_status ?? null
        const next = body.sex !== 'female' ? null : 'reproductive_status' in body ? body.reproductive_status : current
        if (next !== current && revision !== state.record.reproductive_revision) return { status: 409, json: { message: 'تغيّرت.', reason: 'reproductive_status_changed' } }
        if (next !== current && body.sex !== 'female' && clear !== true) return { status: 422, json: { message: 'غير صالح.', errors: { reproductive_status: ['أكّد المسح.'] } } }
        state.record = { ...updatedRecord(state.record, body), reproductive_status: next, reproductive_revision: next === current ? state.record.reproductive_revision : stamp() }
        return reply()
      },
      updateHistory: () => (state.history === 'fail' ? { status: 500, json: { message: 'خطأ.' } } : reply()),
    },
  }
}

async function openEdit(page) {
  await page.goto(`${base}/patients/${PATIENT}/edit`)
  await page.getByRole('heading', { name: 'تعديل بيانات المريض', level: 1 }).waitFor()
}

test('personal form status conflict: while the latest status loads nothing saves and no clear opens; a failed load is retried; an old confirmation cannot clear the new status', async () => {
  const server = editServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  const save = page.getByRole('button', { name: 'حفظ التعديلات' })
  const dialog = page.getByRole('dialog', { name: 'مسح الحالة الإنجابية' })
  const retry = page.getByRole('status').getByRole('button', { name: 'إعادة المحاولة' })
  try {
    await openEdit(page)
    const opened = server.state.record.reproductive_revision
    server.changeStatus('breastfeeding')
    const theirs = server.state.record.reproductive_revision
    await page.getByRole('radio', { name: 'ذكر', exact: true }).check()
    await save.click()
    await dialog.getByText('«حمل حالي»', { exact: false }).waitFor()
    server.state.read = 'fail'
    await dialog.getByRole('button', { name: 'تصحيح الجنس ومسح الحالة' }).click()
    // 409 ثم تعذّر الجلب: ليس «جارياً»، وإعادة المحاولة متاحة، والحفظ ممنوع
    await retry.waitFor()
    assert.equal(await save.isDisabled(), true)
    assert.equal(requestsOf(calls, 'updatePatient')[0].json.reproductive_revision, opened)
    assert.equal(server.state.record.reproductive_status, 'breastfeeding', 'the old confirmation cleared nothing')

    // إعادة المحاولة برد متأخر: لا حفظ ولا نافذة تأكيد أثناء الانتظار
    server.state.read = 'ok'
    const release = server.hold()
    await retry.click()
    await page.getByText('جارٍ جلب الحالة المحفوظة الآن', { exact: false }).waitFor()
    assert.equal(await save.isDisabled(), true)
    await page.locator('form[aria-labelledby="edit-patient-heading"]').evaluate((form) => form.requestSubmit())
    await page.waitForTimeout(300)
    assert.equal(await dialog.count(), 0, 'no clear confirmation while loading')
    assert.equal(calls.updatePatient, 1, 'no save while loading')
    release()
    await page.getByText('عدّل مستخدم آخر الحالة الإنجابية إلى «رضاعة»', { exact: false }).waitFor()

    // تأكيد جديد يعرض الحالة الجديدة، ويرسل بصمتها هي
    await save.click()
    await dialog.getByText('«رضاعة»', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'تصحيح الجنس ومسح الحالة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}`)
    const sent = requestsOf(calls, 'updatePatient')[1].json
    assert.deepEqual([sent.reproductive_status, sent.reproductive_revision, sent.clear_reproductive_status], [null, theirs, true])
    assert.equal(calls.updatePatient, 2)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('personal form partial save: basic saved then history failed — the status revision moves with the saved value', async () => {
  const server = editServer()
  server.state.history = 'fail'
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  const save = page.getByRole('button', { name: 'حفظ التعديلات' })
  const status = page.getByRole('radiogroup', { name: 'الحالة الإنجابية الحالية' })
  try {
    await openEdit(page)
    await status.getByRole('radio', { name: 'تخطيط للحمل', exact: true }).check()
    await page.getByRole('textbox', { name: 'سنة أول عرض', exact: true }).fill('2018')
    await page.getByRole('textbox', { name: 'عدد الانتكاسات الكلي قبل التسجيل', exact: true }).fill('0')
    await save.click()
    await page.getByText('حُفظ «البيانات الأساسية»', { exact: false }).waitFor()
    const first = requestsOf(calls, 'updatePatient')[0].json
    const saved = server.state.record.reproductive_revision
    assert.notEqual(saved, first.reproductive_revision)

    server.state.history = 'ok'
    await status.getByRole('radio', { name: 'رضاعة', exact: true }).check()
    await save.click()
    await page.waitForURL(`${base}/patients/${PATIENT}`)
    assert.equal(requestsOf(calls, 'updatePatient')[1].json.reproductive_revision, saved, 'the revision saved with basic, not the one the form opened with')
    assert.equal(server.state.record.reproductive_status, 'breastfeeding')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('personal form: reading the patient refused (403) after a status conflict removes the form and the cached record', async () => {
  const server = editServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: server.api })
  try {
    await openEdit(page)
    server.changeStatus('breastfeeding')
    await page.getByRole('radiogroup', { name: 'الحالة الإنجابية الحالية' }).getByRole('radio', { name: 'تخطيط للحمل', exact: true }).check()
    server.state.read = 'deny'
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على بيانات هذا المريض.').waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'الاسم الكامل', exact: true }).count(), 0, 'the old form is gone')
    assert.equal(await page.getByText('سلمى اختبار').count(), 0)
    assert.equal(server.state.record.reproductive_status, 'breastfeeding')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('live pregnancy: on a synthetic patient it creates — status, an ongoing pregnancy with several trimesters, a second refused, two doctors merged, an archived delete; cleans only what it made', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const { TEST_EMAIL: email, TEST_PASSWORD: password } = process.env
  assert.ok(email && password, 'TEST_EMAIL and TEST_PASSWORD (a synthetic local admin) are required')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const call = async (method, target, body) =>
    page.evaluate(
      async ({ method, target, body }) => {
        const xsrf = decodeURIComponent(document.cookie.split('; ').find((item) => item.startsWith('XSRF-TOKEN='))?.split('=')[1] ?? '')
        const response = await fetch(target, {
          method,
          credentials: 'include',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        return { status: response.status, json: response.status === 204 ? null : await response.json() }
      },
      { method, target, body },
    )
  const serial = String(Date.now()).slice(-8)
  const name = `مريضة حمل اصطناعية ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
  let patientId = null
  // تُؤرشف المريضة في النهاية فقط إن ثبت أنها الاصطناعية التي أنشأها هذا التشغيل
  let verified = false
  const made = new Set()
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    // مريضة اصطناعية مخصصة لهذا التشغيل، ويُتحقق من هويتها قبل أي تعديل
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const created = await call('POST', `${base}/api/patients`, {
      national_id: `09${serial}`, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    patientId = created.json.data.id
    const api = `${base}/api/patients/${patientId}`
    const patient = (await call('GET', api)).json.data
    assert.deepEqual([patient.id, patient.full_name, patient.sex, patient.reproductive_status], [patientId, name, 'female', null], 'the patient this run created, synthetic and empty')
    verified = true
    assert.equal((await call('GET', `${api}/pregnancies`)).json.data.length, 0)
    assert.equal((await call('PUT', `${api}/reproductive-status`, { reproductive_status: 'pregnant', revision: patient.reproductive_revision })).status, 200)

    // 1. حمل مستمر بثلثين من الواجهة
    await page.goto(`${base}/patients/${patientId}/pregnancy`)
    await page.getByRole('heading', { name: 'سجل الأحمال', exact: true }).waitFor()
    await page.getByRole('button', { name: 'إضافة حمل' }).click()
    await page.getByLabel('تاريخ بدء الحمل').fill('2026-06-01')
    await page.getByRole('checkbox', { name: 'الثلث الأول' }).check()
    await page.getByRole('checkbox', { name: 'الثلث الثاني' }).check()
    await radio(page, 'نتيجة الحمل', 'مستمر').check()
    await page.getByRole('button', { name: 'حفظ الحمل' }).click()
    await page.getByText('سُجّل الحمل.').waitFor()
    let [saved] = (await call('GET', `${api}/pregnancies`)).json.data
    made.add(saved.id)
    assert.deepEqual([saved.outcome, saved.exposure_trimester_1, saved.exposure_trimester_2, saved.exposure_trimester_3], ['ongoing', true, true, null])

    // 2. حمل مستمر ثانٍ: الخادم يرفضه أيضاً
    const second = await call('POST', `${api}/pregnancies`, { outcome: 'ongoing' })
    if (second.status === 201) made.add(second.json.data.id)
    assert.equal(second.status, 422)

    // 3. طبيبان: تعديل من محطة أخرى بعد فتح النموذج، ثم 409 والدمج
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await radio(page, 'نتيجة الحمل', 'ولادة حية').check()
    assert.equal((await call('PUT', `${api}/pregnancies/${saved.id}`, { ...saved, notes: 'ملاحظة من طبيب آخر' })).status, 200)
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const conflict = page.getByRole('alert', { name: 'تعارض مع تعديل آخر' })
    await conflict.getByText('ملاحظات: ملاحظة من طبيب آخر').waitFor()
    await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).click()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الحمل.').waitFor()
    ;[saved] = (await call('GET', `${api}/pregnancies`)).json.data
    assert.deepEqual([saved.outcome, saved.notes, saved.exposure_trimester_1], ['live_birth', 'ملاحظة من طبيب آخر', true])
    // انتهاء الحمل يطلب مراجعة الحالة، ولا يغيّرها
    await page.getByText('سُجّل انتهاء حمل، والحالة الإنجابية ما زالت «حمل حالي». راجعها.').waitFor()
    assert.equal((await call('GET', api)).json.data.reproductive_status, 'pregnant')

    // 4. الحذف المؤرشف
    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الحمل' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الحمل (مؤرشف).').waitFor()
    made.delete(saved.id)
    assert.equal((await call('GET', `${api}/pregnancies`)).json.data.length, 0)
    assert.deepEqual(errors, [])
  } finally {
    // تنظيف ما أنشأه هذا التشغيل وحده: أحماله ثم المريضة نفسها (أرشفة)
    if (patientId !== null && verified) {
      const api = `${base}/api/patients/${patientId}`
      const rows = (await call('GET', `${api}/pregnancies`).catch(() => ({ json: { data: [] } }))).json?.data ?? []
      for (const row of rows.filter((item) => made.has(item.id))) await call('DELETE', `${api}/pregnancies/${row.id}?revision=${row.revision}`).catch(() => {})
      const removed = await call('DELETE', api).catch(() => ({ status: 0 }))
      assert.equal(removed.status, 204, 'the synthetic patient this run created is archived')
    }
    await context.close()
  }
})
