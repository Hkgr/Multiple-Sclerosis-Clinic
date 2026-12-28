// اختبارات إجراءات سجل المرضى: الأزرار السريعة، والتحكم بالأعمدة، وتصدير الجدول CSV،
// وتعديل البيانات الأساسية، وبطاقة المريض للطباعة/PDF.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح (عدا الاختبار الحي الاختياري).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { base, cardOf, fixtures, getBrowser, pageFor, patientRecord, signedIn, updatedRecord, withDiagnosis } from './helpers.mjs'

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const DATA_ENTRY = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage']
const NURSE_ROLE = { code: 'nurse', name_ar: 'ممرض/ة', name_en: 'Nurse' }
const checks = (page, name) => page.getByRole('group', { name, exact: true })
const sectionHeading = (page, title) => page.getByRole('heading', { name: new RegExp(title) })

const textbox = (page, name) => page.getByRole('textbox', { name, exact: true })
const combo = (page, name) => page.getByRole('combobox', { name, exact: true })
const group = (page, name) => page.getByRole('radiogroup', { name, exact: true })
const table = (page) => page.getByRole('table', { name: 'المرضى' })
const results = (page) => page.getByRole('region', { name: /سجل المرضى|المرضى المحذوفون/ })
const requestsOf = (calls, name) => calls.requests.filter((r) => r.name === name)
const focused = (locator) => locator.evaluate((el) => document.activeElement === el)
const headers = (page) => table(page).locator('thead th').allInnerTexts()
/** الكاش يُبلغ المكوّنات بعد لحظة: ننتظر حتى تطابق رؤوس الأعمدة المتوقع */
async function expectHeaders(page, expected) {
  const deadline = Date.now() + 5000
  let actual = await headers(page)
  while (JSON.stringify(actual) !== JSON.stringify(expected) && Date.now() < deadline) {
    await page.waitForTimeout(50)
    actual = await headers(page)
  }
  assert.deepEqual(actual, expected)
}

function row(id, overrides = {}) {
  return {
    id,
    code: `MS-${String(id).padStart(4, '0')}`,
    full_name: `مريض اختبار ${id}`,
    national_id_tail: String(100 + (id % 900)),
    sex: 'male',
    birth_year: 1985,
    phone: null,
    hospital_id: 1,
    follow_up_status: 'active',
    registration_date: '2025-06-10',
    registration_date_precision: 'day',
    diagnosis: { diagnosis: 'ms', diagnosis_other: null, phenotype: 'rrms' },
    is_deleted: false,
    ...overrides,
  }
}

const ALL_HEADERS = ['المريض', 'الجنس والعمر', 'التشخيص', 'المستشفى', 'تاريخ التسجيل', 'المتابعة', 'إجراءات']

const SAMPLE = [row(142, { full_name: 'مريضة اختبار اصطناعية', national_id_tail: '678', sex: 'female' }), row(141, { full_name: 'سارة الاصطناعية' }), row(140)]

function listServer(rows) {
  return (route) => {
    const params = new URL(route.request().url()).searchParams
    const search = params.get('search') ?? ''
    const matching = rows.filter((patient) => (!search || patient.full_name.includes(search)) && (!params.get('diagnosis') || patient.diagnosis?.diagnosis === params.get('diagnosis')))
    return { status: 200, json: { data: matching, links: {}, meta: { current_page: 1, last_page: 1, per_page: 25, total: matching.length } } }
  }
}

async function openList(page) {
  await page.goto(`${base}/patients`)
  await table(page).waitFor()
}

test('row actions: open, edit and export card per permission, linked by internal id only', async () => {
  const cases = [
    { permissions: DOCTOR, actions: ['فتح الملف', 'تعديل البيانات', 'تصدير البطاقة'], exportButton: true },
    { permissions: DATA_ENTRY, actions: ['فتح الملف', 'تعديل البيانات'], exportButton: false },
    { permissions: NURSE, role: NURSE_ROLE, actions: ['فتح الملف'], exportButton: false },
  ]
  for (const { permissions, role, actions, exportButton } of cases) {
    const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(permissions, role), patients: listServer(SAMPLE) } })
    try {
      await openList(page)
      const group142 = table(page).getByRole('group', { name: 'إجراءات MS-0142' })
      const links = group142.getByRole('link')
      assert.deepEqual(await links.evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))), actions.map((label) => `${label}: MS-0142`))
      const hrefs = await links.evaluateAll((items) => items.map((item) => item.getAttribute('href')))
      assert.deepEqual(hrefs, ['/patients/142', '/patients/142/edit', '/patients/142/print'].slice(0, actions.length))
      for (const href of hrefs) assert.doesNotMatch(href, /678|مريضة/, 'no national ID or name in a link')
      assert.equal(await results(page).getByRole('button', { name: 'تصدير CSV' }).count(), exportButton ? 1 : 0)
      // التحكم بالأعمدة متاح للجميع
      await results(page).getByRole('button', { name: /الأعمدة/ }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }

  // الهاتف: الأزرار نفسها تحت كل بطاقة
  const phone = await pageFor({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, api: { user: signedIn(DOCTOR), patients: listServer(SAMPLE) } })
  try {
    await phone.page.goto(`${base}/patients`)
    const cards = phone.page.getByRole('list', { name: 'المرضى' })
    await cards.waitFor()
    // قائمة الأعمدة تبقى داخل الشاشة وفوق المحتوى
    await phone.page.getByRole('button', { name: /الأعمدة/ }).click()
    const menu = phone.page.getByRole('group', { name: 'الأعمدة الظاهرة في الجدول والتصدير' })
    await menu.getByRole('checkbox', { name: 'المتابعة' }).focus()
    const box = await menu.boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `menu inside the screen (${JSON.stringify(box)})`)
    assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, true)
    await phone.page.getByRole('heading', { name: 'سجل المرضى' }).waitFor()
    assert.ok(await phone.page.getByRole('heading', { name: 'سجل المرضى' }).isVisible(), 'the results header stays in view')
    await phone.page.screenshot({ path: 'test-results/patients-columns-390.png' })
    await phone.page.keyboard.press('Escape')
    await cards.getByRole('link', { name: 'تعديل البيانات: MS-0141' }).click()
    await phone.page.waitForURL(`${base}/patients/141/edit`)
  } finally {
    await phone.context.close()
  }
})

test('columns: hide and restore, Escape and outside click close the menu, remembered in memory only', async () => {
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: listServer(SAMPLE) } })
  try {
    await openList(page)
    await expectHeaders(page, ALL_HEADERS)

    const toggle = results(page).getByRole('button', { name: /الأعمدة/ })
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    const menu = page.getByRole('group', { name: 'الأعمدة الظاهرة في الجدول والتصدير' })
    assert.equal(await menu.getByRole('checkbox', { name: 'المريض (ثابت)' }).isDisabled(), true)
    await menu.getByRole('checkbox', { name: 'التشخيص' }).uncheck()
    await menu.getByRole('checkbox', { name: 'المستشفى' }).uncheck()
    await expectHeaders(page, ['المريض', 'الجنس والعمر', 'تاريخ التسجيل', 'المتابعة', 'إجراءات'])
    assert.doesNotMatch(await table(page).locator('tbody tr').first().innerText(), /RRMS|مستشفى/)
    await toggle.getByText('2').waitFor()

    // Escape يغلق ويعيد التركيز إلى الزر
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    assert.equal(await focused(toggle), true)
    // النقر خارج القائمة يغلقها
    await toggle.click()
    await menu.waitFor()
    await page.getByRole('heading', { name: 'المرضى', level: 1 }).click()
    await menu.waitFor({ state: 'detached' })

    // يبقى عند فتح ملف والرجوع
    await table(page).getByRole('link', { name: 'مريضة اختبار اصطناعية' }).click()
    await page.waitForURL(`${base}/patients/142`)
    await page.getByRole('link', { name: 'العودة إلى المرضى' }).click()
    await table(page).waitFor()
    await expectHeaders(page, ['المريض', 'الجنس والعمر', 'تاريخ التسجيل', 'المتابعة', 'إجراءات'])

    // إظهار الكل
    await toggle.click()
    await page.getByRole('button', { name: 'إظهار كل الأعمدة' }).click()
    await expectHeaders(page, ALL_HEADERS)
    await page.keyboard.press('Escape')

    // في الذاكرة فقط: لا تخزين دائم، وإعادة التحميل تعيد الافتراضي
    await toggle.click()
    await menu.getByRole('checkbox', { name: 'المتابعة' }).uncheck()
    // مفاتيح devframes من أداة التطوير فقط، لا من التطبيق
    const stored = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))))
    assert.deepEqual(stored, [])
    await page.reload()
    await table(page).waitFor()
    await expectHeaders(page, ALL_HEADERS)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('CSV export: current filters and visible columns, file from the session, errors explained, nothing in the URL', async () => {
  let mode = 'ok'
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    acceptDownloads: true,
    api: {
      user: signedIn(DOCTOR),
      patients: listServer(SAMPLE),
      exportPatients: () =>
        mode === 'forbidden'
          ? { status: 403, json: { message: 'This action is unauthorized.' } }
          : mode === 'throttled'
            ? { status: 429, json: { message: 'Too Many Attempts.' } }
            : {
                status: 200,
                body: '\uFEFFرمز المريض,الاسم الكامل\nMS-0141,سارة الاصطناعية\n',
                headers: { 'content-type': 'text/csv; charset=UTF-8', 'content-disposition': 'attachment; filename=patients-2026-12-28.csv' },
              },
    },
  })
  try {
    await openList(page)
    await page.getByRole('searchbox', { name: 'بحث' }).fill('سارة')
    await page.getByRole('searchbox', { name: 'بحث' }).press('Enter')
    await results(page).getByText('نتيجة واحدة').waitFor()
    await page.getByLabel('التشخيص', { exact: true }).selectOption('ms')
    await results(page).getByText('نتيجة واحدة').waitFor()
    await results(page).getByRole('button', { name: /الأعمدة/ }).click()
    await page.getByRole('checkbox', { name: 'المستشفى' }).uncheck()
    await page.screenshot({ path: 'test-results/patients-columns.png' })
    await page.keyboard.press('Escape')

    const download = page.waitForEvent('download')
    await results(page).getByRole('button', { name: 'تصدير CSV' }).click()
    const file = await download
    assert.equal(file.suggestedFilename(), 'patients-2026-12-28.csv')
    const request = requestsOf(calls, 'exportPatients')[0]
    assert.equal(request.url.pathname, '/api/patients/export')
    assert.equal(request.url.searchParams.get('search'), 'سارة')
    assert.equal(request.url.searchParams.get('diagnosis'), 'ms')
    assert.deepEqual(request.url.searchParams.getAll('columns[]'), ['sex_age', 'diagnosis', 'registered', 'follow_up'])
    assert.equal(request.url.searchParams.has('page'), false, 'every matching patient, not one page')
    await page.getByText('نُزّل ملف CSV: مريض واحد.').waitFor()
    assert.equal(page.url(), `${base}/patients`)

    mode = 'forbidden'
    await results(page).getByRole('button', { name: 'تصدير CSV' }).click()
    await page.getByText('حسابك لا يملك صلاحية تصدير البيانات.').waitFor()
    mode = 'throttled'
    await results(page).getByRole('button', { name: 'تصدير CSV' }).click()
    await page.getByText('صدّرت عدة مرات خلال دقيقة. انتظر قليلاً ثم أعد المحاولة.').waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /unauthorized|Too Many/)

    // لا نتائج: لا شيء يُصدَّر
    await page.getByRole('searchbox', { name: 'بحث' }).fill('لا أحد')
    await page.getByRole('searchbox', { name: 'بحث' }).press('Enter')
    await results(page).getByText('لا نتائج مطابقة للبحث والفلاتر.').waitFor()
    assert.equal(await results(page).getByRole('button', { name: 'تصدير CSV' }).isDisabled(), true)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit: loads the saved record, sends all basic fields with row ids, then returns to the updated profile', async () => {
  let current = patientRecord()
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
    await page.goto(`${base}/patients/142`)
    await page.getByRole('link', { name: 'تعديل البيانات' }).click()
    await page.waitForURL(`${base}/patients/142/edit`)
    await page.getByRole('heading', { name: 'تعديل بيانات المريض', level: 1 }).waitFor()
    assert.equal(await page.title(), 'تعديل بيانات المريض | عيادة التصلب المتعدد')

    // القيم المحفوظة
    assert.equal(await textbox(page, 'الرقم الوطني').inputValue(), '00012345678')
    assert.equal(await textbox(page, 'الاسم الكامل').inputValue(), 'مريضة اختبار اصطناعية')
    assert.equal(await group(page, 'تاريخ التسجيل: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).isChecked(), true)
    assert.equal(await textbox(page, 'سنة التسجيل').inputValue(), '2024')
    assert.equal(await combo(page, 'شهر التسجيل').inputValue(), '3')
    assert.equal(await textbox(page, 'الطول').inputValue(), '165.5')
    assert.equal(await textbox(page, 'علب-سنة (Pack-years)').inputValue(), '0')
    assert.equal(await combo(page, 'حالة المتابعة').inputValue(), 'active')
    assert.equal(await page.getByRole('checkbox', { name: 'لا توجد أمراض مرافقة (سُئل المريض)' }).isChecked(), true)
    assert.equal(await textbox(page, 'مادة الحساسية').inputValue(), 'Penicillin')
    assert.equal(await textbox(page, 'تاريخ الموافقة').inputValue(), '2026-12-01')
    // التشخيص في القسم 05 لا في 01، ولا ملف موافقة هنا
    assert.equal(await page.locator('#section-core').getByRole('combobox', { name: 'التشخيص', exact: true }).count(), 0)
    assert.equal(await page.locator('#section-diagnosis').getByRole('combobox', { name: 'التشخيص', exact: true }).inputValue(), 'ms')
    assert.equal(await page.getByText('نسخة الموافقة الموقّعة (اختياري)').count(), 0)
    await page.screenshot({ path: 'test-results/patient-edit.png', fullPage: true })

    // التحقق في المتصفح: الاسم مطلوب ولا طلب
    await textbox(page, 'الاسم الكامل').fill('')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('أدخل الاسم الكامل.').waitFor()
    assert.equal(calls.updatePatient, 0)
    assert.equal(await focused(textbox(page, 'الاسم الكامل')), true)

    // المغادرة بتعديلات غير محفوظة تطلب تأكيداً
    await textbox(page, 'الاسم الكامل').fill('مريضة معدّلة اصطناعية')
    await page.getByRole('link', { name: 'العودة إلى ملف المريض' }).click()
    const dialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(page.url(), `${base}/patients/142/edit`)

    // تعديلات: حذف سطر حساسية، إضافة دواء، موافقة «لا»
    await page.getByRole('button', { name: 'حذف الحساسية 1' }).click()
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await page.getByRole('textbox', { name: 'اسم الدواء' }).nth(1).fill('Omega 3')
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'لا' }).check()
    await textbox(page, 'المهنة').fill('')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()

    await page.waitForURL(`${base}/patients/142`)
    await page.getByRole('heading', { name: 'مريضة معدّلة اصطناعية', level: 1 }).waitFor()
    await page.getByText('حُفظت تعديلات بيانات المريض.').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0, 'no leave warning after saving')

    const [put] = requestsOf(calls, 'updatePatient')
    assert.equal(put.method, 'PUT')
    assert.equal(put.url.pathname, '/api/patients/142')
    const body = put.json
    // كل حقول 1.1 حاضرة: الخادم يرفض حقلاً منسياً
    for (const key of ['national_id', 'full_name', 'sex', 'hospital_id', 'registration_date', 'registration_date_precision', 'phone', 'relative_phone', 'governorate', 'area_type', 'birth_year', 'birth_month', 'marital_status', 'education_level', 'occupation', 'employment_status', 'smoking_status', 'pack_years', 'height_cm', 'weight_kg', 'family_history_ms', 'ebv_history', 'reproductive_status', 'follow_up_status', 'follow_up_status_date', 'notes', 'research_consent', 'consent_date', 'no_comorbidities', 'comorbidities', 'no_known_allergies', 'allergies', 'medications']) {
      assert.ok(key in body, `${key} is sent`)
    }
    assert.equal(body.full_name, 'مريضة معدّلة اصطناعية')
    assert.equal(body.national_id, '00012345678')
    assert.equal(body.registration_date, '2024-03-01')
    assert.equal(body.registration_date_precision, 'month')
    assert.equal(body.hospital_id, 2)
    assert.equal(body.pack_years, 0, 'zero stays zero')
    assert.equal(body.height_cm, 165.5)
    assert.equal(body.occupation, null, 'a cleared field is sent as null')
    assert.equal(body.relative_phone, null)
    assert.equal(body.research_consent, false)
    assert.equal(body.consent_date, null, 'no consent date without consent')
    assert.equal(body.no_comorbidities, true)
    assert.deepEqual(body.comorbidities, [])
    assert.deepEqual(body.allergies, [], 'the removed allergy is left out, so the server deletes it')
    assert.deepEqual(body.medications, [
      { id: 7, drug_name: 'Vitamin D', dose: '50000 IU', is_current: true },
      { drug_name: 'Omega 3', dose: null, is_current: true },
    ])
    assert.equal('diagnosis' in body || 'history' in body || 'diagnostic_tests' in body, false, 'the basic request carries no diagnosis')
    assert.equal(calls.updateHistory + calls.updateDiagnosis + calls.createDiagnosis, 0, 'untouched clinical sections are not sent')
    assert.equal(page.url().includes('00012345678'), false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit: server refusals land on their fields, a dropped connection keeps the form, permission and missing record', async () => {
  let reply = 'invalid'
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      updatePatient: () =>
        reply === 'abort'
          ? 'abort'
          : {
              status: 422,
              json: {
                message: 'invalid',
                errors: {
                  national_id: ['الرقم الوطني مسجّل لمريض آخر (MS-0007).'],
                  'medications.0.id': ['The selected medications.0.id is invalid.'],
                  sex: ['لا يمكن تغيير الجنس إلى ذكر: لهذه المريضة حالات حمل مسجّلة.'],
                },
              },
            },
    },
  })
  try {
    await page.goto(`${base}/patients/142/edit`)
    await textbox(page, 'الرقم الوطني').waitFor()
    await page.getByRole('radio', { name: 'ذكر', exact: true }).check()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('لم تُحفظ التعديلات. راجع الحقول المعلّمة، وبقية ما أدخلته باقٍ في النموذج.').waitFor()
    await page.getByText('الرقم الوطني مسجّل لمريض آخر (MS-0007).').waitFor()
    await page.getByText('لا يمكن تغيير الجنس إلى ذكر: لهذه المريضة حالات حمل مسجّلة.').waitFor()
    await page.getByText('تحقق من قيمة «اسم الدواء».').waitFor()
    assert.equal(await textbox(page, 'الرقم الوطني').getAttribute('aria-invalid'), 'true')
    assert.equal(page.url(), `${base}/patients/142/edit`)
    assert.doesNotMatch(await page.locator('main').innerText(), /medications\.0|selected/)

    // انقطاع: النموذج يبقى بقيمه، والإعادة ممكنة
    reply = 'abort'
    await textbox(page, 'الرقم الوطني').fill('00099999999')
    await page.getByRole('radio', { name: 'أنثى', exact: true }).check()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText(/لم يتأكد حفظ «البيانات الأساسية»\..*الإعادة آمنة/).waitFor()
    assert.equal(await textbox(page, 'الرقم الوطني').inputValue(), '00099999999')
    assert.equal(await page.getByRole('button', { name: 'حفظ التعديلات' }).isEnabled(), true)
    assert.equal(calls.updatePatient, 2)
  } finally {
    await context.close()
  }

  // ممرض: لا صفحة تعديل، ولا رابط له في الملف
  const nurse = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE, NURSE_ROLE) } })
  try {
    await nurse.page.goto(`${base}/patients/142/edit`)
    await nurse.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(nurse.calls.patient, 0)
    await nurse.page.goto(`${base}/patients/142`)
    await nurse.page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
    assert.equal(await nurse.page.getByRole('link', { name: /تعديل البيانات|تصدير البطاقة/ }).count(), 0)
  } finally {
    await nurse.context.close()
  }

  const missing = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patient: () => ({ status: 404, json: { message: 'No query results' } }) } })
  try {
    await missing.page.goto(`${base}/patients/9/edit`)
    await missing.page.getByRole('heading', { name: 'لم يُعثر على هذا المريض' }).waitFor()
  } finally {
    await missing.context.close()
  }
})

test('edit clinical: complete sections 04 and 05 after registration, only the changed parts are sent', async () => {
  let current = patientRecord()
  const order = []
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      patient: () => ({ status: 200, json: { data: current } }),
      updateHistory: (route) => {
        order.push('history')
        current = { ...current, history: route.request().postDataJSON() }
        return { status: 200, json: { data: current } }
      },
      updateDiagnosis: (route) => {
        order.push('diagnosis')
        current = withDiagnosis(current, route.request().postDataJSON())
        return { status: 200, json: { data: current } }
      },
    },
  })
  try {
    await page.goto(`${base}/patients/142/edit`)
    await textbox(page, 'الرقم الوطني').waitFor()
    // الأرقام نفسها في نموذج التسجيل
    for (const [id, number] of [['history', '04'], ['diagnosis', '05'], ['basis', '06'], ['consent', '07']]) {
      assert.equal((await page.locator(`#section-${id}-heading`).innerText()).trim().startsWith(number), true, `${id} is ${number}`)
    }

    // التشخيص الحالي المحفوظ في القسمين 05 و06
    assert.equal(await combo(page, 'التشخيص').inputValue(), 'ms')
    assert.equal(await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /RRMS/ }).isChecked(), true)
    assert.equal(await group(page, 'نشاط المرض').getByRole('radio', { name: 'نشط', exact: true }).isChecked(), true)
    assert.equal(await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).isChecked(), true)
    assert.equal(await textbox(page, 'سنة التشخيص').inputValue(), '2021')
    assert.equal(await combo(page, 'شهر التشخيص').inputValue(), '5')
    assert.equal(await group(page, 'الانتشار في المكان (DIS)').getByRole('radio', { name: 'نعم' }).isChecked(), true)
    assert.equal(await checks(page, 'المناطق النموذجية المصابة').getByRole('checkbox', { name: 'حول البطينات' }).isChecked(), true)
    assert.equal(await textbox(page, 'حدّد «أخرى»').inputValue(), 'NMO panel')
    // لا فحوص تشخيصية هنا
    assert.equal(await page.getByText('نتائج الفحوص التشخيصية', { exact: true }).count(), 0)

    // استكمال: تاريخ المرض، والنمط، وتاريخ التشخيص باليوم
    await textbox(page, 'سنة أول عرض').fill('2019')
    await combo(page, 'شهر أول عرض').selectOption('9')
    await group(page, 'علاج DMT قبل التسجيل').getByRole('radio', { name: 'لا' }).check()
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'بصري' }).check()
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('3')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('1')
    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /SPMS/ }).check()
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'اليوم معروف' }).check()
    await page.getByLabel('تاريخ التشخيص', { exact: true }).fill('2021-05-14')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()

    await page.waitForURL(`${base}/patients/142`)
    assert.equal(calls.updatePatient, 0, 'the untouched basic data is not sent')
    assert.deepEqual(order, ['history', 'diagnosis'])
    const [history] = requestsOf(calls, 'updateHistory')
    assert.equal(history.url.pathname, '/api/patients/142/history')
    assert.deepEqual(history.json, {
      first_symptom_year: 2019,
      first_symptom_month: 9,
      first_attack_severity: null,
      first_attack_recovery: null,
      prior_dmt: 'no',
      relapses_before_registration: 3,
      relapses_12m_before_registration: 1,
      symptoms: [{ neuro_system: 'visual', details: null }],
    })
    const [diagnosis] = requestsOf(calls, 'updateDiagnosis')
    assert.equal(diagnosis.method, 'PUT')
    assert.equal(diagnosis.url.pathname, '/api/patients/142/diagnoses/31', 'the current diagnosis is corrected, not a new one')
    assert.deepEqual(diagnosis.json, {
      diagnosis: 'ms',
      diagnosis_other: null,
      phenotype: 'spms',
      disease_activity: 'active',
      diagnosis_date: '2021-05-14',
      diagnosis_date_precision: 'day',
      mcdonald_2024_met: 'yes',
      diagnostic_pathway: null,
      dis_met: true,
      dit_met: 'yes',
      alternatives_excluded: 'yes',
      notes: null,
      // كل سطر يحمل details صراحة، والتصحيح يحمل بصمة النسخة التي فُتحت عليها الصفحة
      findings: [
        { category: 'dis_region', code: 'periventricular', details: null },
        { category: 'dis_region', code: 'cortical_juxtacortical', details: null },
        { category: 'exclusion_test', code: 'other', details: 'NMO panel' },
      ],
      revision: 'rev-31-a',
    })

    // الملف المحدَّث يعرض النمط الجديد في الرأس، وتاريخ المرض والتشخيص في تبويبهما
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'التاريخ المرضي والتشخيص' }).click()
    await page.waitForURL(`${base}/patients/142/clinical-history`)
    await page.getByRole('region', { name: 'تاريخ المرض' }).getByText('أيلول 2019').waitFor()
    assert.match(await page.getByRole('region', { name: 'تاريخ المرض' }).innerText(), /بصري[\s\S]*3[\s\S]*1/)
    assert.match(await page.getByRole('region', { name: 'مريضة اختبار اصطناعية' }).innerText(), /SPMS/)
    assert.match(await page.getByRole('region', { name: 'التشخيص الحالي وأساسه' }).innerText(), /14 أيار 2021/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('edit clinical: a refused diagnosis after saved basic data says exactly what was saved; no clinical sections without clinical.manage', async () => {
  let refuse = true
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      updateDiagnosis: (route) =>
        refuse
          ? { status: 422, json: { message: 'invalid', errors: { diagnosis_date: ['The diagnosis date field must be a date before or equal to today.'] } } }
          : { status: 200, json: { data: withDiagnosis(fixtures.patient, route.request().postDataJSON()) } },
    },
  })
  try {
    await page.goto(`${base}/patients/142/edit`)
    await textbox(page, 'المهنة').fill('مهندسة')
    await group(page, 'نشاط المرض').getByRole('radio', { name: 'غير نشط' }).check()
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.getByText('حُفظ «البيانات الأساسية»، ولم يُحفظ «التشخيص». راجع الحقول المعلّمة، وبقية ما أدخلته باقٍ في النموذج.').waitFor()
    await page.getByText('تحقق من قيمة «سنة التشخيص».').waitFor()
    assert.equal(page.url(), `${base}/patients/142/edit`)
    assert.doesNotMatch(await page.locator('main').innerText(), /before or equal|diagnosis_date/)

    // الإعادة ترسل الجزأين مرة أخرى، والبيانات الأساسية دون أثر جديد
    refuse = false
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.waitForURL(`${base}/patients/142`)
    assert.equal(calls.updatePatient, 2)
    assert.equal(calls.updateDiagnosis, 2)
    assert.equal(requestsOf(calls, 'updateDiagnosis').at(-1).json.disease_activity, 'inactive')
  } finally {
    await context.close()
  }

  // من يعدّل البيانات الأساسية دون صلاحية سريرية: لا أقسام 04-06 ولا طلباتها
  const basicOnly = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['patients.view', 'patients.manage']) } })
  try {
    await basicOnly.page.goto(`${base}/patients/142/edit`)
    await textbox(basicOnly.page, 'الرقم الوطني').waitFor()
    assert.equal(await sectionHeading(basicOnly.page, 'التشخيص ونمط المرض').count(), 0)
    assert.equal(await sectionHeading(basicOnly.page, 'تاريخ المرض').count(), 0)
    await basicOnly.page.getByText('تاريخ المرض والتشخيص يعدّلهما من يملك صلاحية البيانات السريرية.', { exact: false }).waitFor()
    await textbox(basicOnly.page, 'المهنة').fill('مهندسة')
    await basicOnly.page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await basicOnly.page.waitForURL(`${base}/patients/142`)
    assert.equal(basicOnly.calls.updatePatient, 1)
    assert.equal(basicOnly.calls.updateHistory + basicOnly.calls.updateDiagnosis, 0)
  } finally {
    await basicOnly.context.close()
  }
})

test('patient card: masked national ID, print button, print layout, audited request, permission', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await page.addInitScript(() => {
      window.__printed = 0
      window.print = () => {
        window.__printed++
      }
    })
    await page.goto(`${base}/patients/142`)
    await page.getByRole('link', { name: 'تصدير البطاقة' }).click()
    await page.waitForURL(`${base}/patients/142/print`)
    const card = page.getByRole('article', { name: 'بطاقة المريض' })
    await card.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()

    // الطلب الخاص بالبطاقة (يُسجَّل كطباعة في الخادم)، لا الملف الكامل
    assert.equal(requestsOf(calls, 'patientCard').at(-1).url.pathname, '/api/patients/142/export')
    assert.equal(await page.title(), 'بطاقة المريض MS-0142 | عيادة التصلب المتعدد')
    const text = await card.innerText()
    assert.match(text, /•••678/)
    assert.equal(text.includes('00012345678'), false)
    assert.equal(await card.getByRole('button', { name: 'إظهار' }).count(), 0, 'no way to reveal the number on the card')
    assert.match(text, /بطاقة المريض/)
    assert.match(text, /وثيقة طبية سرية/)
    assert.match(text, /طبعها مستخدم الاختبار/)
    assert.match(text, /Penicillin · طفح/)
    assert.match(text, /RRMS - ناكس هاجع/)

    await page.getByRole('button', { name: 'طباعة / حفظ PDF' }).click()
    assert.equal(await page.evaluate(() => window.__printed), 1)

    // تخطيط الطباعة: شريط الأدوات مخفي، عمودان
    await page.screenshot({ path: 'test-results/patient-card-screen.png', fullPage: true })
    await page.emulateMedia({ media: 'print' })
    assert.equal(await page.getByRole('button', { name: 'طباعة / حفظ PDF' }).isVisible(), false)
    const columns = await card.evaluate((el) => getComputedStyle(el.querySelector('.print\\:grid-cols-2')).gridTemplateColumns.split(' ').length)
    assert.equal(columns, 2)
    await page.pdf({ path: 'test-results/patient-card.pdf', format: 'A4', printBackground: true })
    // عرض صفحة A4 تقريباً (794 بكسل) للقطة التوثيق
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.screenshot({ path: 'test-results/patient-card-print.png', fullPage: true })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // بلا صلاحية تصدير: لا صفحة ولا طلب
  const entry = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DATA_ENTRY, { code: 'data_entry', name_ar: 'مدخل بيانات', name_en: 'Data entry' }) } })
  try {
    await entry.page.goto(`${base}/patients/142/print`)
    await entry.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(entry.calls.patientCard, 0)
  } finally {
    await entry.context.close()
  }

  // محذوف أو غير موجود، وخطأ خادم دون تفاصيل تقنية
  const missing = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patientCard: (route) => (route.request().url().includes('/9/') ? { status: 404, json: {} } : { status: 500, json: { message: 'Server Error', trace: 'x' } }) },
  })
  try {
    await missing.page.goto(`${base}/patients/9/print`)
    await missing.page.getByRole('heading', { name: 'لم يُعثر على هذا المريض' }).waitFor()
    await missing.page.goto(`${base}/patients/142/print`)
    await missing.page.getByText('تعذّر تحميل بطاقة المريض.', { exact: false }).waitFor({ timeout: 15000 })
    assert.doesNotMatch(await missing.page.locator('main').innerText(), /Server Error|trace/)
  } finally {
    await missing.context.close()
  }

  // القوائم لم تصل: لا بطاقة بالرموز الخام ولا طباعة، ثم إعادة المحاولة تُظهرها بالتسميات
  let lookupsUp = false
  const unlabeled = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), lookups: () => (lookupsUp ? { status: 200, json: fixtures.lookups } : { status: 500, json: { message: 'Server Error' } }) },
  })
  try {
    const { page } = unlabeled
    await page.goto(`${base}/patients/142/print`)
    await page.getByText('تعذّر تحميل تسميات البطاقة.', { exact: false }).waitFor({ timeout: 15000 })
    assert.equal(await page.getByRole('article', { name: 'بطاقة المريض' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'طباعة / حفظ PDF' }).isDisabled(), true)
    lookupsUp = true
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    const card = page.getByRole('article', { name: 'بطاقة المريض' })
    await card.waitFor()
    assert.match(await card.innerText(), /التصلب المتعدد \(MS\)/)
    assert.equal(await page.getByRole('button', { name: 'طباعة / حفظ PDF' }).isEnabled(), true)
  } finally {
    await unlabeled.context.close()
  }
})

test('card data shape: the helper card never carries the full national ID', () => {
  const card = cardOf(fixtures.patient)
  assert.equal('national_id' in card, false)
  assert.equal(card.national_id_tail, '678')
})

test('live local Laravel: edit, CSV and card on a synthetic patient', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development doctor')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true })
  const page = await context.newPage()
  const serial = String(Date.now()).slice(-8)
  const nationalId = `07${serial}`
  const letters = serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])
  const name = `مريض تعديل ${letters}`
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  try {
    await page.addInitScript(() => {
      window.print = () => {}
    })
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const created = await page.request.post(`${base}/api/patients`, {
      data: {
        national_id: nationalId,
        full_name: name,
        sex: 'female',
        hospital_id: 1,
        registration_date: today,
        allergies: [{ allergen: 'Penicillin' }, { allergen: 'Sulfa' }],
        diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
      },
      headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf },
    })
    assert.equal(created.status(), 201)
    const id = (await created.json()).data.id

    // التعديل من الواجهة: الاسم، حذف حساسية، دواء جديد
    await page.goto(`${base}/patients/${id}/edit`)
    await textbox(page, 'الاسم الكامل').fill(`${name} معدّل`)
    await page.getByRole('button', { name: 'حذف الحساسية 2' }).click()
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await page.getByRole('textbox', { name: 'اسم الدواء' }).fill('Vitamin D')
    await textbox(page, 'الطول').fill('170')
    // استكمال القسمين 04 و05 بعد التسجيل
    await textbox(page, 'سنة أول عرض').fill('2018')
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('0')
    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /SPMS/ }).check()
    await group(page, 'نشاط المرض').getByRole('radio', { name: 'غير نشط' }).check()
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'السنة فقط' }).check()
    await textbox(page, 'سنة التشخيص').fill('2020')
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
    await page.waitForURL(`${base}/patients/${id}`)
    await page.getByRole('heading', { name: `${name} معدّل`, level: 1 }).waitFor()
    const saved = await (await page.request.get(`${base}/api/patients/${id}`, { headers: { Accept: 'application/json', Origin: base, Referer: `${base}/` } })).json()
    assert.deepEqual(saved.data.allergies.map((row) => row.allergen), ['Penicillin'])
    assert.deepEqual(saved.data.medications.map((row) => row.drug_name), ['Vitamin D'])
    assert.equal(saved.data.height_cm, 170)
    assert.equal(saved.data.diagnoses.length, 1, 'the current diagnosis is corrected in place, not duplicated')
    assert.equal(saved.data.diagnoses[0].phenotype, 'spms')
    assert.equal(saved.data.diagnoses[0].disease_activity, 'inactive')
    assert.equal(saved.data.diagnoses[0].diagnosis_date, '2020-01-01')
    assert.equal(saved.data.diagnoses[0].diagnosis_date_precision, 'year')
    assert.equal(saved.data.history.first_symptom_year, 2018)
    assert.equal(saved.data.history.relapses_before_registration, 0, 'zero stays zero')

    // CSV من الخادم الحقيقي: BOM، الرقم مخفي، والبحث مطبّق
    await page.goto(`${base}/patients`)
    await page.getByRole('searchbox', { name: 'بحث' }).fill(letters)
    await page.getByRole('searchbox', { name: 'بحث' }).press('Enter')
    await results(page).getByText('نتيجة واحدة').waitFor()
    const download = page.waitForEvent('download')
    await results(page).getByRole('button', { name: 'تصدير CSV' }).click()
    const file = await download
    assert.match(file.suggestedFilename(), /^patients-\d{4}-\d{2}-\d{2}\.csv$/)
    const csv = await readFile(await file.path(), 'utf8')
    assert.equal(csv.charCodeAt(0), 0xfeff)
    assert.match(csv, new RegExp(`\\*\\*\\*${nationalId.slice(-3)}`))
    assert.equal(csv.includes(nationalId), false)
    assert.equal(csv.trim().split('\n').length, 2, 'the header and the one matching patient')

    // البطاقة
    await page.goto(`${base}/patients/${id}/print`)
    const card = page.getByRole('article', { name: 'بطاقة المريض' })
    await card.getByRole('heading', { name: `${name} معدّل`, level: 1 }).waitFor()
    assert.equal((await card.innerText()).includes(nationalId), false)
    await card.getByText(`•••${nationalId.slice(-3)}`).waitFor()
    // التسميات العربية من القوائم الحقيقية حاضرة لحظة ظهور البطاقة، لا الرموز
    const cardText = await card.innerText()
    assert.match(cardText, /غير نشط/)
    assert.doesNotMatch(cardText, /\b(?:inactive|spms|female)\b/)
    await page.screenshot({ path: 'test-results/patient-card-live.png', fullPage: true })

    assert.equal(consoleLines.some((line) => line.includes(serial)), false)
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(storage.includes(serial), false)
  } finally {
    await context.close()
  }
})
