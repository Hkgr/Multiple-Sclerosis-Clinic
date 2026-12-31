// اختبارات ملف المريض السريري (المرحلة 3C): الرأس الثابت، والتبويبات الستة بمساراتها، والبيانات لكل مريض،
// والإضافة والتصحيح والحذف بالصلاحيات، وحماية العمل غير المحفوظ، والعرض على الشاشات المختلفة.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح (عدا الاختبار الحي الاختياري).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessmentRecord, attachment, base, diagnosticTest, getBrowser, pageFor, patientRecord, signedIn, summaryOf } from './helpers.mjs'

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const ADMIN = [...DOCTOR, 'patients.delete', 'users.manage', 'audit.view']
const NURSE = ['patients.view', 'care.manage']

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

/** ملخص مريض فيه كل الأقسام، بقيم اصطناعية */
const FULL_SUMMARY = summaryOf({
  edss: {
    current: { assessment_id: 3, date: '2026-11-02', context: 'visit', edss: 3.5 },
    previous: { assessment_id: 2, date: '2026-05-14', context: 'other', edss: 3 },
    change: 0.5,
    history: [
      { assessment_id: 1, date: '2025-03-01', context: 'baseline', edss: 2.5 },
      { assessment_id: 2, date: '2026-05-14', context: 'other', edss: 3 },
      { assessment_id: 3, date: '2026-11-02', context: 'visit', edss: 3.5 },
    ],
  },
  relapses: { recorded_total: 2, recorded_last_12m: 1, last_onset_date: '2026-08-20', before_registration: 3, in_12m_before_registration: 1 },
  treatment: { current: [{ id: 4, medication: 'Ocrelizumab', dose_regimen: '600 mg / 6 months', start_date: '2025-04-01' }], last_infusion_date: '2026-10-15' },
  mri: { last_scan_date: '2026-09-01', radiological_activity: 'active' },
  labs: [
    { code: 'WBC', unit: '×10³/µL', date: '2026-10-10', value: 5.4, qualitative_result: null },
    { code: 'HB', unit: 'g/dL', date: '2026-10-10', value: 12.8, qualitative_result: null },
    { code: 'PLT', unit: '×10³/µL', date: null, value: null, qualitative_result: null },
    { code: 'ALC', unit: '×10³/µL', date: '2026-10-10', value: 0, qualitative_result: null },
  ],
  last_visit: {
    id: 12,
    date: '2026-11-02',
    disease_status: 'stable',
    treatment_decision: 'continue',
    treatment_decision_other: null,
    clinical_notes: 'ملاحظة سريرية اصطناعية.',
    requested_tests: [{ code: 'mri', details: null }],
    requested_referrals: [],
  },
  next_follow_up: { date: '2027-01-15', time: '10:30' },
  last_education_date: '2026-11-02',
})

const OPEN_ALERTS = [
  { id: 1, level: 'warning', rule: 'mri_overdue', message: 'مضى أكثر من 12 شهراً على آخر رنين.', raised_at: '2026-12-01T08:00:00Z' },
  { id: 2, level: 'critical', rule: 'infusion_stopped', message: 'توقفت التسريبات.', raised_at: '2026-12-02T08:00:00Z' },
]

const tabsNav = (page) => page.getByRole('navigation', { name: 'أقسام ملف المريض' })
const tab = (page, name) => tabsNav(page).getByRole('link', { name })
/** التبويب الحالي: الانتقال إلى تبويب لم يُحمَّل بعد يبقي السابق ظاهراً حتى يكتمل تحميله */
const currentTab = (page, name) => tabsNav(page).locator('a[aria-current="page"]', { hasText: name })
const strip = (page) => page.getByRole('list', { name: 'الملخص السريري' }).or(page.locator('dl[aria-label="الملخص السريري"]'))
const panel = (page, name) => page.getByRole('region', { name })
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const fact = (scope, label) => scope.locator('dt', { hasText: new RegExp(`^${escape(label)}$`) }).locator('xpath=following-sibling::dd[1]')
const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const heading = (page, name = 'مريضة اختبار اصطناعية') => page.getByRole('heading', { name, level: 1 })

/** ينتظر شرطاً على الطلبات المُحاكاة (حتى 5 ثوانٍ) */
async function eventually(condition, message) {
  for (let waited = 0; waited < 5000; waited += 50) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

async function open(page, path = '') {
  await page.goto(`${base}/patients/142${path}`)
  await heading(page).waitFor()
}

test('tabs: one route each, direct URLs, back and forward, lazy data per tab, generic title, no national ID in the URL', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      summary: () => ({ status: 200, json: { data: FULL_SUMMARY } }),
      alerts: () => ({ status: 200, json: { data: OPEN_ALERTS, meta: { total: 2 } } }),
    },
  })
  try {
    await open(page)
    assert.equal(await page.title(), 'ملف المريض | عيادة التصلب المتعدد')
    // النظرة العامة لا تطلب بيانات التبويبات الأخرى
    await panel(page, 'مؤشر الإعاقة EDSS').waitFor()
    assert.equal(calls.assessments + calls.diagnosticTests + calls.attachments + calls.visits + calls.treatments + calls.infusions + calls.labs + calls.vaccines + calls.pregnancies + calls.relapses, 0, 'other tabs load only when opened')
    assert.equal(requestsTo(calls, 'alerts')[0].url.search, '?patient_id=142&status=open&per_page=100')

    // بترتيب WORKSPACE_TABS
    const names = ['نظرة عامة', 'البيانات الشخصية', 'التاريخ المرضي والتشخيص', 'الزيارات الطبية', 'العلاجات الدوائية', 'جلسات التسريب', 'التحاليل المخبرية', 'اللقاحات', 'الحمل والصحة الإنجابية', 'الانتكاسات', 'الفحوص التشخيصية', 'التقييم العصبي وEDSS', 'المرفقات', 'المواعيد']
    assert.deepEqual((await tabsNav(page).getByRole('link').allInnerTexts()).map((text) => text.trim()), names)
    await currentTab(page, 'نظرة عامة').waitFor()

    const paths = ['', '/personal', '/clinical-history', '/visits', '/treatments', '/infusions', '/labs', '/vaccinations', '/pregnancy', '/relapses', '/diagnostic-tests', '/assessments', '/attachments', '/appointments']
    for (const [index, name] of names.entries()) {
      await tab(page, name).click()
      await page.waitForURL(`${base}/patients/142${paths[index]}`)
      await currentTab(page, name).waitFor()
      // الرأس ثابت في كل تبويب
      await heading(page).waitFor()
      assert.equal(page.url().includes('00012345678'), false)
    }
    await page.getByRole('heading', { name: 'المواعيد', level: 2 }).waitFor()
    assert.equal(calls.attachments >= 1 && calls.assessments >= 1 && calls.diagnosticTests >= 1 && calls.visits >= 1 && calls.treatments >= 1 && calls.infusions >= 1, true)
    assert.equal(calls.visit, 0, 'the visits tab reads the list only, never each visit')
    assert.equal(calls.treatment, 0, 'the treatments tab reads the list only, never each treatment')
    assert.equal(calls.infusion, 0, 'the infusions tab reads the list only, never each session')
    assert.equal(calls.relapses >= 1 && calls.relapse === 0, true, 'the relapses tab reads the list only, never each relapse')

    // الرجوع والتقدم في المتصفح
    await page.goBack()
    await page.waitForURL(`${base}/patients/142/attachments`)
    await page.getByRole('region', { name: 'مرفقات المريض' }).waitFor()
    await page.goBack()
    await page.waitForURL(`${base}/patients/142/assessments`)
    await panel(page, 'مسار EDSS').waitFor()
    await page.goBack()
    await page.waitForURL(`${base}/patients/142/diagnostic-tests`)
    await panel(page, 'سجل الفحوص').waitFor()
    await page.goForward()
    await page.waitForURL(`${base}/patients/142/assessments`)
    await panel(page, 'سجل التقييمات').waitFor()

    // رابط مباشر لكل تبويب، ومقطع غير معروف يعود إلى النظرة العامة
    await page.goto(`${base}/patients/142/clinical-history`)
    await panel(page, 'سجل التشخيصات').waitFor()
    await page.goto(`${base}/patients/142/no-such-tab`)
    await page.waitForURL(`${base}/patients/142`)
    await panel(page, 'الحالة السريرية الحالية').waitFor()

    // التعديل والطباعة باقيان في مساريهما
    await page.goto(`${base}/patients/142/edit`)
    await page.getByRole('heading', { name: 'تعديل بيانات المريض' }).waitFor()
    assert.equal(await tabsNav(page).count(), 0)
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(stored.includes('اصطناعية') || stored.includes('00012345678'), false, 'nothing clinical in browser storage')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('overview and header: recorded values, explicit zero, not recorded, alerts by level, EDSS chart with tooltip and table', async () => {
  const { context, page, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      summary: () => ({ status: 200, json: { data: FULL_SUMMARY } }),
      alerts: () => ({ status: 200, json: { data: OPEN_ALERTS, meta: { total: 2 } } }),
    },
  })
  try {
    await open(page)
    const clinical = page.locator('dl[aria-label="الملخص السريري"]')
    await fact(clinical, 'EDSS الحالي').getByText('3.5').waitFor()
    assert.match(await fact(clinical, 'EDSS السابق').innerText(), /3\.0/)
    assert.match(await fact(clinical, 'التغيّر في EDSS').innerText(), /\+0\.5/)
    assert.match(await fact(clinical, 'العلاج الحالي (DMT)').innerText(), /Ocrelizumab/)
    assert.match(await fact(clinical, 'موعد المتابعة القادم').innerText(), /15 كانون الثاني 2027[\s\S]*10:30/)
    assert.match(await fact(clinical, 'التنبيهات المفتوحة').innerText(), /2/)
    // الهوية: الرقم الوطني مقنّع في الرأس، والتشخيص والنمط
    const identity = await page.locator('dl[aria-label="هوية المريض"]').innerText()
    assert.equal(identity.includes('00012345678'), false)
    assert.match(identity, /678/)

    // التنبيهات: الحرج أولاً، بالمستوى والقاعدة ونص الخادم
    const alerts = panel(page, 'تنبيهات السلامة')
    await alerts.getByText('توقفت التسريبات.').waitFor()
    const items = await alerts.getByRole('listitem').allInnerTexts()
    assert.match(items[0], /حرِج · موعد تسريب رغم قرار الإيقاف[\s\S]*توقفت التسريبات/)
    assert.match(items[1], /تنبيه · MRI متأخر/)

    // التحاليل: الصفر قيمة مسجّلة، والفارغ «لم يُسجَّل»، والوحدات من الخادم
    const labs = panel(page, 'آخر التحاليل')
    const rows = await labs.locator('tbody tr').allInnerTexts()
    assert.match(rows[0], /WBC[\s\S]*5\.4[\s\S]*×10³\/µL/)
    assert.match(rows[2], /PLT[\s\S]*لم يُسجَّل/)
    assert.match(rows[3], /ALC[\s\S]*\b0\b[\s\S]*×10³\/µL/)

    // الانتكاسات: المسجّلة في النظام منفصلة عن تاريخ ما قبل التسجيل، ولا تفسير لغياب السجلات
    const relapses = await panel(page, 'الانتكاسات').innerText()
    assert.match(relapses, /لا تُحتسب الانتكاسة الكاذبة/)
    assert.match(relapses, /قبل التسجيل\s*3/)
    assert.match(await panel(page, 'الرنين المغناطيسي').innerText(), /نشط/)

    // المنحنى: نقطة لكل قيمة، وتلميح بالمصدر والقيمة السابقة عند التركيز
    const edss = panel(page, 'مؤشر الإعاقة EDSS')
    assert.equal(await edss.locator('svg circle.fill-myelin-600').count(), 3)
    await edss.locator('svg circle[tabindex="0"]').focus()
    await page.keyboard.press('End')
    const tooltip = await edss.getByRole('status').innerText()
    assert.match(tooltip, /3\.5/)
    assert.match(tooltip, /زيارة/)
    assert.match(tooltip, /3\.0/)
    assert.doesNotMatch(await edss.innerText(), /تحسّن|تدهور|تحسن/)
    await edss.getByText('عرض قيم EDSS كجدول').click()
    const table = await edss.getByRole('table').locator('tbody tr').allInnerTexts()
    assert.equal(table.length, 3)
    assert.match(table[0], /أول قيمة/)
    assert.match(table[2], /\+0\.5/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('overview: an empty record says so, the clinical summary fails and retries on its own', async () => {
  const empty = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), summary: () => ({ status: 200, json: { data: summaryOf({ diagnosis: null, follow_up_status: null }) } }) },
  })
  try {
    await open(empty.page)
    await empty.page.getByText('لا توجد قيم EDSS مسجّلة لهذا المريض بعد.').waitFor()
    assert.equal(await empty.page.locator('figure svg circle').count(), 0)
    await panel(empty.page, 'تنبيهات السلامة').getByText('لا تنبيهات مفتوحة لهذا المريض.').waitFor()
    assert.match(await panel(empty.page, 'الانتكاسات').innerText(), /لا انتكاسات مسجّلة في النظام/)
    assert.equal(await panel(empty.page, 'آخر التحاليل').getByText('لم يُسجَّل').count(), 4)
    const clinical = empty.page.locator('dl[aria-label="الملخص السريري"]')
    assert.match(await fact(clinical, 'آخر زيارة').innerText(), /لا زيارات مسجّلة/)
    assert.match(await fact(clinical, 'موعد المتابعة القادم').innerText(), /لا موعد مجدول/)
    assert.deepEqual(empty.errors, [])
  } finally {
    await empty.context.close()
  }

  const failing = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), summary: (route, count) => (count <= 3 ? 'abort' : { status: 200, json: { data: FULL_SUMMARY } }) },
  })
  try {
    await open(failing.page)
    // الهوية ظاهرة رغم فشل الملخص، والخطأ عربي دون تفاصيل تقنية
    await failing.page.getByText('تعذّر تحميل الملخص السريري.', { exact: false }).first().waitFor({ timeout: 15000 })
    assert.doesNotMatch(await failing.page.locator('main').innerText(), /ERR_|Network Error|stack/i)
    await failing.page.getByRole('button', { name: 'إعادة المحاولة' }).first().click()
    await fact(failing.page.locator('dl[aria-label="الملخص السريري"]'), 'EDSS الحالي').getByText('3.5').waitFor()
    await panel(failing.page, 'مؤشر الإعاقة EDSS').locator('figure svg').waitFor()
  } finally {
    await failing.context.close()
  }
})

test('personal: allergies stand out in three distinct states, national ID on request, edit through the edit page', async () => {
  const states = [
    [patientRecord(), /حساسية دوائية مسجّلة[\s\S]*Penicillin · طفح/],
    [patientRecord({ allergies: [], no_known_allergies: true }), /لا توجد حساسية دوائية معروفة \(سُئل المريض\)/],
    [patientRecord({ allergies: [], no_known_allergies: null }), /الحساسية الدوائية لم تُسجَّل بعد: لا يُفترض أنه بلا حساسية/],
  ]
  for (const [record, expected] of states) {
    const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patient: () => ({ status: 200, json: { data: record } }) } })
    try {
      await open(page, '/personal')
      assert.match(await page.getByRole('region', { name: 'الحساسية الدوائية' }).innerText(), expected)
      if (record === states[0][0]) {
        const main = page.getByRole('main')
        assert.equal((await main.innerText()).includes('00012345678'), false)
        await page.getByRole('button', { name: 'إظهار' }).click()
        const sheet = page.locator('#patient-tab')
        await fact(sheet, 'الرقم الوطني').getByText('00012345678').waitFor()
        await page.getByRole('button', { name: 'إخفاء' }).click()
        assert.equal((await main.innerText()).includes('00012345678'), false)
        assert.equal(await fact(sheet, 'تاريخ التسجيل').innerText(), 'آذار 2024')
        assert.equal(await fact(sheet, 'الطول').innerText(), '165.5 سم')
        assert.equal(await fact(sheet, 'علب-سنة').innerText(), '0')
        // التعديل في صفحة التعديل نفسها، من الرأس ومن التبويب
        const edits = page.getByRole('link', { name: 'تعديل البيانات' })
        assert.equal(await edits.count(), 2)
        for (const link of await edits.all()) assert.equal(await link.getAttribute('href'), '/patients/142/edit')
      }
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

/** ما يعيده POST /diagnoses: التشخيص الجديد حالي، والسابق باقٍ في السجل غير حالي */
function withNewDiagnosis(record, body) {
  return { ...record, diagnoses: [{ id: 32, is_current: true, diagnosis_date_precision: 'day', findings: [], ...body }, ...record.diagnoses.map((row) => ({ ...row, is_current: false }))] }
}

test('clinical history: current and past diagnoses, correcting the current one, a new diagnosis keeps the history and retries once', async () => {
  let record = patientRecord()
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      patient: () => ({ status: 200, json: { data: record } }),
      updateDiagnosis: (route) => {
        const body = route.request().postDataJSON()
        record = { ...record, diagnoses: record.diagnoses.map((row) => (row.is_current ? { ...row, ...body } : row)) }
        return { status: 200, json: { data: record } }
      },
      // المحاولة الأولى تنقطع بعد الإرسال، والثانية بالمفتاح نفسه تنجح
      createDiagnosis: (route, count) => {
        if (count === 1) return 'abort'
        record = withNewDiagnosis(record, route.request().postDataJSON())
        return { status: 201, json: { data: record } }
      },
    },
  })
  try {
    await open(page, '/clinical-history')
    const history = panel(page, 'سجل التشخيصات')
    await history.getByRole('listitem').first().waitFor()
    const entries = await history.getByRole('listitem').allInnerTexts()
    assert.equal(entries.length, 2)
    assert.match(entries[0], /التصلب المتعدد \(MS\)[\s\S]*RRMS[\s\S]*الحالي[\s\S]*أيار 2021/)
    assert.match(entries[1], /متلازمة سريرية معزولة \(CIS\)[\s\S]*سابق[\s\S]*2019/)
    await panel(page, 'التشخيص الحالي وأساسه').getByText('حول البطينات').waitFor()

    // التصحيح: PUT على التشخيص الحالي نفسه، دون إضافة إلى السجل
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    const form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: 'غير نشط' }).check()
    const summariesBefore = calls.summary
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await page.getByText('حُفظ تصحيح التشخيص الحالي.').waitFor()
    const put = requestsTo(calls, 'updateDiagnosis')[0]
    assert.equal(put.url.pathname, '/api/patients/142/diagnoses/31')
    assert.equal(put.json.disease_activity, 'inactive')
    assert.equal(await form.count(), 0)
    // الرأس والنظرة العامة تُحدَّث بعد التعديل
    await eventually(() => calls.summary > summariesBefore, 'the clinical summary is refreshed after the change')

    // تشخيص جديد: النموذج فارغ، والتحقق في المتصفح أولاً
    await page.getByRole('button', { name: 'تسجيل تشخيص جديد' }).click()
    const fresh = page.getByRole('form', { name: 'تسجيل تشخيص جديد' })
    assert.equal(await fresh.getByRole('combobox', { name: /^التشخيص/ }).inputValue(), '')
    await fresh.getByRole('button', { name: 'تسجيل التشخيص الجديد' }).click()
    assert.equal(calls.createDiagnosis, 0, 'nothing is sent while invalid')
    await fresh.getByRole('combobox', { name: /^التشخيص/ }).selectOption('ms')
    await fresh.getByRole('radio', { name: /SPMS/ }).check()
    await fresh.getByRole('button', { name: 'تسجيل التشخيص الجديد' }).click()
    await page.getByText('لم يتأكد تسجيل التشخيص الجديد.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('سُجّل التشخيص الجديد، وبقي السابق في سجل التشخيصات.').waitFor()
    const posts = requestsTo(calls, 'createDiagnosis')
    assert.equal(posts.length, 2)
    assert.ok(posts[0].headers['idempotency-key'])
    assert.equal(posts[1].headers['idempotency-key'], posts[0].headers['idempotency-key'], 'the retry reuses the same attempt')
    assert.equal(posts[1].body, posts[0].body)
    assert.equal(posts[0].json.phenotype, 'spms')

    const after = await history.getByRole('listitem').allInnerTexts()
    assert.equal(after.length, 3, 'the earlier diagnoses stay in the history')
    assert.match(after[0], /SPMS[\s\S]*الحالي/)
    assert.equal(after.filter((entry) => /الحالي/.test(entry)).length, 1, 'exactly one current diagnosis')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('unsaved changes: leaving a dirty form asks first, staying keeps the values, a clean form leaves freely', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await open(page, '/assessments')
    await page.getByRole('button', { name: 'إضافة تقييم عصبي' }).click()
    const form = page.getByRole('form', { name: 'إضافة تقييم عصبي' })
    await form.getByLabel('SDMT (إجابات صحيحة)').fill('51')

    // التنقل إلى تبويب آخر يطلب التأكيد، والبقاء يحفظ القيم
    await tab(page, 'المرفقات').click()
    const dialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(page.url(), `${base}/patients/142/assessments`)
    assert.equal(await form.getByLabel('SDMT (إجابات صحيحة)').inputValue(), '51')

    // إغلاق النموذج نفسه يطلب التأكيد أيضاً
    await form.getByRole('button', { name: 'إلغاء' }).click()
    await page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' }).getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(await form.count(), 1)

    // المغادرة بعد التأكيد
    await tab(page, 'المرفقات').click()
    await page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' }).getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await page.waitForURL(`${base}/patients/142/attachments`)
    assert.equal(calls.createAssessment, 0)

    // نموذج نظيف لا يطلب تأكيداً
    await tab(page, 'التقييم العصبي وEDSS').click()
    await page.getByRole('button', { name: 'إضافة تقييم عصبي' }).click()
    await tab(page, 'نظرة عامة').click()
    await page.waitForURL(`${base}/patients/142`)
  } finally {
    await context.close()
  }
})

const TESTS = [
  diagnosticTest({ id: 5, test_type: 'aqp4_igg', result: 'positive', method: 'cba', test_date: '2026-02-01' }),
  diagnosticTest({ id: 4, test_type: 'oct', rnfl_right_um: 92, rnfl_left_um: 88.5, test_date: '2025-12-01', notes: 'ملاحظة اصطناعية' }),
  diagnosticTest({ id: 3, test_type: 'csf_ocb', result: 'absent', test_date: '2025-01-10' }),
  diagnosticTest({ id: 2, test_type: 'csf_ocb', result: 'present', test_date: '2024-01-10' }),
]

test('diagnostic tests: latest per type and full history, add with a stable key, no repeat after a positive result, correct, delete only with permission', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      diagnosticTests: () => ({ status: 200, json: { data: TESTS } }),
      createDiagnosticTest: (route, count) =>
        count === 1
          ? { status: 422, json: { message: 'invalid', errors: { test_type: ['لا يُعاد هذا الفحص بعد نتيجة إيجابية سابقة.'] } } }
          : { status: 201, json: { data: diagnosticTest({ id: 61, ...route.request().postDataJSON() }) } },
    },
  })
  try {
    await open(page, '/diagnostic-tests')
    const latest = panel(page, 'أحدث نتيجة لكل فحص')
    await latest.getByRole('article', { name: 'OCB في CSF' }).waitFor()
    assert.match(await latest.getByRole('article', { name: 'OCB في CSF' }).innerText(), /غائبة[\s\S]*10 كانون الثاني 2025[\s\S]*2 نتائج/)
    assert.match(await latest.getByRole('article', { name: 'AQP4-IgG' }).innerText(), /إيجابي[\s\S]*CBA/)
    assert.match(await latest.getByRole('article', { name: 'OCT: سماكة RNFL' }).innerText(), /RNFL يمين: 92 µm[\s\S]*RNFL يسار: 88.5 µm/)
    assert.doesNotMatch(await latest.getByRole('article', { name: 'OCT: سماكة RNFL' }).innerText(), /النتيجة لم تُسجَّل/)
    assert.match(await latest.getByRole('article', { name: 'MOG-IgG' }).innerText(), /لم يُسجَّل هذا الفحص/)
    const rows = await panel(page, 'سجل الفحوص').locator('tbody tr').allInnerTexts()
    assert.equal(rows.length, 4)
    // الطبيب يصحح ولا يحذف (الحذف لـ patients.delete)
    assert.equal(await page.getByRole('button', { name: /^حذف / }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /^تصحيح / }).count(), 4)

    // فحص نتيجته إيجابية: لا يُضاف ثانٍ، ويُعرض تصحيح السجل الموجود
    await page.getByRole('button', { name: 'إضافة نتيجة فحص' }).click()
    const form = page.getByRole('form', { name: 'إضافة نتيجة فحص' })
    await form.getByRole('combobox', { name: /^الفحص/ }).selectOption('aqp4_igg')
    await form.getByText('وهو لا يُعاد بعدها وفق قواعد النظام', { exact: false }).waitFor()
    assert.equal(await form.getByRole('button', { name: 'حفظ الفحص' }).isDisabled(), true)

    // فحص آخر: النتيجة أو القيمة مطلوبة، و«لم يُجرَ» يخفي القيم
    await form.getByRole('combobox', { name: /^الفحص/ }).selectOption('mog_igg')
    await form.getByRole('button', { name: 'حفظ الفحص' }).click()
    await form.getByText('أدخل نتيجة الفحص أو قيمته.').waitFor()
    assert.equal(calls.createDiagnosticTest, 0)
    await form.getByRole('radio', { name: 'لم يُجرَ / غير متوفر' }).check()
    assert.equal(await form.getByLabel('تاريخ الفحص').count(), 0)
    await form.getByRole('radio', { name: 'سلبي' }).check()
    await form.getByRole('radio', { name: 'CBA' }).check()
    await form.getByLabel('تاريخ الفحص').fill('2026-03-01')

    // رفض الخادم بقاعدة عدم الإعادة: الرسالة فوق النموذج، ولا شيء محفوظ
    await form.getByRole('button', { name: 'حفظ الفحص' }).click()
    await form.getByText('لم يُحفظ الفحص. لا يُعاد هذا الفحص بعد نتيجة إيجابية سابقة.').waitFor()
    await form.getByRole('button', { name: 'حفظ الفحص' }).click()
    await page.getByText('حُفظت نتيجة الفحص.').waitFor()
    const posts = requestsTo(calls, 'createDiagnosticTest')
    assert.deepEqual(posts[1].json, { test_type: 'mog_igg', result: 'negative', method: 'cba', test_date: '2026-03-01' })
    assert.ok(posts[1].headers['idempotency-key'])
    assert.notEqual(posts[1].headers['idempotency-key'], posts[0].headers['idempotency-key'], 'a refused attempt is not reused')
    assert.equal(await form.count(), 0)
    await eventually(() => calls.diagnosticTests >= 2, 'the list is refreshed after saving')

    // التصحيح: كل الحقول، و«لم يُجرَ» يمسح الطريقة والتاريخ
    await page.getByRole('button', { name: 'تصحيح AQP4-IgG بتاريخ 1 شباط 2026' }).click()
    const correct = page.getByRole('form', { name: 'تصحيح AQP4-IgG' })
    assert.equal(await correct.getByRole('radio', { name: 'إيجابي' }).isChecked(), true)
    await correct.getByRole('radio', { name: 'لم يُجرَ / غير متوفر' }).check()
    await correct.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await page.getByText('حُفظ تصحيح الفحص.').waitFor()
    const put = requestsTo(calls, 'updateDiagnosticTest')[0]
    assert.equal(put.url.pathname, '/api/patients/142/diagnostic-tests/5')
    assert.deepEqual(put.json, { test_type: 'aqp4_igg', result: 'not_done', method: null, test_date: null, kflc_index: null, rnfl_right_um: null, rnfl_left_um: null, notes: null })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // الحذف لمن يملك patients.delete، بعد تأكيد، والإلغاء لا يرسل شيئاً
  const admin = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(ADMIN), diagnosticTests: () => ({ status: 200, json: { data: TESTS } }) } })
  try {
    await open(admin.page, '/diagnostic-tests')
    await admin.page.getByRole('button', { name: 'حذف OCT: سماكة RNFL بتاريخ 1 كانون الأول 2025' }).click()
    const dialog = admin.page.getByRole('dialog', { name: 'حذف سجل الفحص' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(admin.calls.deleteDiagnosticTest, 0)
    await admin.page.getByRole('button', { name: 'حذف OCT: سماكة RNFL بتاريخ 1 كانون الأول 2025' }).click()
    await dialog.getByRole('button', { name: 'حذف السجل' }).click()
    await admin.page.getByText('حُذف سجل الفحص.').waitFor()
    assert.equal(requestsTo(admin.calls, 'deleteDiagnosticTest')[0].url.pathname, '/api/patients/142/diagnostic-tests/4')
  } finally {
    await admin.context.close()
  }
})

const ASSESSMENTS = [
  assessmentRecord({ id: 3, assessment_date: '2026-11-02', context: 'visit', visit_id: 12, edss: 3.5, fs_pyramidal: 2, assessor: { id: 3, name: 'طبيب تجريبي' }, assessed_by: 3 }),
  assessmentRecord({ id: 4, assessment_date: '2026-07-01', context: 'other', edss: null, sdmt_correct: 48, assessor: { id: 3, name: 'طبيب تجريبي' }, assessed_by: 3 }),
  assessmentRecord({ id: 2, assessment_date: '2026-05-14', context: 'other', edss: 0, fs_visual: 0, rapd: false }),
  assessmentRecord({ id: 1, assessment_date: '2025-03-01', context: 'baseline', edss: 2.5 }),
]

test('assessments: chart of recorded EDSS only (zero is a value, missing is not), all sources, linked ones read-only, add, edit with every field, delete with permission', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), assessments: () => ({ status: 200, json: { data: ASSESSMENTS } }) },
  })
  try {
    await open(page, '/assessments')
    const chart = panel(page, 'مسار EDSS')
    await chart.locator('figure svg').waitFor()
    assert.equal(await chart.locator('figure svg circle.fill-myelin-600').count(), 3, 'three recorded values; the assessment without EDSS is not plotted')
    await chart.getByText('عرض قيم EDSS كجدول').click()
    const table = await chart.getByRole('table').locator('tbody tr').allInnerTexts()
    assert.deepEqual(table.map((row) => row.split('\t')[1]), ['2.5', '0.0', '3.5'])
    assert.match(table[1], /−2\.5/)
    assert.match(await chart.innerText(), /لا يظهر، ولا يُعدّ صفراً/)

    const history = panel(page, 'سجل التقييمات')
    const items = history.locator('ol > li')
    assert.equal(await items.count(), 4)
    assert.match(await items.nth(0).innerText(), /زيارة[\s\S]*من زيارة: للعرض فقط[\s\S]*الفاحص: طبيب تجريبي[\s\S]*3\.5[\s\S]*\+3\.5/)
    assert.match(await items.nth(1).innerText(), /لم تُسجَّل/)
    assert.match(await items.nth(2).innerText(), /0\.0/)
    assert.match(await items.nth(3).innerText(), /التقييم الأساسي[\s\S]*الفاحص: لم يُسجَّل/)
    // المرتبط بزيارة للعرض فقط: تعديل للمستقلة فقط، ولا حذف للطبيب
    assert.equal(await items.nth(0).getByRole('button', { name: /^تعديل/ }).count(), 0)
    assert.equal(await history.getByRole('button', { name: /^تعديل/ }).count(), 3)
    assert.equal(await history.getByRole('button', { name: /^حذف/ }).count(), 0)
    // كل القيم عند الطلب، والفارغ «—» لا صفر
    await items.nth(2).getByRole('button', { name: 'كل القيم' }).click()
    const details = await items.nth(2).innerText()
    assert.match(details, /البصري\s*0/)
    assert.match(details, /الهرمي\s*—/)
    assert.match(details, /RAPD\s*لا/)

    // إضافة: مصدر التقييم (أساسي أو آخر)، والمفتاح ثابت للمحاولة
    await page.getByRole('button', { name: 'إضافة تقييم عصبي' }).click()
    const form = page.getByRole('form', { name: 'إضافة تقييم عصبي' })
    await form.getByRole('radio', { name: 'أخرى' }).waitFor()
    // المصدر المستقل فقط: الزيارة والتسريبة والانتكاسة تُسجَّل من وحداتها
    assert.equal(await form.getByRole('radio', { name: 'التقييم الأساسي' }).isChecked(), true)
    for (const source of ['زيارة', 'تسريب', 'انتكاسة']) assert.equal(await form.getByRole('radio', { name: source, exact: true }).count(), 0, source)
    await form.getByRole('radio', { name: 'أخرى' }).check()
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByText('أدخل نتيجة واحدة على الأقل', { exact: false }).waitFor()
    assert.equal(calls.createAssessment, 0)
    await form.getByRole('radio', { name: '2.0', exact: true }).check()
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('حُفظ التقييم العصبي.').waitFor()
    const post = requestsTo(calls, 'createAssessment')[0]
    assert.equal(post.json.context, 'other')
    assert.equal(post.json.edss, 2)
    assert.equal(post.json.assessment_date, today)
    assert.ok(post.headers['idempotency-key'])
    await eventually(() => calls.assessments >= 2 && calls.summary >= 2, 'assessments and the header summary are refreshed')

    // تعديل مستقل: PUT بكل الحقول، والفارغ null، والفاحص المحفوظ باقٍ
    await history.getByRole('button', { name: 'تعديل التقييم بتاريخ 1 تموز 2026' }).click()
    const edit = page.getByRole('form', { name: 'تعديل التقييم العصبي' })
    assert.equal(await edit.getByLabel('SDMT (إجابات صحيحة)').inputValue(), '48')
    await edit.getByLabel('SDMT (إجابات صحيحة)').fill('50')
    await edit.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل التقييم.').waitFor()
    const put = requestsTo(calls, 'updateAssessment')[0]
    assert.equal(put.url.pathname, '/api/patients/142/assessments/4')
    assert.equal(put.json.sdmt_correct, 50)
    assert.equal(put.json.assessed_by, 3)
    assert.equal(put.json.context, 'other')
    assert.equal(put.json.edss, null)
    assert.equal(put.json.fs_pyramidal, null)
    assert.equal(put.json.t25fw_unable, false)
    assert.equal(Object.keys(put.json).length, 29, 'every field is sent')
    assert.equal(calls.createAssessment, 1, 'editing never creates')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // نقطة واحدة تُرسم وحدها في الوسط، ولا قيم: رسالة دون منحنى
  const single = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(ADMIN), assessments: () => ({ status: 200, json: { data: [ASSESSMENTS[3]] } }) } })
  try {
    await open(single.page, '/assessments')
    const circle = single.page.locator('figure svg circle.fill-myelin-600')
    await circle.waitFor()
    assert.equal(await circle.count(), 1)
    const [cx, width] = await single.page.evaluate(() => {
      const svg = document.querySelector('figure svg')
      return [Number(svg.querySelector('circle.fill-myelin-600').getAttribute('cx')), Number(svg.getAttribute('viewBox').split(' ')[2])]
    })
    assert.ok(Math.abs(cx - (34 + (width - 52) / 2)) < 2, 'a single value sits in the middle of the time axis')
    assert.equal(await single.page.locator('figure svg path').count(), 0, 'no line for a single value')
    // المدير يحذف المستقل بعد تأكيد
    await single.page.getByRole('button', { name: 'حذف التقييم بتاريخ 1 آذار 2025' }).click()
    await single.page.getByRole('dialog', { name: 'حذف التقييم العصبي' }).getByRole('button', { name: 'حذف التقييم' }).click()
    await single.page.getByText('حُذف التقييم.').waitFor()
    assert.equal(requestsTo(single.calls, 'deleteAssessment')[0].url.pathname, '/api/patients/142/assessments/1')
  } finally {
    await single.context.close()
  }

  const none = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), assessments: () => ({ status: 200, json: { data: [ASSESSMENTS[1]] } }) } })
  try {
    await open(none.page, '/assessments')
    await panel(none.page, 'مسار EDSS').getByText('لا توجد قيمة EDSS في التقييمات المسجّلة.').waitFor()
    assert.equal(await none.page.locator('figure svg').count(), 0)
  } finally {
    await none.context.close()
  }
})

const FILES = [
  attachment(31, null, { original_name: 'consent.pdf' }),
  attachment(32, null, { category: 'mri', original_name: 'MRI brain 2026.pdf', size_bytes: 3_400_000 }),
  attachment(33, null, { category: 'lab', original_name: 'cbc.png', mime_type: 'image/png' }),
]
const pdf = { name: 'mri-report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic report') }

test('attachments: filter by type, upload with progress and a safe retry, categories by server permission and consent, download without links, delete after confirmation', async () => {
  let files = FILES
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      attachments: () => ({ status: 200, json: { data: files } }),
      uploadAttachment: (route, count) => {
        if (count === 1) return 'abort'
        const saved = attachment(40, route.request().postDataBuffer(), { category: 'mri' })
        files = [saved, ...files]
        return { status: 201, json: { data: saved } }
      },
      deleteAttachment: (route) => {
        files = files.filter((file) => !route.request().url().endsWith(`/${file.id}`))
        return { status: 204 }
      },
    },
  })
  try {
    await open(page, '/attachments')
    const list = panel(page, 'مرفقات المريض')
    await list.locator('tbody tr').first().waitFor()
    assert.equal(await list.locator('tbody tr').count(), 3)
    assert.match(await list.locator('tbody tr').nth(1).innerText(), /MRI brain 2026\.pdf[\s\S]*تقرير أو صور MRI[\s\S]*PDF · 3\.2 م\.ب[\s\S]*مستخدم الاختبار/)
    await list.getByRole('combobox', { name: 'النوع' }).selectOption('lab')
    assert.equal(await list.locator('tbody tr').count(), 1)
    assert.match(await list.locator('tbody tr').innerText(), /cbc\.png/)
    await list.getByRole('combobox', { name: 'النوع' }).selectOption('')

    // الطبيب يرفع كل الأنواع حسب صلاحيات الخادم، والموافقة لأن المريض وافق
    const upload = panel(page, 'رفع مرفق')
    const types = upload.getByRole('combobox', { name: /نوع المرفق/ })
    await types.waitFor()
    assert.deepEqual(await types.locator('option').evaluateAll((options) => options.map((option) => option.value)), ['', 'mri', 'lab', 'research_consent', 'other'])
    await upload.locator('input[type=file]').setInputFiles(pdf)
    assert.equal(await upload.getByRole('button', { name: 'رفع الملف' }).isDisabled(), true, 'a type is required first')
    await types.selectOption('mri')
    await upload.getByRole('button', { name: 'رفع الملف' }).click()
    await upload.getByText('انقطع الاتصال قبل تأكيد الرفع', { exact: false }).waitFor()
    assert.equal(await types.isDisabled(), true, 'the type stays with the unconfirmed attempt')
    await upload.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await upload.getByText('رُفع الملف.').waitFor()
    const uploads = requestsTo(calls, 'uploadAttachment')
    assert.equal(uploads.length, 2)
    assert.equal(uploads[1].headers['idempotency-key'], uploads[0].headers['idempotency-key'], 'the retry is the same attempt')
    assert.match(uploads[1].body, /name="category"\r\n\r\nmri/)
    await list.getByText('mri-report.pdf').waitFor()

    // التنزيل بالجلسة: لا روابط مباشرة إلى الملفات
    const download = page.waitForEvent('download')
    await list.getByRole('button', { name: 'تنزيل consent.pdf' }).click()
    assert.equal((await download).suggestedFilename(), 'consent.pdf')
    assert.equal(requestsTo(calls, 'downloadAttachment')[0].url.pathname, '/api/patients/142/attachments/31/file')
    assert.equal(await page.locator('a[href*="/attachments/"]').count(), 0)

    // الحذف بعد تأكيد
    await list.getByRole('button', { name: 'حذف المرفق cbc.png' }).click()
    const dialog = page.getByRole('dialog', { name: 'حذف المرفق' })
    await dialog.getByRole('button', { name: 'إلغاء' }).click()
    assert.equal(calls.deleteAttachment, 0)
    await list.getByRole('button', { name: 'حذف المرفق cbc.png' }).click()
    await dialog.getByRole('button', { name: 'حذف المرفق' }).click()
    await page.getByText('حُذف المرفق.').waitFor()
    assert.equal(requestsTo(calls, 'deleteAttachment')[0].url.pathname, '/api/patients/142/attachments/33')
    await eventually(() => calls.attachments >= 3, 'the list is refreshed')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // الممرض: التحاليل فقط (care.manage)، ولا حذف لغيرها. مريض بلا موافقة: لا رفع للموافقة
  const nurse = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(NURSE), attachments: () => ({ status: 200, json: { data: FILES } }) },
  })
  try {
    await open(nurse.page, '/attachments')
    const types = panel(nurse.page, 'رفع مرفق').getByRole('combobox', { name: /نوع المرفق/ })
    await types.waitFor()
    assert.deepEqual(await types.locator('option').evaluateAll((options) => options.map((option) => option.value)), ['', 'lab'])
    const list = panel(nurse.page, 'مرفقات المريض')
    await list.locator('tbody tr').first().waitFor()
    assert.deepEqual(await list.getByRole('button', { name: /^حذف المرفق/ }).allInnerTexts().then((names) => names.length), 1)
    await list.getByRole('button', { name: 'حذف المرفق cbc.png' }).waitFor()
  } finally {
    await nurse.context.close()
  }

  const noConsent = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patient: () => ({ status: 200, json: { data: patientRecord({ research_consent: false, consent_date: null }) } }) },
  })
  try {
    await open(noConsent.page, '/attachments')
    const upload = panel(noConsent.page, 'رفع مرفق')
    await upload.getByRole('combobox', { name: /نوع المرفق/ }).waitFor()
    assert.deepEqual(await upload.getByRole('combobox', { name: /نوع المرفق/ }).locator('option').evaluateAll((options) => options.map((option) => option.value)), ['', 'mri', 'lab', 'other'])
    await upload.getByText('الموافقة البحثية الموقّعة تُرفع بعد تسجيل موافقة المريض', { exact: false }).waitFor()
  } finally {
    await noConsent.context.close()
  }
})

test('permissions: actions follow server permissions; a nurse reads but does not change clinical records; a researcher has no access', async () => {
  const nurse = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(NURSE, { code: 'nurse', name_ar: 'ممرض', name_en: 'Nurse' }),
      assessments: () => ({ status: 200, json: { data: ASSESSMENTS } }),
      diagnosticTests: () => ({ status: 200, json: { data: TESTS } }),
    },
  })
  try {
    await open(nurse.page)
    const actions = nurse.page.getByRole('navigation', { name: 'إجراءات الملف' })
    assert.deepEqual((await actions.getByRole('link').allInnerTexts()).map((text) => text.trim()), ['العودة إلى المرضى'])
    for (const [path, wait, hidden] of [
      ['/clinical-history', 'سجل التشخيصات', ['تصحيح التشخيص الحالي', 'تسجيل تشخيص جديد']],
      ['/diagnostic-tests', 'سجل الفحوص', ['إضافة نتيجة فحص']],
      ['/assessments', 'سجل التقييمات', ['إضافة تقييم عصبي']],
    ]) {
      await nurse.page.goto(`${base}/patients/142${path}`)
      await panel(nurse.page, wait).locator('li, tbody tr').first().waitFor()
      for (const name of hidden) assert.equal(await nurse.page.getByRole('button', { name }).count(), 0, name)
      assert.equal(await nurse.page.getByRole('button', { name: /^(تصحيح|تعديل|حذف) / }).count(), 0, `${path}: no edit or delete`)
    }
    assert.deepEqual(nurse.errors, [])
  } finally {
    await nurse.context.close()
  }

  const researcher = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['research.view'], { code: 'researcher', name_ar: 'باحث', name_en: 'Researcher' }) } })
  try {
    await researcher.page.goto(`${base}/patients/142/assessments`)
    await researcher.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(researcher.calls.patient + researcher.calls.summary + researcher.calls.assessments, 0, 'nothing is requested without patients.view')
  } finally {
    await researcher.context.close()
  }
})

test('switching patients: no data from the previous patient, requests stay with the open patient, a failed tab retries alone, unknown ids', async () => {
  const other = patientRecord({ id: 143, code: 'MS-0143', full_name: 'مريض اصطناعي آخر', national_id: '00098765432', allergies: [], diagnoses: [] })
  let release
  const gate = new Promise((resolve) => (release = resolve))
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      patient: async (route) => {
        if (route.request().url().endsWith('/143')) {
          await gate
          return { status: 200, json: { data: other } }
        }
        return { status: 200, json: { data: patientRecord() } }
      },
      summary: (route) => ({ status: 200, json: { data: route.request().url().includes('/143/') ? summaryOf({ diagnosis: null }) : FULL_SUMMARY } }),
      assessments: (route, count) =>
        route.request().url().includes('/143/') && count <= 4 ? 'abort' : { status: 200, json: { data: route.request().url().includes('/143/') ? [] : ASSESSMENTS } },
    },
  })
  try {
    await open(page, '/assessments')
    await panel(page, 'سجل التقييمات').locator('ol > li').first().waitFor()

    // التنقل داخل التطبيق إلى مريض آخر: لا يظهر المريض السابق أثناء التحميل
    await page.evaluate(() => {
      history.pushState({}, '', '/patients/143/assessments')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.getByRole('status', { name: 'جارٍ تحميل ملف المريض' }).waitFor()
    const loading = await page.locator('main').innerText()
    assert.equal(loading.includes('مريضة اختبار اصطناعية'), false)
    assert.equal(loading.includes('3.5'), false)
    release()
    await heading(page, 'مريض اصطناعي آخر').waitFor()

    // تبويب التقييمات للمريض الجديد يفشل ثم يُعاد وحده، والرأس سليم
    await page.getByText('تعذّر تحميل التقييمات.', { exact: false }).waitFor({ timeout: 15000 })
    assert.equal(await page.getByText('طبيب تجريبي').count(), 0, 'no assessment of the previous patient')
    await page.getByRole('button', { name: 'إعادة المحاولة' }).first().click()
    await panel(page, 'سجل التقييمات').getByText('لا توجد تقييمات عصبية مسجّلة لهذا المريض.').waitFor()
    const after = calls.requests.slice(calls.requests.findIndex((request) => request.url.pathname === '/api/patients/143'))
    assert.ok(after.length > 0)
    for (const request of after.filter((r) => r.url.pathname.startsWith('/api/patients/'))) {
      assert.match(request.url.pathname, /^\/api\/patients\/143(\/|$)/, `${request.url.pathname} belongs to the open patient`)
    }
    assert.equal(requestsTo(calls, 'alerts').at(-1).url.searchParams.get('patient_id'), '143')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  const missing = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patient: () => ({ status: 404, json: { message: 'No query results for model [App\\Models\\Patient] 9' } }) } })
  try {
    for (const path of ['/patients/9/assessments', '/patients/abc/personal', '/patients/0/attachments']) {
      await missing.page.goto(`${base}${path}`)
      await missing.page.getByRole('heading', { name: 'لم يُعثر على هذا المريض' }).waitFor()
    }
    assert.doesNotMatch(await missing.page.locator('main').innerText(), /App\\Models|No query/)
    assert.equal(missing.calls.patient, 1, 'malformed ids send nothing; a 404 is not retried')
    assert.equal(missing.calls.summary + missing.calls.assessments + missing.calls.attachments, 0)
  } finally {
    await missing.context.close()
  }
})

/* ───────────── التصحيح المتزامن وحفظ تفاصيل الأسس ───────────── */

/** تشخيص حالي بتفاصيل محفوظة على أسس ليست «أخرى» (لا يعرض النموذج حقل تفاصيلها) */
function detailedRecord() {
  const record = patientRecord()
  const [current, past] = record.diagnoses
  return {
    ...record,
    diagnoses: [
      {
        ...current,
        findings: [
          { category: 'dx_evidence', code: 'mri', details: 'آفات نموذجية اصطناعية' },
          { category: 'dis_region', code: 'spinal_cord', details: 'C3 اصطناعي' },
          { category: 'dis_region', code: 'periventricular', details: null },
          { category: 'exclusion_test', code: 'other', details: 'NMO panel' },
        ],
      },
      past,
    ],
  }
}

/** الأسس بهويتها (الفئة + الرمز): الترتيب لا يهم */
const byIdentity = (rows) => [...rows].sort((a, b) => `${a.category}:${a.code}`.localeCompare(`${b.category}:${b.code}`))
const KEPT_FINDINGS = byIdentity([
  { category: 'dx_evidence', code: 'mri', details: 'آفات نموذجية اصطناعية' },
  { category: 'dis_region', code: 'periventricular', details: null },
  { category: 'dis_region', code: 'spinal_cord', details: 'C3 اصطناعي' },
  { category: 'exclusion_test', code: 'other', details: 'NMO panel' },
])

/** خادم مُحاكى بتزامن متفائل: يرفض (409) تصحيحاً ببصمة قديمة، ويغيّر البصمة مع كل حفظ */
function optimisticServer(initial) {
  const state = { record: initial, saves: 0 }
  const current = () => state.record.diagnoses.find((row) => row.is_current)
  return {
    state,
    /** تعديل من مستخدم آخر بعد فتح النموذج */
    otherUserEdits(changes) {
      state.record = { ...state.record, diagnoses: state.record.diagnoses.map((row) => (row.is_current ? { ...row, ...changes, revision: `${row.revision}*` } : row)) }
    },
    /** تشخيص حالي جديد سجّله مستخدم آخر */
    otherUserRegisters(diagnosis) {
      state.record = {
        ...state.record,
        diagnoses: [
          { id: 33, is_current: true, diagnosis_date_precision: 'day', findings: [], revision: 'rev-33-a', ...diagnosis },
          ...state.record.diagnoses.map((row) => ({ ...row, is_current: false, revision: `${row.revision}~` })),
        ],
      }
    },
    patient: () => ({ status: 200, json: { data: state.record } }),
    updateDiagnosis: (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').pop())
      const body = route.request().postDataJSON()
      const target = state.record.diagnoses.find((row) => row.id === id)
      if (!target || target.revision !== body.revision) {
        return { status: 409, json: { message: 'عُدّل هذا التشخيص…', reason: 'diagnosis_changed' } }
      }
      const { revision, ...values } = body
      state.saves++
      state.record = { ...state.record, diagnoses: state.record.diagnoses.map((row) => (row.id === id ? { ...row, ...values, revision: `${revision}+` } : row)) }
      return { status: 200, json: { data: state.record } }
    },
    current,
  }
}

test('diagnosis correction: stored finding details are kept; a change by another user is refused, reviewed and retried without losing the values', async () => {
  const server = optimisticServer(detailedRecord())
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patient: server.patient, updateDiagnosis: server.updateDiagnosis },
  })
  try {
    await open(page, '/clinical-history')
    await panel(page, 'التشخيص الحالي وأساسه').getByText('C3 اصطناعي', { exact: false }).waitFor()

    // 1) تغيير نشاط المرض فقط: كل التفاصيل المحفوظة تُرسل كما هي، وبصمة النسخة التي فُتحت
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    let form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: 'غير نشط' }).check()
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await page.getByText('حُفظ تصحيح التشخيص الحالي.').waitFor()
    let put = requestsTo(calls, 'updateDiagnosis').at(-1)
    assert.equal(put.json.revision, 'rev-31-a')
    assert.equal(put.json.disease_activity, 'inactive')
    assert.deepEqual(byIdentity(put.json.findings), KEPT_FINDINGS, 'no stored finding detail is dropped')
    await panel(page, 'التشخيص الحالي وأساسه').getByText('آفات نموذجية اصطناعية', { exact: false }).waitFor()

    // 2) تغيير النمط فقط: التفاصيل باقية أيضاً
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: /SPMS/ }).check()
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await page.getByText('حُفظ تصحيح التشخيص الحالي.').first().waitFor()
    await eventually(() => requestsTo(calls, 'updateDiagnosis').length === 2, 'second correction sent')
    put = requestsTo(calls, 'updateDiagnosis').at(-1)
    assert.equal(put.json.phenotype, 'spms')
    assert.deepEqual(byIdentity(put.json.findings), KEPT_FINDINGS)

    // 3) طبيب آخر يعدّل التشخيص بعد فتح النموذج: 409، والقيم باقية، وآخر نسخة للمراجعة
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: 'نشط', exact: true }).check()
    server.otherUserEdits({ phenotype: 'ppms', notes: 'تعديل طبيب آخر' })
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    const conflict = form.getByRole('alert').filter({ hasText: 'عدّل مستخدم آخر هذا التشخيص بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.' })
    await conflict.waitFor()
    const latest = conflict.getByRole('region', { name: 'آخر نسخة محفوظة من التشخيص' })
    await latest.getByText('PPMS', { exact: false }).waitFor()
    assert.equal(await form.getByRole('radio', { name: 'نشط', exact: true }).isChecked(), true, 'the unsaved value is kept')
    assert.equal(await form.getByRole('button', { name: 'حفظ التصحيح' }).isDisabled(), true, 'no blind retry while reviewing')
    assert.equal(server.state.record.diagnoses[0].notes, 'تعديل طبيب آخر', 'nothing was overwritten')
    assert.doesNotMatch(await page.locator('main').innerText(), /diagnosis_changed|409/)

    // بعد المراجعة: حفظ القيم فوق آخر نسخة ببصمتها
    await conflict.getByRole('button', { name: 'حفظ قيمي فوق آخر نسخة' }).click()
    await page.getByText('حُفظ تصحيح التشخيص الحالي.').first().waitFor()
    await eventually(() => server.state.saves === 3, 'the reviewed retry is saved')
    put = requestsTo(calls, 'updateDiagnosis').at(-1)
    assert.equal(put.url.pathname, '/api/patients/142/diagnoses/31')
    assert.match(put.json.revision, /\*$/, 'the retry carries the latest version')
    assert.equal(put.json.disease_activity, 'active')
    assert.deepEqual(byIdentity(put.json.findings), KEPT_FINDINGS)

    // 4) تشخيص حالي جديد سُجّل أثناء فتح التصحيح: لا يُنقل التصحيح إليه دون قرار
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: 'غير نشط' }).check()
    server.otherUserRegisters({ diagnosis: 'nmosd', disease_activity: 'active' })
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    const replaced = form.getByRole('alert').filter({ hasText: 'سُجّل تشخيص حالي جديد بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.' })
    await replaced.getByRole('region', { name: 'التشخيص الحالي الجديد كما حُفظ' }).getByText('NMOSD').waitFor()
    assert.equal(requestsTo(calls, 'updateDiagnosis').at(-1).url.pathname, '/api/patients/142/diagnoses/31', 'the refused correction targeted the diagnosis it was opened on')
    assert.equal(await replaced.getByRole('button', { name: 'حفظ قيمي فوق آخر نسخة' }).count(), 0, 'cannot write the old correction over the new diagnosis')
    assert.equal(await form.getByRole('radio', { name: 'غير نشط' }).isChecked(), true)
    // قرار صريح: تصحيح التشخيص الجديد بقيمه المحفوظة
    await replaced.getByRole('button', { name: /تصحيح التشخيص الحالي الجديد بدل ذلك/ }).click()
    assert.equal(await form.getByRole('combobox', { name: /^التشخيص/ }).inputValue(), 'nmosd')
    await form.getByRole('radio', { name: 'غير نشط' }).check()
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await eventually(() => server.state.saves === 4, 'the new current diagnosis is corrected')
    put = requestsTo(calls, 'updateDiagnosis').at(-1)
    assert.equal(put.url.pathname, '/api/patients/142/diagnoses/33')
    assert.equal(put.json.revision, 'rev-33-a')
    assert.equal(server.state.record.diagnoses.filter((row) => row.is_current).length, 1)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit page: changing only the phenotype keeps every stored finding detail; a concurrent change is refused, reviewed and retried', async () => {
  const server = optimisticServer(detailedRecord())
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patient: server.patient, updateDiagnosis: server.updateDiagnosis },
  })
  try {
    await page.goto(`${base}/patients/142/edit`)
    const phenotype = page.getByRole('radiogroup', { name: 'نمط التصلب المتعدد (Lublin)' }).or(page.getByRole('group', { name: 'نمط التصلب المتعدد (Lublin)' }))
    await phenotype.getByRole('radio', { name: /SPMS/ }).check()
    // مستخدم آخر يعدّل التشخيص والصفحة مفتوحة
    server.otherUserEdits({ disease_activity: 'inactive' })
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    const conflict = page.getByRole('alert').filter({ hasText: 'عدّل مستخدم آخر هذا التشخيص بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.' })
    await conflict.getByRole('region', { name: 'آخر نسخة محفوظة من التشخيص' }).getByText('غير نشط').waitFor()
    assert.equal(page.url(), `${base}/patients/142/edit`)
    assert.equal(await phenotype.getByRole('radio', { name: /SPMS/ }).isChecked(), true, 'the unsaved value is kept')
    assert.equal(await page.getByRole('button', { name: 'حفظ التعديلات' }).isDisabled(), true)
    assert.equal(server.state.saves, 0)

    await conflict.getByRole('button', { name: 'حفظ قيمي فوق آخر نسخة' }).click()
    await page.waitForURL(`${base}/patients/142`)
    const puts = requestsTo(calls, 'updateDiagnosis')
    assert.equal(puts.length, 2)
    assert.equal(puts[0].json.revision, 'rev-31-a')
    assert.equal(puts[1].json.revision, 'rev-31-a*')
    assert.equal(puts[1].json.phenotype, 'spms')
    assert.deepEqual(byIdentity(puts[1].json.findings), KEPT_FINDINGS, 'stored details on every finding are kept')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('EDSS chart: several assessments on one day stay reachable by pointer, keyboard and touch; identical values are counted, not hidden', async () => {
  const sameDay = [
    assessmentRecord({ id: 1, assessment_date: '2026-03-01', context: 'baseline', edss: 2.0 }),
    assessmentRecord({ id: 2, assessment_date: '2026-06-10', context: 'other', edss: 3.0 }),
    assessmentRecord({ id: 3, assessment_date: '2026-06-10', context: 'visit', visit_id: 12, edss: 6.0 }),
    assessmentRecord({ id: 4, assessment_date: '2026-09-20', context: 'other', edss: 4.0 }),
    assessmentRecord({ id: 5, assessment_date: '2026-09-20', context: 'visit', visit_id: 13, edss: 4.0 }),
  ]
  const { context, page, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), assessments: () => ({ status: 200, json: { data: sameDay } }) },
  })
  try {
    await open(page, '/assessments')
    const chart = panel(page, 'مسار EDSS')
    const svg = chart.locator('figure svg')
    await svg.waitFor()
    assert.equal(await svg.locator('circle.fill-myelin-600').count(), 5, 'every recorded value is drawn')
    await svg.getByText('×2').waitFor()
    const tooltip = chart.getByRole('status')

    /** موضع نقطة على الصفحة من إحداثياتها في viewBox */
    const at = async (index) =>
      svg.evaluate((element, i) => {
        const dot = element.querySelectorAll('circle.fill-myelin-600')[i]
        const box = element.getBoundingClientRect()
        const scale = box.width / Number(element.getAttribute('viewBox').split(' ')[2])
        return { x: box.left + Number(dot.getAttribute('cx')) * scale, y: box.top + Number(dot.getAttribute('cy')) * scale }
      }, index)

    // المؤشر: قيمتان في اليوم نفسه (3.0 و6.0)، كلٌّ تُختار بقربها العمودي
    const low = await at(1)
    const high = await at(2)
    assert.ok(Math.abs(low.x - high.x) < 1, 'same day, same x')
    await page.mouse.move(high.x + 3, high.y + 4)
    await tooltip.getByText('التقييم 2 من 2 في هذا اليوم', { exact: false }).waitFor()
    assert.match(await tooltip.innerText(), /EDSS 6\.0[\s\S]*السابق 3\.0/)
    await page.mouse.move(low.x - 3, low.y - 4)
    await tooltip.getByText('التقييم 1 من 2 في هذا اليوم', { exact: false }).waitFor()
    assert.match(await tooltip.innerText(), /EDSS 3\.0[\s\S]*السابق 2\.0/)
    await page.mouse.move(0, 0)
    await tooltip.waitFor({ state: 'detached' })

    // لوحة المفاتيح: نقطة واحدة في ترتيب Tab، والأسهم تمر على كل القيم بترتيبها الزمني
    assert.equal(await svg.locator('circle[tabindex="0"]').count(), 1)
    await svg.locator('circle[tabindex="0"]').focus()
    await page.keyboard.press('Home')
    const seen = []
    for (let step = 0; step < 5; step++) {
      seen.push((await tooltip.innerText()).match(/EDSS (\d\.\d)/)[1])
      await page.keyboard.press('ArrowRight')
    }
    assert.deepEqual(seen, ['2.0', '3.0', '6.0', '4.0', '4.0'])
    await page.keyboard.press('Home')
    assert.match(await tooltip.innerText(), /EDSS 2\.0/)
    const labels = await svg.locator('circle[role="img"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
    assert.match(labels[4], /EDSS 4\.0، زيارة، التقييم 2 من 2 في هذا اليوم\. القيمة 5 من 5/)
    await page.keyboard.press('Escape')
    await tooltip.waitFor({ state: 'detached' })

    // اللمس: القيمتان المتطابقتان في الموضع نفسه، كل لمسة تنتقل إلى التالية، والتلميح يبقى بعد رفع الإصبع
    const same = await at(3)
    const touch = (point) => svg.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: point.x, clientY: point.y, isPrimary: true, bubbles: true })
    await touch(same)
    await tooltip.getByText('التقييم 1 من 2 في هذا اليوم', { exact: false }).waitFor()
    await svg.dispatchEvent('pointerleave', { pointerType: 'touch' })
    await chart.locator('figure > div').dispatchEvent('pointerleave', { pointerType: 'touch' })
    await tooltip.getByText('التقييم 1 من 2 في هذا اليوم', { exact: false }).waitFor()
    await touch(same)
    await tooltip.getByText('التقييم 2 من 2 في هذا اليوم', { exact: false }).waitFor()
    assert.match(await tooltip.innerText(), /المصدر: زيارة[\s\S]*4\.0، 4\.0/)

    // الجدول: كل تقييم في صفّه بتاريخه وقيمته
    await chart.getByText('عرض قيم EDSS كجدول').click()
    const rows = await chart.getByRole('table').locator('tbody tr').allInnerTexts()
    assert.deepEqual(rows.map((row) => row.split('\t')[1]), ['2.0', '3.0', '6.0', '4.0', '4.0'])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('sticky identity: once the header scrolls away a one-line identity shows name, code, diagnosis and follow-up above the tabs, without the national ID or a layout jump', async () => {
  for (const width of [1440, 390]) {
    const { context, page, errors } = await pageFor({
      reducedMotion: 'reduce',
      viewport: { width, height: 800 },
      api: {
        user: signedIn(DOCTOR),
        summary: () => ({ status: 200, json: { data: FULL_SUMMARY } }),
        alerts: () => ({ status: 200, json: { data: OPEN_ALERTS } }),
      },
    })
    try {
      await open(page)
      await panel(page, 'آخر التحاليل').waitFor()
      const compact = page.getByTestId('compact-identity')
      assert.equal(await compact.count(), 0, 'hidden while the full header is visible')

      const anchor = panel(page, 'خطة المتابعة')
      const before = await anchor.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)
      await page.evaluate(() => window.scrollTo(0, 900))
      await compact.waitFor()
      const after = await anchor.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)
      assert.equal(Math.round(after), Math.round(before), 'showing the identity does not shift the page')

      const text = await compact.innerText()
      for (const part of ['مريضة اختبار اصطناعية', 'MS-0142', 'التصلب المتعدد (MS)', 'قيد المتابعة']) assert.ok(text.includes(part), `${part} at ${width}px`)
      assert.equal(/\d{6,}|678/.test(text), false, 'no national ID, not even masked')
      const strip = await compact.boundingBox()
      const nav = await tabsNav(page).boundingBox()
      assert.ok(strip && strip.height <= 41, `one compact line at ${width}px (${strip?.height})`)
      assert.ok(strip.y >= -1 && strip.y < 2, 'pinned to the top')
      assert.ok(nav && nav.y >= strip.y + strip.height - 1, 'the tabs sit right under it')
      assert.ok(strip.x >= 0 && strip.x + strip.width <= width + 1, 'fits the width')
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 0, `no horizontal scroll at ${width}px`)
      await page.screenshot({ path: `test-results/workspace-sticky-${width}.png` })

      await page.evaluate(() => window.scrollTo(0, 0))
      await compact.waitFor({ state: 'detached' })
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('responsive: header and tabs fit at 1440, 1280, 768 and 390 with no horizontal scroll; screenshots of the overview and the EDSS chart', async () => {
  for (const width of [1440, 1280, 768, 390]) {
    const { context, page, errors } = await pageFor({
      reducedMotion: 'reduce',
      viewport: { width, height: 900 },
      api: {
        user: signedIn(ADMIN),
        summary: () => ({ status: 200, json: { data: FULL_SUMMARY } }),
        alerts: () => ({ status: 200, json: { data: OPEN_ALERTS } }),
        assessments: () => ({ status: 200, json: { data: ASSESSMENTS } }),
        diagnosticTests: () => ({ status: 200, json: { data: TESTS } }),
        attachments: () => ({ status: 200, json: { data: FILES } }),
      },
    })
    try {
      for (const path of ['', '/personal', '/clinical-history', '/diagnostic-tests', '/assessments', '/attachments']) {
        await open(page, path)
        await page.locator('#patient-tab section').first().waitFor()
        if (path === '' || path === '/assessments') await page.locator('figure svg').first().waitFor()
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        assert.ok(overflow <= 0, `no horizontal scroll at ${width}px on ${path || 'overview'} (overflow ${overflow})`)
        if (path === '' || path === '/assessments') {
          await page.screenshot({ path: `test-results/workspace-${path ? 'assessments' : 'overview'}-${width}.png`, fullPage: true })
        }
      }
      // الهوية ظاهرة أعلى الصفحة في كل عرض
      const box = await heading(page).boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, `the name is fully visible at ${width}px`)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('live local Laravel: the workspace on a synthetic patient, every change verified by GET', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development doctor')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const serial = String(Date.now()).slice(-8)
  const nationalId = `07${serial}`
  const name = `مريضة ملف ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  const direct = async (method, url, data) => {
    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const response = await page.request.fetch(`${base}/api${url}`, { method, data, headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf } })
    return { status: response.status(), body: response.status() === 204 ? null : await response.json() }
  }
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const created = await direct('POST', '/patients', {
      national_id: nationalId, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1992,
      diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    assert.equal((await direct('POST', `/patients/${id}/assessments`, { context: 'baseline', assessment_date: '2025-01-15', edss: 2.5 })).status, 201)

    // النظرة العامة والرأس من الخادم الحقيقي
    await page.goto(`${base}/patients/${id}`)
    await heading(page, name).waitFor()
    const clinical = page.locator('dl[aria-label="الملخص السريري"]')
    await fact(clinical, 'EDSS الحالي').getByText('2.5').waitFor()
    assert.equal(page.url().includes(nationalId), false)

    // الفحوص: إضافة ثم تصحيح، ثم لا إعادة بعد نتيجة إيجابية
    await tab(page, 'الفحوص التشخيصية').click()
    await page.getByRole('button', { name: 'إضافة نتيجة فحص' }).click()
    let form = page.getByRole('form', { name: 'إضافة نتيجة فحص' })
    await form.getByRole('combobox', { name: /^الفحص/ }).selectOption('vep')
    await form.getByRole('radio', { name: 'طبيعي', exact: true }).check()
    await form.getByLabel('تاريخ الفحص').fill(today)
    await form.getByRole('button', { name: 'حفظ الفحص' }).click()
    await page.getByText('حُفظت نتيجة الفحص.').waitFor()
    let tests = (await direct('GET', `/patients/${id}/diagnostic-tests`)).body.data
    assert.deepEqual(tests.map((row) => [row.test_type, row.result, row.test_date]), [['vep', 'normal', today]])
    await page.getByRole('button', { name: /^تصحيح VEP/ }).click()
    form = page.getByRole('form', { name: 'تصحيح VEP' })
    await form.getByRole('radio', { name: 'غير طبيعي' }).check()
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    await page.getByText('حُفظ تصحيح الفحص.').waitFor()
    tests = (await direct('GET', `/patients/${id}/diagnostic-tests`)).body.data
    assert.deepEqual(tests.map((row) => [row.id, row.result]), [[tests[0].id, 'abnormal']], 'corrected in place')
    assert.equal((await direct('POST', `/patients/${id}/diagnostic-tests`, { test_type: 'aqp4_igg', result: 'positive', method: 'cba' })).status, 201)
    await page.reload()
    await page.getByRole('button', { name: 'إضافة نتيجة فحص' }).click()
    form = page.getByRole('form', { name: 'إضافة نتيجة فحص' })
    await form.getByRole('combobox', { name: /^الفحص/ }).selectOption('aqp4_igg')
    await form.getByText('وهو لا يُعاد بعدها وفق قواعد النظام', { exact: false }).waitFor()
    await form.getByRole('button', { name: 'إلغاء' }).click()

    // التقييم: إضافة مستقل ثم تعديله، والرأس يتحدث
    await tab(page, 'التقييم العصبي وEDSS').click()
    await page.getByRole('button', { name: 'إضافة تقييم عصبي' }).click()
    form = page.getByRole('form', { name: 'إضافة تقييم عصبي' })
    await form.getByRole('radio', { name: 'أخرى' }).check()
    await form.getByRole('radio', { name: '3.0', exact: true }).check()
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('حُفظ التقييم العصبي.').waitFor()
    await fact(clinical, 'EDSS الحالي').getByText('3.0').waitFor()
    assert.match(await fact(clinical, 'التغيّر في EDSS').innerText(), /\+0\.5/)
    let assessments = (await direct('GET', `/patients/${id}/assessments`)).body.data
    assert.equal(assessments.length, 2)
    const added = assessments.find((row) => row.context === 'other')
    assert.equal(added.edss, 3)
    assert.equal(added.assessment_date, today)
    await page.getByRole('button', { name: `تعديل التقييم بتاريخ ${await page.evaluate(() => new Intl.DateTimeFormat('ar-SY-u-nu-latn', { timeZone: 'Asia/Damascus', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()))}` }).click()
    form = page.getByRole('form', { name: 'تعديل التقييم العصبي' })
    await form.getByLabel('SDMT (إجابات صحيحة)').fill('45')
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل التقييم.').waitFor()
    assessments = (await direct('GET', `/patients/${id}/assessments`)).body.data
    const edited = assessments.find((row) => row.id === added.id)
    assert.equal(edited.sdmt_correct, 45)
    assert.equal(edited.edss, 3)
    await panel(page, 'مسار EDSS').locator('figure svg circle.fill-myelin-600').nth(1).waitFor()
    await page.screenshot({ path: 'test-results/workspace-live-assessments-1440.png', fullPage: true })

    // تشخيص جديد: الحالي يتغير، والسابق يبقى
    await tab(page, 'التاريخ المرضي والتشخيص').click()
    await page.getByRole('button', { name: 'تسجيل تشخيص جديد' }).click()
    form = page.getByRole('form', { name: 'تسجيل تشخيص جديد' })
    await form.getByRole('combobox', { name: /^التشخيص/ }).selectOption('ms')
    await form.getByRole('radio', { name: /SPMS/ }).check()
    await form.getByRole('button', { name: 'تسجيل التشخيص الجديد' }).click()
    await page.getByText('سُجّل التشخيص الجديد، وبقي السابق في سجل التشخيصات.').waitFor()
    const record = (await direct('GET', `/patients/${id}`)).body.data
    assert.equal(record.diagnoses.length, 2)
    assert.deepEqual(record.diagnoses.filter((row) => row.is_current).map((row) => row.phenotype), ['spms'])
    assert.equal(record.diagnoses.find((row) => !row.is_current).phenotype, 'rrms')
    await page.locator('dl[aria-label="هوية المريض"]').waitFor()
    assert.match(await page.locator('main').innerText(), /SPMS/)

    // تفاصيل محفوظة على أسس ليست «أخرى»، ثم تصحيح متزامن: الخادم الحقيقي يرفض (409) والقيم تبقى
    let current = record.diagnoses.find((row) => row.is_current)
    const stored = [
      { category: 'dx_evidence', code: 'mri', details: 'وصف رنين اصطناعي' },
      { category: 'dis_region', code: 'spinal_cord', details: 'C3 اصطناعي' },
    ]
    assert.equal((await direct('PUT', `/patients/${id}/diagnoses/${current.id}`, { ...current, findings: stored })).status, 200)
    await page.reload()
    await page.getByRole('button', { name: 'تصحيح التشخيص الحالي' }).click()
    form = page.getByRole('form', { name: 'تصحيح التشخيص الحالي' })
    await form.getByRole('radio', { name: 'غير نشط' }).check()
    current = (await direct('GET', `/patients/${id}`)).body.data.diagnoses.find((row) => row.is_current)
    // طبيب آخر يحفظ تصحيحه والنموذج مفتوح
    assert.equal((await direct('PUT', `/patients/${id}/diagnoses/${current.id}`, { ...current, notes: 'تصحيح طبيب آخر اصطناعي' })).status, 200)
    // نسخة قديمة: الخادم يرفضها دون أن يغيّر شيئاً
    const stale = await direct('PUT', `/patients/${id}/diagnoses/${current.id}`, { ...current, notes: 'كتابة فوقه' })
    assert.equal(stale.status, 409)
    assert.equal(stale.body.reason, 'diagnosis_changed')
    await form.getByRole('button', { name: 'حفظ التصحيح' }).click()
    const conflict = form.getByRole('alert').filter({ hasText: 'عدّل مستخدم آخر هذا التشخيص بعد أن فتحت النموذج، فلم يُحفظ تصحيحك.' })
    await conflict.getByRole('region', { name: 'آخر نسخة محفوظة من التشخيص' }).waitFor()
    assert.equal(await form.getByRole('radio', { name: 'غير نشط' }).isChecked(), true)
    assert.equal((await direct('GET', `/patients/${id}`)).body.data.diagnoses.find((row) => row.is_current).notes, 'تصحيح طبيب آخر اصطناعي', 'the other correction was not overwritten')
    await conflict.getByRole('button', { name: 'حفظ قيمي فوق آخر نسخة' }).click()
    await page.getByText('حُفظ تصحيح التشخيص الحالي.').waitFor()
    const corrected = (await direct('GET', `/patients/${id}`)).body.data
    const now = corrected.diagnoses.find((row) => row.is_current)
    assert.equal(corrected.diagnoses.length, 2)
    assert.equal(corrected.diagnoses.filter((row) => row.is_current).length, 1)
    assert.equal(now.disease_activity, 'inactive')
    assert.deepEqual(now.findings.map((row) => [row.category, row.code, row.details]).sort(), stored.map((row) => [row.category, row.code, row.details]).sort(), 'stored finding details survive the correction')

    // مرفق «أخرى»: رفع ثم حذف بتأكيد
    await tab(page, 'المرفقات').click()
    const upload = panel(page, 'رفع مرفق')
    await upload.getByRole('combobox', { name: /نوع المرفق/ }).selectOption('other')
    await upload.locator('input[type=file]').setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%synthetic\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') })
    await upload.getByRole('button', { name: 'رفع الملف' }).click()
    await upload.getByText('رُفع الملف.').waitFor()
    let files = (await direct('GET', `/patients/${id}/attachments`)).body.data
    assert.deepEqual(files.map((file) => [file.category, file.original_name]), [['other', 'report.pdf']])
    const list = panel(page, 'مرفقات المريض')
    await list.getByRole('button', { name: 'حذف المرفق report.pdf' }).click()
    await page.getByRole('dialog', { name: 'حذف المرفق' }).getByRole('button', { name: 'حذف المرفق' }).click()
    await page.getByText(/حُذف المرفق\.|لم يُحذف السجل/).first().waitFor()
    files = (await direct('GET', `/patients/${id}/attachments`)).body.data
    assert.equal(files.length, 0, 'the attachment is gone on the server')

    // الملخص من الخادم بعد كل التغييرات
    const summary = (await direct('GET', `/patients/${id}/summary`)).body.data
    assert.equal(summary.edss.current.edss, 3)
    assert.equal(summary.diagnosis.phenotype, 'spms')

    await tab(page, 'نظرة عامة').click()
    await panel(page, 'مؤشر الإعاقة EDSS').locator('figure svg').waitFor()
    await page.screenshot({ path: 'test-results/workspace-live-overview-1440.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.screenshot({ path: 'test-results/workspace-live-overview-390.png', fullPage: true })

    assert.equal(consoleLines.some((line) => line.includes(serial)), false, 'nothing about the patient in the console')
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(storage.includes(serial), false)
  } finally {
    await context.close()
  }
})
