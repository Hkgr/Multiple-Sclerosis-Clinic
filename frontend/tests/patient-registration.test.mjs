// اختبارات تسجيل مريض جديد (3B) والتقييم العصبي الأساسي.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, fixtures, getBrowser, pageFor, signedIn } from './helpers.mjs'

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const thisYear = Number(today.slice(0, 4))

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']

const textbox = (page, name) => page.getByRole('textbox', { name, exact: true })
const combo = (page, name) => page.getByRole('combobox', { name, exact: true })
const group = (page, name) => page.getByRole('radiogroup', { name, exact: true })
const checks = (page, name) => page.getByRole('group', { name, exact: true })
const section = (page, title) => page.getByRole('button', { name: new RegExp(title) })
const saveButton = (page) => page.getByRole('button', { name: 'حفظ المريض', exact: true })
const createBody = (calls) => calls.requests.filter((r) => r.name === 'createPatient').map((r) => r.json)

async function openNew(page) {
  // Laravel يضع XSRF-TOKEN مع كل رد لجلسة قائمة؛ هنا الجلسة مُحاكاة دون تسجيل دخول
  await page.context().addCookies([{ name: 'XSRF-TOKEN', value: 'test-xsrf', url: base }])
  await page.goto(`${base}/patients/new`)
  await page.getByRole('heading', { name: 'تسجيل مريض جديد' }).waitFor()
  await textbox(page, 'الرقم الوطني').waitFor()
}

async function fillMinimum(page, { nationalId = '٠٠٠٠١٢٣٤٥٦', diagnosis = 'ms' } = {}) {
  await textbox(page, 'الرقم الوطني').fill(nationalId)
  await textbox(page, 'الاسم الكامل').fill('مريضة اختبار اصطناعية')
  await page.getByRole('radio', { name: 'أنثى', exact: true }).check()
  await page.getByRole('radio', { name: 'مستشفى إدلب الوطني', exact: true }).check()
  await combo(page, 'التشخيص').selectOption(diagnosis)
}

async function expand(page, title) {
  const button = section(page, title)
  if ((await button.getAttribute('aria-expanded')) === 'false') await button.click()
}

test('entry point, permissions and the direct route', async () => {
  // طبيب: الزر في صفحة المرضى، والمسار لا يتعارض مع /patients/{id}
  const doctor = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await doctor.page.goto(`${base}/patients`)
    await doctor.page.getByRole('link', { name: 'إضافة مريض' }).click()
    await doctor.page.waitForURL(`${base}/patients/new`)
    await doctor.page.getByRole('heading', { name: 'تسجيل مريض جديد' }).waitFor()
    assert.equal(await doctor.page.title(), 'تسجيل مريض جديد | عيادة التصلب المتعدد')
    assert.equal(await doctor.page.getByRole('link', { name: 'العودة إلى المرضى' }).getAttribute('href'), '/patients')
    await doctor.page.goto(`${base}/patients/142`)
    await doctor.page.getByText('هذه الصفحة قيد البناء').waitFor()
    assert.deepEqual(doctor.errors, [])
  } finally {
    await doctor.context.close()
  }

  // ممرض: لا زر، والرابط المباشر محجوب دون أي طلب إنشاء أو قوائم
  const nurse = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE, { code: 'nurse', name_ar: 'ممرض/ة', name_en: 'Nurse' }) } })
  try {
    await nurse.page.goto(`${base}/patients`)
    await nurse.page.getByRole('heading', { name: 'المرضى', level: 1 }).waitFor()
    assert.equal(await nurse.page.getByRole('link', { name: 'إضافة مريض' }).count(), 0)
    await nurse.page.goto(`${base}/patients/new`)
    await nurse.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(nurse.calls.createPatient + nurse.calls.lookups, 0)
  } finally {
    await nurse.context.close()
  }

  // صلاحية واحدة لا تكفي: patients.manage دون clinical.manage
  const partial = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['patients.view', 'patients.manage']) } })
  try {
    await partial.page.goto(`${base}/patients/new`)
    await partial.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
  } finally {
    await partial.context.close()
  }

  // الإنشاء دون عرض القائمة: الرجوع إلى لوحة التحكم، ولا رابط ميت إلى المرضى
  const entry = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['patients.manage', 'clinical.manage']) } })
  try {
    await openNew(entry.page)
    assert.equal(await entry.page.getByRole('link', { name: 'العودة إلى لوحة التحكم' }).count(), 1)
    await fillMinimum(entry.page)
    await saveButton(entry.page).click()
    await entry.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(await entry.page.getByRole('link', { name: 'العودة إلى المرضى' }).count(), 0)
  } finally {
    await entry.context.close()
  }
})

test('minimum registration: one POST, exact payload, Arabic digits, no national ID on success', async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: async (route) => {
        await pending
        return { status: 201, json: { data: { id: 501, code: 'MS-0501', full_name: route.request().postDataJSON().full_name, diagnoses: [] } } }
      },
    },
  })
  try {
    await openNew(page)
    assert.equal(await page.getByLabel('تاريخ التسجيل').inputValue(), today)
    assert.equal(await textbox(page, 'الرقم الوطني').evaluate((el) => getComputedStyle(el).direction), 'ltr')
    await fillMinimum(page)
    await saveButton(page).click()
    const saving = page.getByRole('button', { name: 'جارٍ الحفظ…' })
    await saving.waitFor()
    assert.equal(await saving.isDisabled(), true)
    await textbox(page, 'الاسم الكامل').press('Enter')
    await saving.click({ force: true })
    release()

    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(calls.createPatient, 1)
    assert.deepEqual(createBody(calls)[0], {
      national_id: '0000123456',
      full_name: 'مريضة اختبار اصطناعية',
      sex: 'female',
      hospital_id: 1,
      registration_date: today,
      diagnosis: { diagnosis: 'ms' },
    })
    const request = calls.requests.find((r) => r.name === 'createPatient')
    assert.equal(request.url.pathname, '/api/patients')
    assert.equal(request.headers['x-xsrf-token'], 'test-xsrf')

    const panel = page.locator('main')
    await panel.getByText('MS-0501').waitFor()
    assert.doesNotMatch(await panel.innerText(), /0000123456|٠٠٠٠١٢٣٤٥٦/)
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).waitFor()
    await page.getByRole('link', { name: 'العودة إلى المرضى' }).waitFor()
    assert.equal(await page.getByRole('link', { name: /فتح الملف/ }).count(), 0)

    const stored = await page.evaluate(() =>
      [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))),
    )
    assert.deepEqual(stored, [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('extended registration: every section, collapsed values kept, partial dates, zeros and findings', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page, { nationalId: '0001234' })
    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /RRMS/ }).check()

    await expand(page, '1.1 بيانات المريض')
    await textbox(page, 'رقم الهاتف').fill('٠٩٣٣١٢٣٤٥٦')
    await textbox(page, 'سنة الميلاد').fill('1990')
    await combo(page, 'شهر الميلاد (اختياري مع السنة)').selectOption('4')
    await group(page, 'التدخين').getByRole('radio', { name: 'سابق' }).check()
    await textbox(page, 'علب-سنة (Pack-years)').fill('0')
    await textbox(page, 'الطول').fill('165.5')
    await group(page, 'الحالة الإنجابية الحالية').getByRole('radio', { name: 'تخطيط للحمل' }).check()
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'لا' }).check()
    // طي القسم لا يمسح القيم
    await section(page, '1.1 بيانات المريض').click()
    await expand(page, '1.1 بيانات المريض')
    assert.equal(await textbox(page, 'رقم الهاتف').inputValue(), '٠٩٣٣١٢٣٤٥٦')

    await expand(page, 'الأمراض المرافقة والحساسية')
    await checks(page, 'الأمراض المرافقة الموجودة').getByRole('checkbox', { name: 'سكري' }).check()
    await textbox(page, 'تفاصيل: سكري').fill('نوع 2')
    await page.getByRole('button', { name: 'إضافة حساسية' }).click()
    await textbox(page, 'مادة الحساسية').fill('Penicillin')
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await textbox(page, 'اسم الدواء').fill('Metformin')
    await page.getByRole('checkbox', { name: 'يتناوله حالياً' }).uncheck()

    await expand(page, '1.2 تاريخ المرض')
    await textbox(page, 'سنة أول عرض').fill('2019')
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('3')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('0')
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'بصري' }).check()
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'حسي' }).check()
    await textbox(page, 'تفاصيل: بصري').fill('التهاب عصب بصري')

    await expand(page, 'تفاصيل التشخيص وأساسه')
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).check()
    await textbox(page, 'سنة التشخيص').fill('2021')
    await combo(page, 'شهر التشخيص').selectOption('5')
    await group(page, 'الانتشار في المكان (DIS)').getByRole('radio', { name: 'نعم' }).check()
    const regions = checks(page, 'المناطق النموذجية المصابة')
    await regions.getByRole('checkbox', { name: 'العصب البصري' }).check()
    await regions.getByRole('checkbox', { name: 'النخاع الشوكي' }).check()
    await regions.getByText('2 / 5').waitFor()
    await checks(page, 'الأدلة المتوفرة').getByRole('checkbox', { name: 'MRI', exact: true }).check()
    await checks(page, 'الأدلة المتوفرة').getByRole('checkbox', { name: 'أخرى' }).check()
    await page.getByRole('group', { name: 'الأدلة المتوفرة' }).getByRole('textbox', { name: 'حدّد «أخرى»' }).fill('فحص سريري إضافي')
    await checks(page, 'فحوص الاستبعاد المُجراة').getByRole('checkbox', { name: 'B12' }).check()
    await page.screenshot({ path: 'test-results/patient-new-extended-1440.png', fullPage: true })

    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(calls.createPatient, 1)
    const body = createBody(calls)[0]
    assert.equal(body.phone, '0933123456')
    assert.equal(body.birth_year, 1990)
    assert.equal(body.birth_month, 4)
    assert.equal(body.pack_years, 0)
    assert.equal(body.height_cm, 165.5)
    assert.equal(body.reproductive_status, 'planning')
    assert.equal(body.research_consent, false)
    assert.equal('follow_up_status' in body, false)
    assert.equal('no_comorbidities' in body, false)
    assert.equal('no_known_allergies' in body, false)
    assert.deepEqual(body.comorbidities, [{ comorbidity: 'diabetes', details: 'نوع 2' }])
    assert.deepEqual(body.allergies, [{ allergen: 'Penicillin' }])
    assert.deepEqual(body.medications, [{ drug_name: 'Metformin', is_current: false }])
    assert.deepEqual(body.history, {
      first_symptom_year: 2019,
      relapses_before_registration: 3,
      relapses_12m_before_registration: 0,
      symptoms: [{ neuro_system: 'visual', details: 'التهاب عصب بصري' }, { neuro_system: 'sensory' }],
    })
    assert.deepEqual(body.diagnosis, {
      diagnosis: 'ms',
      phenotype: 'rrms',
      diagnosis_date: '2021-05-01',
      diagnosis_date_precision: 'month',
      dis_met: true,
      findings: [
        { category: 'dx_evidence', code: 'mri' },
        { category: 'dx_evidence', code: 'other', details: 'فحص سريري إضافي' },
        { category: 'dis_region', code: 'optic_nerve' },
        { category: 'dis_region', code: 'spinal_cord' },
        { category: 'exclusion_test', code: 'b12' },
      ],
    })
    assert.equal(JSON.stringify(body).includes('null'), false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('1.4 diagnostic results: every test of the paper register, incomplete rows refused, server errors mapped', async () => {
  let refuse = true
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: () => {
        if (!refuse) return { status: 201, json: { data: { id: 503, code: 'MS-0503', full_name: 'x' } } }
        refuse = false
        return { status: 422, json: { message: 'x', errors: { 'diagnostic_tests.1.kflc_index': ['رسالة تجريبية من الخادم.'] } } }
      },
    },
  })
  try {
    await openNew(page)
    // الأقسام مفتوحة من البداية، فتظهر كل حقول السجل
    for (const title of ['1.1 بيانات المريض', 'الأمراض المرافقة والحساسية', '1.2 تاريخ المرض', 'تفاصيل التشخيص وأساسه']) {
      assert.equal(await section(page, title).getAttribute('aria-expanded'), 'true')
    }
    await fillMinimum(page)
    // تاريخ المرض يُحفظ دون سنة أول عرض
    await group(page, 'شدة النوبة الأولى').getByRole('radio', { name: 'خفيف' }).check()

    await group(page, 'AQP4-IgG').getByRole('radio', { name: 'سلبي' }).check()
    await group(page, 'طريقة AQP4-IgG').getByRole('radio', { name: 'CBA' }).check()
    await group(page, 'طريقة MOG-IgG').getByRole('radio', { name: 'ELISA' }).check()
    await saveButton(page).click()
    await page.getByText('أدخل نتيجة الفحص.').waitFor()
    assert.equal(calls.createPatient, 0)

    await group(page, 'MOG-IgG').getByRole('radio', { name: 'إيجابي' }).check()
    await group(page, 'OCB في CSF').getByRole('radio', { name: 'موجودة' }).check()
    await page.getByLabel('تاريخ OCB (اختياري)').fill('2025-05-01')
    await textbox(page, 'قيمة مشعر KFLC').fill('٨.٢')
    await group(page, 'VEP').getByRole('radio', { name: 'غير طبيعي' }).check()
    await textbox(page, 'RNFL يمين').fill('92')
    await textbox(page, 'RNFL يسار').fill('88.5')
    await page.screenshot({ path: 'test-results/patient-new-tests-1440.png', fullPage: true })
    await saveButton(page).click()
    await page.getByText('رسالة تجريبية من الخادم.').waitFor()
    assert.equal(await textbox(page, 'قيمة مشعر KFLC').evaluate((el) => document.activeElement === el), true)

    await textbox(page, 'قيمة مشعر KFLC').fill('8.3')
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const body = createBody(calls)[1]
    assert.deepEqual(body.history, { first_attack_severity: 'mild' })
    assert.deepEqual(body.diagnostic_tests, [
      { test_type: 'csf_ocb', result: 'present', test_date: '2025-05-01' },
      { test_type: 'kflc', kflc_index: 8.3 },
      { test_type: 'aqp4_igg', result: 'negative', method: 'cba' },
      { test_type: 'mog_igg', result: 'positive', method: 'elisa' },
      { test_type: 'vep', result: 'abnormal' },
      { test_type: 'oct', rnfl_right_um: 92, rnfl_left_um: 88.5 },
    ])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('diagnosis switching clears the phenotype; «other» is required only when chosen; male drops reproductive status', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await expand(page, '1.1 بيانات المريض')
    await group(page, 'الحالة الإنجابية الحالية').getByRole('radio', { name: 'حمل حالي' }).check()
    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /SPMS/ }).check()

    await combo(page, 'التشخيص').selectOption('other')
    assert.equal(await group(page, 'نمط التصلب المتعدد (Lublin)').count(), 0)
    await saveButton(page).click()
    await page.getByText('أدخل التشخيص الآخر.').waitFor()
    assert.equal(await textbox(page, 'التشخيص الآخر').evaluate((el) => document.activeElement === el), true)
    assert.equal(calls.createPatient, 0)
    await textbox(page, 'التشخيص الآخر').fill('التهاب أوعية مركزي')

    // العودة إلى MS: النمط السابق لا يعود، و«أخرى» لا تُرسل
    await combo(page, 'التشخيص').selectOption('ms')
    assert.equal(await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: 'غير محدد' }).isChecked(), true)
    await combo(page, 'التشخيص').selectOption('other')
    assert.equal(await textbox(page, 'التشخيص الآخر').inputValue(), '')
    await textbox(page, 'التشخيص الآخر').fill('التهاب أوعية مركزي')
    await page.getByRole('radio', { name: 'ذكر', exact: true }).check()
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const body = createBody(calls)[0]
    assert.deepEqual(body.diagnosis, { diagnosis: 'other', diagnosis_other: 'التهاب أوعية مركزي' })
    assert.equal(body.sex, 'male')
    assert.equal('reproductive_status' in body, false)
  } finally {
    await context.close()
  }
})

test('client validation: allergy conflict and relapse counts open the right section, focus the field and send nothing', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await expand(page, 'الأمراض المرافقة والحساسية')
    await page.getByRole('button', { name: 'إضافة حساسية' }).click()
    await textbox(page, 'مادة الحساسية').fill('Sulfa')
    await page.getByRole('checkbox', { name: 'لا توجد حساسية دوائية معروفة (سُئل المريض)' }).check()
    assert.equal(await page.getByRole('button', { name: 'إضافة حساسية' }).isDisabled(), true)
    await section(page, 'الأمراض المرافقة والحساسية').click() // طي القسم قبل الحفظ

    await expand(page, '1.2 تاريخ المرض')
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('1')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('2')
    await section(page, '1.2 تاريخ المرض').click()

    await saveButton(page).click()
    await page.getByText('اخترت «لا توجد حساسية دوائية معروفة» مع حساسية مسجّلة.', { exact: false }).waitFor()
    await page.getByText('انتكاسات آخر 12 شهراً لا يمكن أن تتجاوز العدد الكلي.').waitFor()
    assert.equal(await section(page, 'الأمراض المرافقة والحساسية').getAttribute('aria-expanded'), 'true')
    assert.equal(await section(page, '1.2 تاريخ المرض').getAttribute('aria-expanded'), 'true')
    await section(page, 'الأمراض المرافقة والحساسية').getByText('خطأ واحد').waitFor()
    // لا شيء يُمسح تلقائياً
    assert.equal(await textbox(page, 'مادة الحساسية').inputValue(), 'Sulfa')
    assert.equal(
      await page.getByRole('checkbox', { name: 'لا توجد حساسية دوائية معروفة (سُئل المريض)' }).evaluate((el) => document.activeElement === el),
      true,
    )
    await page.getByText('2 حقول تحتاج مراجعة').waitFor()
    assert.equal(calls.createPatient, 0)
  } finally {
    await context.close()
  }
})

test('server 422: duplicate national ID and nested errors in Arabic, inputs kept', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: () => ({
        status: 422,
        json: {
          message: 'The given data was invalid.',
          errors: {
            national_id: ['الرقم الوطني مستخدم من قبل.'],
            'history.symptoms.0.neuro_system': ['حقل history.symptoms.0.neuro_system مطلوب.'],
            'diagnosis.findings': ['أسس التشخيص فيها خيار غير صحيح أو مكرر.'],
            something_new: ['The something new field is invalid.'],
          },
        },
      }),
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page, { nationalId: '0000999' })
    await expand(page, '1.2 تاريخ المرض')
    await textbox(page, 'سنة أول عرض').fill('2020')
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'بصري' }).check()
    await section(page, '1.2 تاريخ المرض').click()
    await saveButton(page).click()

    await page.getByRole('alert').filter({ hasText: 'لم يُحفظ المريض. راجع الحقول المعلّمة.' }).waitFor()
    await page.getByText('الرقم الوطني مستخدم من قبل.').waitFor()
    await page.getByText('حقل نوع العرض الأول مطلوب.').waitFor()
    await page.getByText('أسس التشخيص فيها خيار غير صحيح أو مكرر.').waitFor()
    await page.getByText('رفض الخادم قيمة لا تظهر في هذا النموذج. راجع البيانات أو أبلغ مسؤول النظام.').waitFor()
    assert.equal(await section(page, '1.2 تاريخ المرض').getAttribute('aria-expanded'), 'true')
    assert.equal(await section(page, 'تفاصيل التشخيص وأساسه').getAttribute('aria-expanded'), 'true')
    assert.doesNotMatch(await page.locator('main').innerText(), /history\.symptoms|neuro_system|something new/)
    assert.equal(await textbox(page, 'الرقم الوطني').evaluate((el) => document.activeElement === el), true)
    assert.equal(await textbox(page, 'الاسم الكامل').inputValue(), 'مريضة اختبار اصطناعية')
    assert.equal(calls.createPatient, 1)
    await page.screenshot({ path: 'test-results/patient-new-422.png', fullPage: true })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('uncertain save: network failure after sending blocks resubmission until the record is checked', async () => {
  // الحالة 1: المريض حُفظ فعلاً قبل انقطاع الاتصال
  const found = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: () => 'abort',
      patients: (route) => {
        const search = new URL(route.request().url()).searchParams.get('search')
        // البحث بالبادئة قد يعيد أكثر من مريض: المطابقة الكاملة وحدها تُعتمد
        return {
          status: 200,
          json: {
            data: [
              { id: 77, code: 'MS-0077', full_name: 'مريض آخر', national_id: `${search}9` },
              { id: 78, code: 'MS-0078', full_name: 'مريضة اختبار اصطناعية', national_id: search },
            ],
            links: {},
            meta: { total: 2 },
          },
        }
      },
    },
  })
  try {
    await openNew(found.page)
    await fillMinimum(found.page, { nationalId: '٠٠٠٤٤٤' })
    await saveButton(found.page).click()
    await found.page.getByText('الحفظ غير مؤكد.').waitFor()
    assert.equal(await saveButton(found.page).isDisabled(), true)
    await found.page.getByRole('button', { name: 'التحقق من السجل' }).click()
    await found.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    await found.page.locator('main').getByText('MS-0078').waitFor()
    assert.equal(found.calls.createPatient, 1)
    assert.equal(found.calls.requests.find((r) => r.name === 'patients').url.searchParams.get('search'), '000444')
  } finally {
    await found.context.close()
  }

  // الحالة 2: لم يُحفظ، فيُسمح بالحفظ مجدداً
  const missing = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: (route, count) => (count === 1 ? 'abort' : { status: 201, json: { data: { id: 502, code: 'MS-0502', full_name: 'x' } } }),
      patients: () => ({ status: 200, json: { data: [], links: {}, meta: { total: 0 } } }),
    },
  })
  try {
    await openNew(missing.page)
    await fillMinimum(missing.page)
    await saveButton(missing.page).click()
    await missing.page.getByRole('button', { name: 'التحقق من السجل' }).click()
    await missing.page.getByText('لم يُعثر على مريض بهذا الرقم الوطني في السجل', { exact: false }).waitFor()
    await saveButton(missing.page).click()
    await missing.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(missing.calls.createPatient, 2)
  } finally {
    await missing.context.close()
  }

  // 500 قد يحدث بعد الحفظ (تحديث التنبيهات بعد المعاملة): غير مؤكد أيضاً، ولا تظهر تفاصيل تقنية
  const server = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), createPatient: () => ({ status: 500, json: { message: 'Server Error', exception: 'QueryException', trace: ['secret-frame'] } }) },
  })
  try {
    await openNew(server.page)
    await fillMinimum(server.page)
    await saveButton(server.page).click()
    await server.page.getByText('الحفظ غير مؤكد.').waitFor()
    assert.doesNotMatch(await server.page.locator('body').innerText(), /secret-frame|QueryException/)
    assert.equal(server.calls.createPatient, 1)
  } finally {
    await server.context.close()
  }
})

test('leaving a modified form asks first; a clean form leaves freely', async () => {
  const { context, page } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link', { name: 'لوحة التحكم' }).click()
    await page.waitForURL(`${base}/dashboard`)

    await openNew(page)
    await textbox(page, 'الاسم الكامل').fill('مسودة')
    await page.getByRole('link', { name: 'إلغاء' }).click()
    const dialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(page.url(), `${base}/patients/new`)
    assert.equal(await textbox(page, 'الاسم الكامل').inputValue(), 'مسودة')

    await page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link', { name: 'المرضى' }).click()
    await dialog.getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await page.waitForURL(`${base}/patients`)
  } finally {
    await context.close()
  }
})

test('baseline assessment: optional, needs a result, EDSS scale, T25FW «unable», failure keeps patient and values', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createAssessment: (route, count) =>
        count === 1
          ? { status: 422, json: { message: 'x', errors: { edss: ['قيمة EDSS غير صحيحة: 0، أو من 1 إلى 10 بخطوة 0.5.'] } } }
          : { status: 201, json: { data: { id: 9, context: 'baseline', assessment_date: route.request().postDataJSON().assessment_date } } },
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page)
    await saveButton(page).click()
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    await form.waitFor()

    const edss = form.getByRole('radiogroup', { name: 'EDSS (درجة واحدة، يحددها الفاحص)' })
    const labels = await edss.getByRole('radio').evaluateAll((inputs) => inputs.map((input) => input.value))
    assert.deepEqual(labels.slice(0, 4), ['', '0', '1', '1.5'])
    assert.equal(labels.length, 21)
    assert.equal(labels.includes('0.5'), false)

    // التاريخ والفاحص وحدهما لا يكفيان
    await form.getByRole('combobox', { name: 'الفاحص' }).selectOption('3')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByText('أدخل نتيجة واحدة على الأقل', { exact: false }).waitFor()
    assert.equal(calls.createAssessment, 0)

    await edss.getByRole('radio', { name: '2.5' }).check()
    await form.getByRole('combobox', { name: 'الهرمي (0–6)' }).selectOption('2')
    await form.getByRole('textbox', { name: 'عدد الخطوات' }).fill('12')
    await form.getByRole('checkbox', { name: 'غير قادر على إجراء T25FW' }).check()
    assert.equal(await form.getByRole('textbox', { name: 'عدد الخطوات' }).count(), 0)
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByRole('alert').filter({ hasText: 'تم تسجيل المريض، وتعذّر حفظ التقييم العصبي.' }).waitFor()
    await form.getByText('قيمة EDSS غير صحيحة', { exact: false }).waitFor()
    assert.equal(await edss.getByRole('radio', { name: '2.5' }).isChecked(), true)

    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    assert.equal(calls.createPatient, 1)
    assert.equal(calls.createAssessment, 2)
    const request = calls.requests.filter((r) => r.name === 'createAssessment').at(-1)
    assert.equal(request.url.pathname, '/api/patients/501/assessments')
    assert.deepEqual(request.json, {
      context: 'baseline',
      assessment_date: today,
      assessed_by: 3,
      fs_pyramidal: 2,
      edss: 2.5,
      t25fw_unable: true,
    })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('assessment with an ambiguous response is checked against recorded assessments before retrying', async () => {
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createAssessment: () => 'abort',
      assessments: () => ({ status: 200, json: { data: [{ id: 9, context: 'baseline', assessment_date: today }] } }),
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page)
    await saveButton(page).click()
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    await form.getByRole('textbox', { name: 'SDMT (إجابات صحيحة)' }).fill('٤٥')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByText('تم تسجيل المريض، وحفظ التقييم العصبي غير مؤكد.').waitFor()
    assert.equal(await form.getByRole('button', { name: 'حفظ التقييم' }).isDisabled(), true)
    await form.getByRole('button', { name: 'التحقق من التقييمات المسجلة' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    assert.equal(calls.createAssessment, 1)
    assert.equal(calls.requests.find((r) => r.name === 'createAssessment').json.sdmt_correct, 45)
  } finally {
    await context.close()
  }
})

test('lookups: loading state, failure with retry, then the form', async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const { context, page, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      lookups: async (_route, count) => {
        if (count === 1) {
          await pending
          return { status: 403, json: { message: 'This action is unauthorized.' } }
        }
        return { status: 200, json: fixtures.lookups }
      },
    },
  })
  try {
    await page.goto(`${base}/patients/new`)
    await page.getByRole('status', { name: 'جارٍ تحميل القوائم' }).waitFor()
    release()
    await page.getByRole('alert').filter({ hasText: 'تعذّر تحميل القوائم اللازمة للنموذج.' }).waitFor()
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await textbox(page, 'الرقم الوطني').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('responsive: one column on phones, no horizontal overflow, save always reachable', async () => {
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [360, 800],
  ]) {
    const { context, page, errors } = await pageFor({ viewport: { width, height }, reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
    try {
      await openNew(page)
      for (const title of ['1.1 بيانات المريض', 'الأمراض المرافقة والحساسية', '1.2 تاريخ المرض', 'تفاصيل التشخيص وأساسه']) await expand(page, title)
      await page.getByRole('button', { name: 'إضافة حساسية' }).click()
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      assert.ok(scrollWidth <= width, `${width}: overflow ${scrollWidth}`)
      const save = await saveButton(page).boundingBox()
      assert.ok(save.y + save.height <= height, `${width}: save button visible without scrolling`)
      if (width < 640) {
        const [a, b] = await Promise.all([textbox(page, 'الرقم الوطني').boundingBox(), textbox(page, 'الاسم الكامل').boundingBox()])
        assert.ok(b.y > a.y + a.height - 1, 'single column on phones')
      }
      await page.screenshot({ path: `test-results/patient-new-${width}x${height}.png` })
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('registration date range follows the clinic day', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await page.getByLabel('تاريخ التسجيل').fill(`${thisYear + 1}-01-01`)
    await saveButton(page).click()
    await page.getByText('التاريخ لا يمكن أن يكون في المستقبل.').waitFor()
    await page.getByLabel('تاريخ التسجيل').fill('1950-01-01')
    await page.getByText('التاريخ قديم جداً.').waitFor()
    assert.equal(calls.createPatient, 0)
  } finally {
    await context.close()
  }
})

// اختبار حقيقي اختياري على Laravel محلي وقاعدة تطوير فارغة (لا بيانات مرضى ولا حسابات إنتاج):
// PATIENT_LIVE_TEST=1 مع TEST_EMAIL وTEST_PASSWORD لطبيب تطوير، والخادم خلف وكيل Vite (/api).
test('live local Laravel: registration, duplicate national ID, partial dates, baseline assessment', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development doctor')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const serial = String(Date.now()).slice(-8)
  // طلبات مباشرة للتحقق من سلوك الخادم نفسه (بنفس جلسة المتصفح)
  const direct = async (method, url, data) => {
    const xsrf = (await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? ''
    const response = await page.request.fetch(`${base}/api${url}`, {
      method,
      data,
      headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': decodeURIComponent(xsrf) },
    })
    return { status: response.status(), body: await response.json().catch(() => null) }
  }

  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    // 1) الحد الأدنى بأرقام عربية وأصفار في البداية
    await page.goto(`${base}/patients`)
    await page.getByRole('link', { name: 'إضافة مريض' }).click()
    await textbox(page, 'الرقم الوطني').waitFor()
    const minimumId = `00${serial}`
    await fillMinimum(page, { nationalId: minimumId.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]) })
    const created = page.waitForResponse((r) => r.url().endsWith('/api/patients') && r.request().method() === 'POST')
    await saveButton(page).click()
    const createdResponse = await created
    assert.equal(createdResponse.status(), 201)
    const patientId = (await createdResponse.json()).data.id
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const stored = await direct('GET', `/patients/${patientId}`)
    assert.equal(stored.body.data.national_id, minimumId)
    assert.equal(stored.body.data.diagnoses[0].diagnosis, 'ms')
    assert.equal(stored.body.data.history, null)

    // 2) التقييم الأساسي: EDSS و«غير قادر» على T25FW
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    await form.getByRole('radiogroup', { name: 'EDSS (درجة واحدة، يحددها الفاحص)' }).getByRole('radio', { name: '2.5' }).check()
    await form.getByRole('checkbox', { name: 'غير قادر على إجراء T25FW' }).check()
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    const assessments = await direct('GET', `/patients/${patientId}/assessments`)
    assert.equal(assessments.body.data[0].context, 'baseline')
    assert.equal(assessments.body.data[0].edss, 2.5)
    assert.equal(assessments.body.data[0].t25fw_unable, true)
    assert.equal(assessments.body.data[0].t25fw_steps, null)

    // 3) تكرار الرقم الوطني: يرفضه الخادم وتظهر الرسالة على الحقل
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await fillMinimum(page, { nationalId: minimumId })
    await saveButton(page).click()
    await page.getByText('الرقم الوطني مستخدم من قبل.').waitFor()

    // 4) نموذج موسّع: تاريخ بالشهر، أصفار، قوائم، أسس التشخيص
    await textbox(page, 'الرقم الوطني').fill(`01${serial}`)
    await expand(page, '1.2 تاريخ المرض')
    await textbox(page, 'سنة أول عرض').fill('2018')
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('2')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('0')
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'بصري' }).check()
    await expand(page, 'الأمراض المرافقة والحساسية')
    await page.getByRole('checkbox', { name: 'لا توجد أمراض مرافقة (سُئل المريض)' }).check()
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await textbox(page, 'اسم الدواء').fill('Vitamin D')
    await expand(page, 'تفاصيل التشخيص وأساسه')
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).check()
    await textbox(page, 'سنة التشخيص').fill('2021')
    await combo(page, 'شهر التشخيص').selectOption('5')
    await checks(page, 'المناطق النموذجية المصابة').getByRole('checkbox', { name: 'حول البطينات' }).check()
    await checks(page, 'فحوص الاستبعاد المُجراة').getByRole('checkbox', { name: 'أخرى' }).check()
    await page.getByRole('group', { name: 'فحوص الاستبعاد المُجراة' }).getByRole('textbox', { name: 'حدّد «أخرى»' }).fill('NMO panel')
    const extended = page.waitForResponse((r) => r.url().endsWith('/api/patients') && r.request().method() === 'POST')
    await saveButton(page).click()
    const extendedResponse = await extended
    assert.equal(extendedResponse.status(), 201)
    const extendedId = (await extendedResponse.json()).data.id
    const full = (await direct('GET', `/patients/${extendedId}`)).body.data
    assert.equal(full.no_comorbidities, true)
    assert.equal(full.follow_up_status, 'active', 'omitted follow_up_status takes the server default')
    assert.equal(full.history.relapses_12m_before_registration, 0)
    assert.equal(full.history.symptoms[0].neuro_system, 'visual')
    assert.equal(full.diagnoses[0].diagnosis_date.slice(0, 10), '2021-05-01')
    assert.equal(full.diagnoses[0].diagnosis_date_precision, 'month')
    assert.deepEqual(
      full.diagnoses[0].findings.map((f) => [f.category, f.code, f.details ?? null]),
      [
        ['dis_region', 'periventricular', null],
        ['exclusion_test', 'other', 'NMO panel'],
      ],
    )
    assert.equal(full.medications[0].is_current, true)

    // 5) سلوك الخادم الذي بُني عليه النموذج
    const base422 = { national_id: `02${serial}`, full_name: 'اختبار', sex: 'male', hospital_id: 1, registration_date: today }
    const followNull = await direct('POST', '/patients', { ...base422, diagnosis: { diagnosis: 'ms' }, follow_up_status: null })
    assert.equal(followNull.status, 422, 'follow_up_status: null is rejected, so the form omits the key')
    const nested = await direct('POST', '/patients', { ...base422, diagnosis: { diagnosis: 'ms' }, history: { first_symptom_year: 2018, symptoms: [{ details: 'x' }] } })
    assert.equal(nested.status, 422)
    assert.equal(nested.body.errors['history.symptoms.0.neuro_system'][0], 'حقل history.symptoms.0.neuro_system مطلوب.')
    const emptyAssessment = await direct('POST', `/patients/${patientId}/assessments`, { context: 'baseline', assessment_date: today, assessed_by: null })
    assert.equal(emptyAssessment.status, 422)
    assert.ok(emptyAssessment.body.errors.edss)
    // فجوة في الخادم: تاريخ مرض بلا سنة أول عرض ينتهك ck_history_symptom_month (500 بدل 422)
    const noYear = await direct('POST', '/patients', { ...base422, national_id: `03${serial}`, diagnosis: { diagnosis: 'ms' }, history: { relapses_before_registration: 1 } })
    assert.equal(noYear.status, 500, 'known backend gap: history without first_symptom_year')
    const regDay = await direct('POST', '/patients', { ...base422, registration_date: '2020-05', diagnosis: { diagnosis: 'ms' } })
    assert.equal(regDay.status, 422, 'registration_date needs a full day')
    await page.screenshot({ path: 'test-results/patient-new-live.png', fullPage: true })
  } finally {
    await context.close()
  }
})
