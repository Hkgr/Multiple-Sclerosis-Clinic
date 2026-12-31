// الانتكاسات (Phase 6A). خادم مُحاكى بقواعد RelapseController: السجل ببصمته (بقوائمه وتقييمه)، ونسخة قديمة تُرفض 409،
// والإنشاء بـ Idempotency-Key لا يتكرر، و«لا يوجد» حصري، وEDSS أثناء الانتكاسة يلزمه تاريخ التقييم. كل البيانات اصطناعية.
// اختبار «live …» وحده يعمل على Laravel وMariaDB المحليين، بشرط PATIENT_LIVE_TEST=1 (بحساب اصطناعي)، وينشئ مريضه الاصطناعي وينظّف ما أنشأه وحده.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessmentRecord, base, getBrowser, pageFor, patientRecord, signedIn, summaryOf, treatmentRecord } from './helpers.mjs'

const ADMIN = ['patients.view', 'patients.manage', 'patients.delete', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage']
const VIEWER = ['patients.view', 'reports.view']
const PATIENT = 31
const FIELDS = [
  'assessment_date', 'new_symptoms', 'objective_signs', 'lasted_24h', 'pseudo_relapse', 'severity', 'affected_daily_activities', 'hospitalized',
  'treatment_id', 'treatment_response', 'sequelae_3m', 'improvement_date', 'recovery_date', 'edss_before', 'edss_during', 'mri_done', 'notes',
]

let revisions = 0
const stamp = () => String(++revisions).padStart(64, '0')
const relapse = (id, values = {}) => ({
  id,
  onset_date: '2026-06-01',
  ...Object.fromEntries(FIELDS.map((key) => [key, null])),
  treatment_name: null,
  treatment_start_date: null,
  treatment_stop_date: null,
  treatment_deleted: false,
  systems: [],
  triggers: [],
  therapies: [],
  assessment_id: null,
  assessment_has_other_findings: false,
  revision: stamp(),
  ...values,
})

function relapseServer({ permissions = ADMIN, sex = 'male', records = [], treatments = [] } = {}) {
  const state = { records, keys: new Map(), nextId: 100, denyRead: false, createPlan: [], updatePlan: [] }
  const sorted = () => [...state.records].sort((a, b) => b.onset_date.localeCompare(a.onset_date) || b.id - a.id)
  const find = (route) => state.records.find((row) => row.id === Number(new URL(route.request().url()).pathname.split('/').pop()))
  const invalid = (body) => {
    const errors = {}
    for (const list of ['triggers', 'therapies']) {
      const key = list === 'triggers' ? 'trigger_factor' : 'therapy'
      if (body[list].some((row) => row[key] === 'none') && body[list].length > 1) errors[list] = ['«لا يوجد» لا يُجمع مع خيار آخر.']
    }
    if (body.edss_during !== null && body.assessment_date === null) errors.assessment_date = ['تاريخ التقييم مطلوب مع EDSS أثناء الانتكاسة.']
    return Object.keys(errors).length ? { status: 422, json: { message: 'غير صالح.', errors } } : null
  }
  const named = (body) => {
    const treatment = treatments.find((row) => row.id === body.treatment_id)
    return treatment ? { treatment_name: treatment.medication_name, treatment_start_date: treatment.start_date, treatment_stop_date: treatment.stop_date } : {}
  }
  const linked = (row) => ({ assessment_id: row.edss_during === null ? null : 900 + row.id })
  return {
    state,
    api: {
      user: signedIn(permissions),
      patient: () => ({ status: 200, json: { data: patientRecord({ id: PATIENT, code: 'MS-0031', full_name: 'سامر اختبار', sex }) } }),
      summary: () => ({ status: 200, json: { data: summaryOf() } }),
      treatments: () => ({ status: 200, json: { data: treatments } }),
      relapses: () => (state.denyRead ? { status: 403, json: { message: 'غير مسموح.' } } : { status: 200, json: { data: sorted() } }),
      relapse: (route) => {
        const row = find(route)
        return row ? { status: 200, json: { data: row } } : { status: 404, json: {} }
      },
      createRelapse: (route) => {
        const body = route.request().postDataJSON()
        const key = route.request().headers()['idempotency-key']
        if (state.keys.has(key)) return { status: 201, json: { data: state.keys.get(key) }, headers: { 'idempotent-replayed': 'true' } }
        const refused = invalid(body)
        if (refused) return refused
        const row = relapse(state.nextId++, { ...body, ...named(body) })
        Object.assign(row, linked(row))
        state.records.push(row)
        state.keys.set(key, row)
        return state.createPlan.shift() === 'saved-abort' ? 'abort' : { status: 201, json: { data: row } }
      },
      updateRelapse: (route) => {
        const plan = state.updatePlan.shift()
        if (plan) return plan
        const row = find(route)
        const { revision, ...body } = route.request().postDataJSON()
        if (!row) return { status: 404, json: {} }
        if (revision !== row.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'relapse_changed' } }
        const refused = invalid(body)
        if (refused) return refused
        Object.assign(row, body, row.treatment_id === body.treatment_id ? {} : { treatment_deleted: false, ...named(body) }, { revision: stamp() })
        Object.assign(row, linked(row))
        return { status: 200, json: { data: row } }
      },
      deleteRelapse: (route) => {
        const row = find(route)
        if (!row) return { status: 404, json: {} }
        if (new URL(route.request().url()).searchParams.get('revision') !== row.revision) return { status: 409, json: { message: 'تغيّر.', reason: 'relapse_changed' } }
        state.records = state.records.filter((item) => item !== row)
        return { status: 204 }
      },
    },
    /** «محطة أخرى» تعدّل سجلاً */
    change: (id, values) => Object.assign(state.records.find((row) => row.id === id), values, { revision: stamp() }),
  }
}

const requestsOf = (calls, name) => calls.requests.filter((request) => request.name === name)
const tabArea = (page) => page.locator('#patient-tab')
const items = (page) => page.getByRole('list', { name: 'الانتكاسات المسجّلة' }).getByRole('listitem')
const radio = (page, group, name) => page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true })
const choice = (page, list, name) => page.getByRole('group', { name: list, exact: true }).getByRole('checkbox', { name, exact: true })
const detailsOf = (page, list, name) => page.getByRole('group', { name: list, exact: true }).getByRole('group', { name: `تفاصيل ${name}`, exact: true })

async function openTab(page) {
  await page.goto(`${base}/patients/${PATIENT}/relapses`)
  await page.getByRole('heading', { name: 'الانتكاسات', exact: true }).waitFor()
}

async function until(page, condition) {
  for (let i = 0; i < 60 && !condition(); i++) await page.waitForTimeout(100)
  assert.ok(condition())
}

async function noPatientDataStored(page) {
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  assert.equal(/relapse|onset|ملاحظة|سامر|اصطناعي/.test(stored), false, 'no relapse data in browser storage')
  assert.equal(/onset|edss|%D9|سامر/.test(page.url()), false, 'nothing about the patient in the URL')
}

test('tab for both sexes: route, newest first (same day by newest record), pending and pseudo marked, details with a deleted historical treatment', async () => {
  const server = relapseServer({
    records: [
      relapse(1, { onset_date: '2025-02-01', assessment_date: '2025-02-03', severity: 'mild', edss_during: 3, assessment_id: 901 }),
      relapse(2, { onset_date: '2026-05-10', pseudo_relapse: 'yes', assessment_date: '2026-05-11', triggers: [{ trigger_factor: 'infection_fever', details: null }] }),
      relapse(3, {
        onset_date: '2026-05-10',
        systems: [{ neuro_system: 'visual', details: null }, { neuro_system: 'other', details: 'وصف اصطناعي' }],
        therapies: [{ therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: null }],
        treatment_id: 9,
        treatment_name: 'Teriflunomide',
        treatment_deleted: true,
      }),
    ],
  })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'الانتكاسات' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/relapses`)
    await items(page).first().waitFor()
    const texts = await items(page).allInnerTexts()
    assert.match(texts[0], /بانتظار التقييم/)
    assert.doesNotMatch(texts[0], /انتكاسة كاذبة/)
    assert.match(texts[1], /انتكاسة كاذبة: لا تُحتسب/)
    assert.doesNotMatch(texts[1], /بانتظار التقييم/)
    assert.match(texts[2], /EDSS أثناءها 3\.0/)
    assert.equal(await items(page).nth(0).getByRole('button', { name: 'استكمال التقييم' }).count(), 1)
    assert.equal(await items(page).nth(2).getByRole('button', { name: 'استكمال التقييم' }).count(), 0)
    await items(page).nth(0).getByRole('button', { name: 'التفاصيل' }).click()
    await items(page).nth(0).getByText('Teriflunomide (محذوف من سجل العلاجات، والارتباط محفوظ)').waitFor()
    await items(page).nth(0).getByText('آخر · وصف اصطناعي').waitFor()
    await items(page).nth(0).getByText('ميثيل بريدنيزولون وريدي · 1000 ملغ/يوم · 5 يوم').waitFor()
    await items(page).nth(0).getByText('لم يُقيَّم بعد').waitFor()
    assert.equal(calls.relapse, 0, 'the list only, never each relapse')
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
  // للإناث أيضاً
  const female = relapseServer({ sex: 'female' })
  const other = await pageFor({ api: female.api })
  try {
    await other.page.goto(`${base}/patients/${PATIENT}`)
    await other.page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'الانتكاسات' }).click()
    await tabArea(other.page).getByText('لم تُسجَّل أي انتكاسة لهذا المريض في النظام.').waitFor()
    assert.deepEqual(other.errors, [])
  } finally {
    await other.context.close()
  }
})

test('add: onset required, several systems, triggers and therapies, none exclusive, conditional details, no mg/day for PLEX, EDSS needs the date; a double click sends once', async () => {
  const server = relapseServer({ permissions: DOCTOR, treatments: [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab', start_date: '2024-01-01' })] })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'تسجيل انتكاسة جديدة' }).click()
    await page.getByRole('button', { name: 'حفظ الانتكاسة' }).click()
    await page.getByText('أدخل تاريخ بدء الانتكاسة.').waitFor()
    assert.equal(calls.createRelapse, 0)

    await page.getByLabel(/^تاريخ بدء الانتكاسة/).fill('2026-06-01')
    await choice(page, 'الأجهزة العصبية المصابة', 'بصري').check()
    await choice(page, 'الأجهزة العصبية المصابة', 'آخر').check()
    await detailsOf(page, 'الأجهزة العصبية المصابة', 'آخر').getByLabel('التفاصيل').fill('وصف جهاز اصطناعي')
    assert.equal(await detailsOf(page, 'الأجهزة العصبية المصابة', 'بصري').count(), 0, 'details only for «other»')

    // «لا يوجد» حصري: اختياره يلغي غيره، واختيار غيره يلغيه
    await choice(page, 'العوامل المحرّضة', 'لقاح').check()
    await choice(page, 'العوامل المحرّضة', 'لا يوجد').check()
    assert.equal(await choice(page, 'العوامل المحرّضة', 'لقاح').isChecked(), false)
    await choice(page, 'العوامل المحرّضة', 'عدوى / حمى').check()
    assert.equal(await choice(page, 'العوامل المحرّضة', 'لا يوجد').isChecked(), false)
    await choice(page, 'العوامل المحرّضة', 'لقاح').check()

    await choice(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي').check()
    await choice(page, 'علاج الانتكاسة', 'PLEX').check()
    const ivmp = detailsOf(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي')
    await ivmp.getByLabel('الجرعة (ملغ/يوم)').fill('1000')
    await ivmp.getByLabel('المدة (أيام)').fill('5')
    const plex = detailsOf(page, 'علاج الانتكاسة', 'PLEX')
    assert.equal(await plex.getByLabel('الجرعة (ملغ/يوم)').count(), 0, 'no mg/day for PLEX')
    assert.equal(await plex.getByLabel('المدة (أيام)').inputValue(), '', 'no dose or duration copied')
    await plex.getByLabel('المدة (أيام)').fill('7')

    await radio(page, 'انتكاسة كاذبة (Pseudo-relapse)', 'غير واضح').check()
    await radio(page, 'استدعت دخول المستشفى', 'لا').check()
    await page.getByLabel('العلاج المعدّل للمرض وقت الانتكاسة', { exact: true }).selectOption('5')
    await page.getByLabel('EDSS أثناء الانتكاسة').selectOption('3.5')
    await page.getByRole('button', { name: 'حفظ الانتكاسة' }).click()
    await page.getByText('أدخل تاريخ التقييم مع EDSS أثناء الانتكاسة.').waitFor()
    assert.equal(calls.createRelapse, 0)
    assert.equal(await page.getByLabel('تاريخ التقييم').inputValue(), '', 'never filled automatically')
    await page.getByLabel('تاريخ التقييم').fill('2026-06-03')

    await page.getByRole('button', { name: 'حفظ الانتكاسة' }).dblclick()
    await page.getByText('سُجّلت الانتكاسة.').waitFor()
    assert.equal(calls.createRelapse, 1, 'a double click sends once')
    const body = requestsOf(calls, 'createRelapse')[0].json
    assert.deepEqual(body.systems, [{ neuro_system: 'other', details: 'وصف جهاز اصطناعي' }, { neuro_system: 'visual', details: null }])
    assert.deepEqual(body.triggers.map((row) => row.trigger_factor), ['infection_fever', 'vaccine'])
    assert.deepEqual(body.therapies, [
      { therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: null },
      { therapy: 'plex', dose_mg_per_day: null, duration_days: 7, details: null },
    ])
    assert.deepEqual([body.pseudo_relapse, body.hospitalized, body.affected_daily_activities, body.mri_done, body.severity], ['unclear', false, null, null, null])
    assert.deepEqual([body.treatment_id, body.edss_during, body.assessment_date, body.edss_before], [5, 3.5, '2026-06-03', null])
    await items(page).first().getByText('بدأت', { exact: false }).waitFor()
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('complete the assessment later: date and EDSS added, every other value sent unchanged; removing a therapy with saved values asks first', async () => {
  const server = relapseServer({
    records: [
      relapse(4, {
        onset_date: '2026-06-01',
        therapies: [
          { therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: 'تفصيل اصطناعي' },
          { therapy: 'ivig', dose_mg_per_day: 400, duration_days: 5, details: null },
        ],
        triggers: [{ trigger_factor: 'other', details: 'سبب اصطناعي' }],
      }),
    ],
  })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByRole('button', { name: 'استكمال التقييم' }).click()
    await page.getByRole('heading', { name: 'استكمال تقييم الانتكاسة' }).waitFor()
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'relapse_assessment_date')
    // قيمة IVIG المحفوظة بوحدة ملغ/يوم تبقى كما هي
    await detailsOf(page, 'علاج الانتكاسة', 'IVIG').getByText('قيمة سابقة محفوظة كما هي.', { exact: false }).waitFor()
    await page.getByLabel('تاريخ التقييم').fill('2026-06-04')
    await page.getByLabel('EDSS أثناء الانتكاسة').selectOption('0')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    const sent = requestsOf(calls, 'updateRelapse')[0].json
    assert.deepEqual([sent.assessment_date, sent.edss_during], ['2026-06-04', 0])
    assert.deepEqual(sent.therapies, [
      { therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: 'تفصيل اصطناعي' },
      { therapy: 'ivig', dose_mg_per_day: 400, duration_days: 5, details: null },
    ])
    assert.deepEqual(sent.triggers, [{ trigger_factor: 'other', details: 'سبب اصطناعي' }])
    // الشارة تختفي بعد إعادة قراءة القائمة (لا لحظة ظهور رسالة الحفظ)
    await items(page).nth(0).getByText('بانتظار التقييم').waitFor({ state: 'detached' })
    // رسالة الحفظ الثاني نصها نفسه: تُنتظر الأولى حتى تختفي كي يثبت ظهور الثانية
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor({ state: 'hidden' })

    // إزالة علاج له جرعة وتفاصيل: تحذير قبل الحفظ، والإلغاء لا يرسل شيئاً
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await choice(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي').uncheck()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('ميثيل بريدنيزولون وريدي · 1000 ملغ/يوم · 5 يوم · تفصيل اصطناعي', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(calls.updateRelapse, 1)
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حفظ مع الإزالة' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    assert.deepEqual(requestsOf(calls, 'updateRelapse')[1].json.therapies.map((row) => row.therapy), ['ivig'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('two doctors on one relapse: 409, independent edits merged, deleting a therapy the other side changed is an explicit choice; then an archived delete with the revision seen', async () => {
  const server = relapseServer({
    records: [relapse(5, { onset_date: '2026-04-01', therapies: [{ therapy: 'oral_steroid', dose_mg_per_day: 60, duration_days: 10, details: null }] })],
  })
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).fill('ملاحظتي الاصطناعية')
    await choice(page, 'علاج الانتكاسة', 'كورتيزون فموي').uncheck()
    server.change(5, { severity: 'moderate', therapies: [{ therapy: 'oral_steroid', dose_mg_per_day: 40, duration_days: 10, details: null }] })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حفظ مع الإزالة' }).click()
    const conflict = page.getByRole('alert', { name: 'تعارض مع تعديل آخر' })
    await conflict.getByText('شدة الانتكاسة: متوسط').waitFor()
    await conflict.getByText('ملاحظات: ملاحظتي الاصطناعية').waitFor()
    await conflict.getByText('علاج الانتكاسة: كورتيزون فموي: عدّلتماه بقيمتين مختلفتين').waitFor()
    assert.equal(await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).isDisabled(), true, 'nothing decided implicitly')
    await conflict.getByRole('radio', { name: /^قيمة المستخدم الآخر/ }).check()
    await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).click()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    const saved = server.state.records[0]
    assert.deepEqual([saved.severity, saved.notes, saved.therapies], ['moderate', 'ملاحظتي الاصطناعية', [{ therapy: 'oral_steroid', dose_mg_per_day: 40, duration_days: 10, details: null }]])
    const [stale, merged] = requestsOf(calls, 'updateRelapse').map((request) => request.json)
    assert.notEqual(stale.revision, merged.revision)

    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الانتكاسة' }).click()
    await page.getByRole('dialog').getByText('وتقييمه العصبي المرتبط', { exact: false }).waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الانتكاسة (مؤرشف) مع تقييمه المرتبط.').waitFor()
    await tabArea(page).getByText('لم تُسجَّل أي انتكاسة لهذا المريض في النظام.').waitFor()
    assert.equal(requestsOf(calls, 'deleteRelapse')[0].url.searchParams.get('revision'), saved.revision)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('none against an added trigger is one explicit list choice; a lost create is resent with the same key and not repeated', async () => {
  const server = relapseServer({ records: [relapse(6, { onset_date: '2026-03-01' })] })
  server.state.createPlan.push('saved-abort')
  const { context, page, calls, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await choice(page, 'العوامل المحرّضة', 'لا يوجد').check()
    server.change(6, { triggers: [{ trigger_factor: 'vaccine', details: null }] })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const conflict = page.getByRole('alert', { name: 'تعارض مع تعديل آخر' })
    await conflict.getByText('العوامل المحرّضة: قائمتان لا تُجمعان', { exact: false }).waitFor()
    await conflict.getByRole('radio', { name: 'قيمتي: لا يوجد' }).check()
    await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).click()
    assert.equal(await choice(page, 'العوامل المحرّضة', 'لقاح').isChecked(), false, 'never a contradictory list')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    assert.deepEqual(server.state.records[0].triggers, [{ trigger_factor: 'none', details: null }])

    await page.getByRole('button', { name: 'تسجيل انتكاسة جديدة' }).click()
    await page.getByLabel(/^تاريخ بدء الانتكاسة/).fill('2026-03-01')
    await page.getByRole('button', { name: 'حفظ الانتكاسة' }).click()
    await page.getByText('لم يتأكد حفظ سجل الانتكاسة.').waitFor()
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('سجل الانتكاسة كان قد حُفظ، ولم يتكرر.').waitFor()
    const [first, again] = requestsOf(calls, 'createRelapse')
    assert.equal(first.headers['idempotency-key'], again.headers['idempotency-key'])
    assert.equal(first.body, again.body)
    assert.equal(server.state.records.length, 2, 'same-day relapses are separate records, and the retry made none')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('409 and the latest copy cannot be read: not stuck, edits kept, no save on the old version, retry, leave after confirming', async () => {
  const server = relapseServer({ records: [relapse(7, { onset_date: '2026-02-01' })] })
  let failLatest = true
  const api = { ...server.api, relapse: (route) => (failLatest ? { status: 500, json: { message: 'خطأ.' } } : server.api.relapse(route)) }
  const { context, page, calls, errors } = await pageFor({ api })
  try {
    await openTab(page)
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).fill('ملاحظة محلية اصطناعية')
    server.change(7, { notes: 'من طبيب آخر' })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('وتعذّر جلب آخر نسخة', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'حفظ التعديلات' }).isDisabled(), true, 'no save on the old version')
    assert.equal(await page.getByRole('button', { name: 'إلغاء', exact: true }).isEnabled(), true, 'not pending')
    assert.equal(await page.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظة محلية اصطناعية')
    await page.getByRole('status').getByRole('button', { name: 'إعادة المحاولة' }).click()
    await until(page, () => calls.relapse === 2)
    await page.getByText('وتعذّر جلب آخر نسخة', { exact: false }).waitFor()

    // نجاح الإعادة يعرض المراجعة، ولا حفظ قبلها
    failLatest = false
    await page.getByRole('status').getByRole('button', { name: 'إعادة المحاولة' }).click()
    await page.getByRole('alert', { name: 'تعارض مع تعديل آخر' }).waitFor()
    assert.equal(requestsOf(calls, 'updateRelapse').length, 1)
    assert.equal(server.state.records[0].notes, 'من طبيب آخر')

    // المغادرة بتأكيد
    await page.getByRole('button', { name: 'إلغاء', exact: true }).click()
    await page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' }).getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('unsaved guard on leaving the tab; a viewer reads without editing; write refused (403) and an expired session save nothing; refused reading shows and keeps nothing', async () => {
  {
    const server = relapseServer({ permissions: DOCTOR, records: [relapse(8, { onset_date: '2026-01-05', notes: 'ملاحظة اصطناعية' })] })
    server.state.updatePlan.push({ status: 403, json: { message: 'غير مسموح.' } }, { status: 401, json: { message: 'غير مصادق.' } })
    const { context, page, calls, errors } = await pageFor({ api: server.api })
    try {
      await openTab(page)
      assert.equal(await items(page).nth(0).getByRole('button', { name: 'حذف سجل الانتكاسة' }).count(), 0, 'deleting needs patients.delete')
      await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
      await page.getByLabel('ملاحظات', { exact: true }).fill('تعديل لم يُحفظ')
      await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
      await page.getByText('لا تملك صلاحية تسجيل الانتكاسات أو تعديلها، فلم يُحفظ شيء.').waitFor()
      assert.equal(server.state.records[0].notes, 'ملاحظة اصطناعية')
      await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'اللقاحات' }).click()
      const guard = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
      await guard.waitFor()
      await guard.getByRole('button', { name: 'متابعة التعديل' }).click()
      assert.equal(page.url(), `${base}/patients/${PATIENT}/relapses`)
      assert.equal(await page.getByLabel('ملاحظات', { exact: true }).inputValue(), 'تعديل لم يُحفظ')
      assert.ok(calls.relapses >= 2, 'a refused write rechecks reading')
      // انتهاء الجلسة: لا يُحفظ شيء، والرسالة أو صفحة الدخول (الجلسة تُفرغ مع كل 401)
      await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
      await page.getByText('انتهت الجلسة، فلم يُحفظ سجل الانتكاسة.', { exact: false }).or(page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })).or(page.getByLabel('كلمة المرور', { exact: true })).first().waitFor()
      assert.equal(server.state.records[0].notes, 'ملاحظة اصطناعية')
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
  const server = relapseServer({ permissions: VIEWER, records: [relapse(9, { onset_date: '2026-01-05', notes: 'ملاحظة اصطناعية', severity: 'severe' })] })
  const { context, page, errors } = await pageFor({ api: server.api })
  try {
    await openTab(page)
    await items(page).nth(0).getByText('الشدة: شديد', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: /تسجيل انتكاسة جديدة|تعديل|استكمال التقييم|حذف سجل الانتكاسة/ }).count(), 0)
    server.state.denyRead = true
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.goto(`${base}/patients/${PATIENT}/relapses`)
    await page.getByText('لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.').waitFor()
    assert.equal(await tabArea(page).getByText(/شديد|ملاحظة اصطناعية/).count(), 0)
    await noPatientDataStored(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('treatments refused (403): no cached list, no new link, the saved historical link stays and is sent unchanged', async () => {
  const server = relapseServer({
    permissions: DOCTOR,
    treatments: [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab' })],
    records: [relapse(10, { onset_date: '2023-01-01', treatment_id: 9, treatment_name: 'Teriflunomide', treatment_deleted: true })],
  })
  let deny = false
  const api = { ...server.api, treatments: () => (deny ? { status: 403, json: { message: 'غير مسموح.' } } : { status: 200, json: { data: [treatmentRecord({ id: 5, medication_name: 'Ocrelizumab' })] } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  const select = () => page.getByLabel('العلاج المعدّل للمرض وقت الانتكاسة', { exact: true })
  try {
    await openTab(page)
    await page.getByRole('button', { name: 'تسجيل انتكاسة جديدة' }).click()
    await select().locator('option', { hasText: 'Ocrelizumab' }).waitFor({ state: 'attached' })
    assert.equal(await select().inputValue(), '', 'no current treatment assumed')
    await page.getByRole('button', { name: 'إلغاء', exact: true }).click()
    deny = true
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات المريض. الارتباط المحفوظ باقٍ، ولا يمكن ربط علاج جديد.').waitFor()
    assert.equal(await select().locator('option', { hasText: 'Ocrelizumab' }).count(), 0)
    assert.equal(await select().inputValue(), '9')
    await select().locator('option', { hasText: 'Teriflunomide' }).waitFor({ state: 'attached' })
    await page.getByLabel('ملاحظات', { exact: true }).fill('تصحيح اصطناعي')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    assert.equal(requestsOf(calls, 'updateRelapse').at(-1).json.treatment_id, 9)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('links: the overview relapses card opens the tab; a linked assessment opens its relapse record and stays read-only there', async () => {
  const server = relapseServer({ records: [relapse(11, { onset_date: '2026-04-02', assessment_date: '2026-04-03', edss_during: 4, assessment_id: 911, notes: 'ملاحظة الانتكاسة' })] })
  const api = {
    ...server.api,
    assessments: () => ({ status: 200, json: { data: [assessmentRecord({ id: 911, assessment_date: '2026-04-03', context: 'relapse', relapse_id: 11, edss: 4 })] } }),
  }
  const { context, page, errors } = await pageFor({ api })
  try {
    await page.goto(`${base}/patients/${PATIENT}`)
    await page.getByRole('link', { name: 'سجل الانتكاسات' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/relapses`)
    await page.goto(`${base}/patients/${PATIENT}/assessments`)
    await page.getByText('من انتكاسة: للعرض فقط').waitFor()
    await page.getByRole('link', { name: 'فتح سجل الانتكاسة' }).click()
    await page.waitForURL(`${base}/patients/${PATIENT}/relapses#relapse-11`)
    await items(page).nth(0).getByText('ملاحظة الانتكاسة').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('round 2: a treatment refused (403) while the confirmation is open is rechecked before sending; moving a dated assessment asks first; a record deleted elsewhere is not saved as active', async () => {
  let deny = false
  const ocrelizumab = treatmentRecord({ id: 5, medication_name: 'Ocrelizumab' })
  const server = relapseServer({
    permissions: DOCTOR,
    treatments: [ocrelizumab],
    records: [
      relapse(20, { onset_date: '2026-05-01', therapies: [{ therapy: 'oral_steroid', dose_mg_per_day: null, duration_days: null, details: 'تفصيل اصطناعي' }] }),
      relapse(21, { onset_date: '2026-06-01', assessment_date: '2026-06-03', assessment_record_date: '2026-06-02', edss_during: 3, assessment_id: 921, assessment_has_other_findings: true }),
      relapse(22, {
        onset_date: '2026-04-01',
        assessment_record_date: '2026-06-02',
        assessment_id: 922,
        assessment_has_other_findings: true,
        therapies: [{ therapy: 'iv_methylprednisolone', dose_mg_per_day: null, duration_days: null, details: 'تفصيل ثانٍ اصطناعي' }],
      }),
    ],
  })
  const updates = () => requestsOf(calls, 'updateRelapse')
  const formClosed = () => page.getByRole('heading', { name: 'تعديل سجل الانتكاسة' }).waitFor({ state: 'detached' })
  const api = { ...server.api, treatments: () => (deny ? { status: 403, json: { message: 'غير مسموح.' } } : { status: 200, json: { data: [ocrelizumab] } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  const reconnect = async () => {
    await context.setOffline(true)
    await context.setOffline(false)
  }
  try {
    await openTab(page)
    // 1. تاريخ تقييم الانتكاسة 2026-06-03 والتقييم المرتبط 2026-06-02 (بيانات سابقة): النقل من تاريخه الفعلي، والإلغاء لا يرسل شيئاً
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByText('تاريخ التقييم العصبي المرتبط المحفوظ', { exact: false }).waitFor()
    await page.getByLabel('تاريخ التقييم', { exact: true }).fill('2026-06-05')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('سيُنقل تاريخه كله من 2 حزيران 2026 إلى 5 حزيران 2026.').waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(updates().length, 0)
    // 3. التاريخ المدخل هو تاريخ التقييم الفعلي: لا تحذير، وطلب واحد
    await page.getByLabel('تاريخ التقييم', { exact: true }).fill('2026-06-02')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await formClosed()
    assert.deepEqual([updates().length, updates()[0].json.assessment_date], [1, '2026-06-02'])

    // 2. تاريخ تقييم الانتكاسة فارغ والتقييم مؤرَّخ 2026-06-02: لا يُتجاوز التأكيد، ومعه إزالة تفاصيل محفوظة في النافذة نفسها
    await items(page).nth(2).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('تاريخ التقييم', { exact: true }).fill('2026-06-05')
    await choice(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي').uncheck()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await dialog.getByText('سيُنقل تاريخه كله من 2 حزيران 2026 إلى 5 حزيران 2026.').waitFor()
    await dialog.getByText('تفصيل ثانٍ اصطناعي', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(updates().length, 1, 'nothing sent before confirming')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حفظ مع الإزالة' }).click()
    await formClosed()
    assert.equal(updates().length, 2, 'confirming sends once')
    assert.deepEqual([updates()[1].json.assessment_date, updates()[1].json.therapies], ['2026-06-05', []])

    // سجل حُذف (مؤرشفاً) من محطة أخرى أثناء فتحه: لا يُعرض نشطاً قابلاً للحفظ
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).fill('تعديل اصطناعي')
    server.state.records = server.state.records.filter((row) => row.id !== 21)
    await reconnect()
    await page.getByText('حُذف سجل الانتكاسة هذا (مؤرشفاً) من مكان آخر', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'حفظ التعديلات' }).isDisabled(), true)
    await page.getByRole('button', { name: 'إغلاق', exact: true }).click()
    await page.getByRole('button', { name: 'مغادرة دون حفظ' }).click()

    // ربط علاج من القائمة، ثم إزالة علاج له تفاصيل: نافذة التأكيد. تصل 403 للعلاجات أثناءها: لا إرسال
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    const select = page.getByLabel('العلاج المعدّل للمرض وقت الانتكاسة', { exact: true })
    await select.locator('option', { hasText: 'Ocrelizumab' }).waitFor({ state: 'attached' })
    await select.selectOption('5')
    await choice(page, 'علاج الانتكاسة', 'كورتيزون فموي').uncheck()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByRole('dialog').getByText('تفصيل اصطناعي', { exact: false }).waitFor()
    deny = true
    await reconnect()
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات المريض. الارتباط المحفوظ باقٍ، ولا يمكن ربط علاج جديد.').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'حفظ مع الإزالة' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على علاجات المريض، فلا يمكن ربط علاج جديد.', { exact: false }).waitFor()
    assert.equal(updates().length, 2, 'nothing sent with the refused link')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('round 4: a refused delete (403) keeps a readable record and rechecks reading; with reading refused too the records go; no repeated reads', async () => {
  const server = relapseServer({ records: [relapse(40, { onset_date: '2026-06-01' }), relapse(41, { onset_date: '2026-05-01' })] })
  const api = { ...server.api, deleteRelapse: () => ({ status: 403, json: { message: 'غير مسموح.' } }) }
  const { context, page, calls, errors } = await pageFor({ api })
  const removeFirst = async () => {
    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الانتكاسة' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
  }
  try {
    await openTab(page)
    let reads = calls.relapses
    await removeFirst()
    await page.getByText('لا تملك صلاحية حذف سجل الانتكاسة.').waitFor()
    await until(page, () => calls.relapses > reads)
    assert.deepEqual([await items(page).count(), server.state.records.length], [2, 2], 'not removed locally or on the server')
    await page.getByRole('dialog').getByRole('button', { name: 'إلغاء' }).click()

    server.state.denyRead = true
    reads = calls.relapses
    await removeFirst()
    await page.getByText('لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.').waitFor()
    assert.ok(calls.relapses > reads)
    assert.equal(await page.locator('#relapse-40, #relapse-41').count(), 0)
    const settled = calls.relapses
    await page.waitForTimeout(500)
    assert.equal(calls.relapses, settled, 'no repeated reads while refused')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('round 2: a read that started before a delete does not bring the deleted record back; a late reply after a refused read keeps nothing', async () => {
  const server = relapseServer({ records: [relapse(30, { onset_date: '2026-06-01' }), relapse(31, { onset_date: '2026-05-01' })] })
  const gates = []
  const hold = () => {
    let open
    gates.push(new Promise((resolve) => (open = resolve)))
    return open
  }
  const api = {
    ...server.api,
    // الرد يُحسب عند وصول الطلب، ويُرسل حين يُفتح بابه (إن وُجد)
    relapses: async (route) => {
      const reply = server.api.relapses(route)
      const gate = gates.shift()
      if (gate) await gate
      served++
      return reply
    },
  }
  let served = 0
  const { context, page, calls, errors } = await pageFor({ api })
  try {
    await openTab(page)
    await until(page, () => calls.relapses >= 1)
    // قراءة جارية تتضمن السجل 31، ثم حذفه: لا يعود بعد وصولها
    const release = hold()
    await context.setOffline(true)
    await context.setOffline(false)
    await until(page, () => calls.relapses >= 2)
    await items(page).nth(1).getByRole('button', { name: 'حذف سجل الانتكاسة' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الانتكاسة (مؤرشف) مع تقييمه المرتبط.').waitFor()
    await until(page, () => calls.relapses >= 3)
    release()
    await page.waitForTimeout(300)
    assert.equal(await items(page).count(), 1)
    assert.equal(await page.locator('#relapse-31').count(), 0)

    // رفض الكتابة (403) مرتين: قراءة التحقق الأولى بطيئة (بيانات)، والثانية مرفوضة. الرد المتأخر لا يعيد شيئاً
    server.state.updatePlan.push({ status: 403, json: { message: 'غير مسموح.' } }, { status: 403, json: { message: 'غير مسموح.' } })
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).fill('ملاحظة اصطناعية')
    const late = hold()
    const reads = calls.relapses
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('لا تملك صلاحية تسجيل الانتكاسات أو تعديلها، فلم يُحفظ شيء.').waitFor()
    await until(page, () => calls.relapses > reads)
    // رفض الكتابة وحده: ما يحق قراءته يبقى ظاهراً
    assert.equal(await page.locator('#relapse-30').count(), 1)
    server.state.denyRead = true
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.').waitFor()
    assert.equal(await page.getByRole('heading', { name: 'تعديل سجل الانتكاسة' }).count(), 0, 'the open form goes at once')
    assert.equal(await page.locator('#relapse-30').count(), 0)
    late()
    await until(page, () => served >= calls.relapses)
    const settled = calls.relapses
    await page.waitForTimeout(500)
    assert.equal(calls.relapses, settled, 'no repeated reads while refused')

    // مغادرة التبويب فعلاً (تحميل التبويب الآخر كسول، والتنقل انتقالي): المسار ومحتوى التبويب الآخر، ثم العودة
    const leave = async () => {
      await page.getByRole('link', { name: 'البيانات الشخصية', exact: true }).first().click()
      await page.waitForURL(`**/patients/${PATIENT}/personal`)
      await tabArea(page).getByRole('link', { name: 'تعديل البيانات' }).waitFor()
      assert.equal(await tabArea(page).getByText('لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.').count(), 0)
    }
    const back = async () => {
      const open = hold()
      const before = calls.relapses
      await page.getByRole('link', { name: 'الانتكاسات', exact: true }).first().click()
      await page.waitForURL(`**/patients/${PATIENT}/relapses`)
      await until(page, () => calls.relapses > before)
      await page.getByRole('status', { name: 'جارٍ تحميل سجل الانتكاسات' }).waitFor()
      assert.equal(await page.locator('#relapse-30').count(), 0, 'nothing comes back from memory while the new read waits')
      return open
    }
    await leave()
    ;(await back())()
    await page.getByText('لا تملك صلاحية الاطلاع على سجل الانتكاسات لهذا المريض.').waitFor()

    // عادت الصلاحية: قراءة جديدة تعرض آخر نسخة، دون إعادة تحميل التطبيق
    await leave()
    server.state.denyRead = false
    server.change(30, { notes: 'نسخة أحدث اصطناعية' })
    ;(await back())()
    await page.locator('#relapse-30').waitFor()
    await items(page).nth(0).getByRole('button', { name: 'التفاصيل' }).click()
    await page.getByText('نسخة أحدث اصطناعية').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('live relapses: on a synthetic patient — add without assessment, summary and alert, complete with EDSS, EDSS history, two stations merged, archived delete; cleans only what it made', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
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
  const name = `مريض انتكاسات اصطناعي ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
  let patientId = null
  let verified = false
  const made = new Set()
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const created = await call('POST', `${base}/api/patients`, {
      national_id: `08${serial}`, full_name: name, sex: 'male', hospital_id: 1, registration_date: today, diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    patientId = created.json.data.id
    const api = `${base}/api/patients/${patientId}`
    const patient = (await call('GET', api)).json.data
    assert.deepEqual([patient.id, patient.full_name], [patientId, name], 'the patient this run created')
    assert.equal((await call('GET', `${api}/relapses`)).json.data.length, 0, 'synthetic and empty')
    verified = true
    const summary = async () => (await call('GET', `${api}/summary`)).json.data
    const alerts = async () => (await call('GET', `${base}/api/alerts?patient_id=${patientId}&status=open&per_page=100`)).json.data.filter((row) => row.rule === 'relapse_unassessed')

    // 1. انتكاسة دون تقييم من الواجهة
    await page.goto(`${base}/patients/${patientId}/relapses`)
    await page.getByRole('heading', { name: 'الانتكاسات', exact: true }).waitFor()
    await page.getByRole('button', { name: 'تسجيل انتكاسة جديدة' }).click()
    await page.getByLabel(/^تاريخ بدء الانتكاسة/).fill(today)
    await choice(page, 'الأجهزة العصبية المصابة', 'بصري').check()
    await choice(page, 'العوامل المحرّضة', 'عدوى / حمى').check()
    await choice(page, 'العوامل المحرّضة', 'لقاح').check()
    await choice(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي').check()
    await detailsOf(page, 'علاج الانتكاسة', 'ميثيل بريدنيزولون وريدي').getByLabel('الجرعة (ملغ/يوم)').fill('1000')
    await page.getByRole('button', { name: 'حفظ الانتكاسة' }).click()
    await page.getByText('سُجّلت الانتكاسة.').waitFor()
    let [saved] = (await call('GET', `${api}/relapses`)).json.data
    made.add(saved.id)
    assert.deepEqual([saved.assessment_date, saved.edss_during, saved.triggers.length, saved.therapies[0].dose_mg_per_day], [null, null, 2, 1000])
    await items(page).nth(0).getByText('بانتظار التقييم').waitFor()
    assert.deepEqual([(await summary()).relapses.recorded_last_12m, (await summary()).relapses.last_onset_date], [1, today])
    assert.equal((await alerts()).length, 1, 'relapse_unassessed raised')

    // 2. استكمال التقييم بـ EDSS
    await items(page).nth(0).getByRole('button', { name: 'استكمال التقييم' }).click()
    await page.getByLabel('تاريخ التقييم').fill(today)
    await page.getByLabel('EDSS أثناء الانتكاسة').selectOption('3.5')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    ;[saved] = (await call('GET', `${api}/relapses`)).json.data
    assert.deepEqual([saved.assessment_date, saved.edss_during, saved.therapies[0].dose_mg_per_day], [today, 3.5, 1000])
    const history = (await summary()).edss.history
    assert.deepEqual(history.map((point) => [point.context, point.edss]), [['relapse', 3.5]], 'EDSS during in the EDSS history')
    assert.equal((await alerts()).length, 0, 'the alert is resolved once assessed')

    // 3. محطة أخرى تعدّل بعد فتح النموذج: 409 ثم الدمج
    await items(page).nth(0).getByRole('button', { name: 'تعديل' }).click()
    await page.getByLabel('ملاحظات', { exact: true }).fill('ملاحظتي الاصطناعية')
    const { revision, id: _id, ...rest } = saved
    const station = { ...rest, systems: saved.systems, triggers: saved.triggers, therapies: saved.therapies, severity: 'moderate', revision }
    assert.equal((await call('PUT', `${api}/relapses/${saved.id}`, station)).status, 200)
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const conflict = page.getByRole('alert', { name: 'تعارض مع تعديل آخر' })
    await conflict.getByText('شدة الانتكاسة: متوسط').waitFor()
    await conflict.getByRole('button', { name: 'دمج تعديلاتي مع آخر نسخة' }).click()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظت تعديلات سجل الانتكاسة.').waitFor()
    ;[saved] = (await call('GET', `${api}/relapses`)).json.data
    assert.deepEqual([saved.severity, saved.notes, saved.edss_during], ['moderate', 'ملاحظتي الاصطناعية', 3.5])

    // 4. الحذف المؤرشف: الانتكاسة وتقييمها خارج الملخص ومنحنى EDSS
    await items(page).nth(0).getByRole('button', { name: 'حذف سجل الانتكاسة' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'حذف السجل' }).click()
    await page.getByText('حُذف سجل الانتكاسة (مؤرشف) مع تقييمه المرتبط.').waitFor()
    made.delete(saved.id)
    assert.equal((await call('GET', `${api}/relapses`)).json.data.length, 0)
    const after = await summary()
    assert.deepEqual([after.relapses.recorded_last_12m, after.relapses.last_onset_date, after.edss.history.length], [0, null, 0])
    assert.deepEqual(errors, [])
  } finally {
    if (patientId !== null && verified) {
      const api = `${base}/api/patients/${patientId}`
      const rows = (await call('GET', `${api}/relapses`).catch(() => ({ json: { data: [] } }))).json?.data ?? []
      for (const row of rows.filter((item) => made.has(item.id))) await call('DELETE', `${api}/relapses/${row.id}?revision=${row.revision}`).catch(() => {})
      const removed = await call('DELETE', api).catch(() => ({ status: 0 }))
      assert.equal(removed.status, 204, 'the synthetic patient this run created is archived')
    }
    await context.close()
  }
})
