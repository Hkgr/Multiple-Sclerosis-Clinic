// اختبارات تسجيل مريض جديد (3B): النموذج بأقسامه الثمانية، والحفظ بمفتاح المحاولة، والموافقة والمرفقات، والتقييم الأساسي.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attachment, base, fixtures, getBrowser, pageFor, signedIn } from './helpers.mjs'

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const thisYear = Number(today.slice(0, 4))

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,100}$/

const textbox = (page, name) => page.getByRole('textbox', { name, exact: true })
const combo = (page, name) => page.getByRole('combobox', { name, exact: true })
const group = (page, name) => page.getByRole('radiogroup', { name, exact: true })
const checks = (page, name) => page.getByRole('group', { name, exact: true })
const registration = (page) => page.getByRole('form', { name: 'تسجيل مريض جديد' })
const section = (page, title) => registration(page).getByRole('button', { name: new RegExp(title) })
const registrationDay = (page) => page.getByLabel(/^تاريخ التسجيل/).and(page.locator('input[type="date"]'))
const saveButton = (page) => page.getByRole('button', { name: 'حفظ المريض', exact: true })
const requestsOf = (calls, name) => calls.requests.filter((r) => r.name === name)
const createBody = (calls) => requestsOf(calls, 'createPatient').map((r) => r.json)
const focused = (locator) => locator.evaluate((el) => document.activeElement === el)
const pdf = (name = 'consent.pdf') => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% synthetic consent\n') })

const SECTION_TITLES = [
  'المعلومات الشخصية والاجتماعية',
  'السوابق المرضية والحساسية والأدوية',
  'تاريخ المرض',
  'التشخيص ونمط المرض',
  'أساس التشخيص والفحوص التشخيصية',
  'الموافقة البحثية والمرفقات',
]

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
    // سجل فارغ: الزر في رأس الصفحة وفي حالة «لا مرضى» معاً
    await doctor.page.getByRole('link', { name: 'إضافة مريض' }).first().click()
    await doctor.page.waitForURL(`${base}/patients/new`)
    await doctor.page.getByRole('heading', { name: 'تسجيل مريض جديد' }).waitFor()
    assert.equal(await doctor.page.title(), 'تسجيل مريض جديد | عيادة التصلب المتعدد')
    assert.equal(await doctor.page.getByRole('link', { name: 'العودة إلى المرضى' }).getAttribute('href'), '/patients')
    // /patients/142 ملف المريض، و/patients/new لا يُفسَّر كمعرّف
    await doctor.page.goto(`${base}/patients/142`)
    await doctor.page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
    assert.equal(requestsOf(doctor.calls, 'patient')[0].url.pathname, '/api/patients/142')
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
    // القائمة تطلب القوائم لفلاترها؛ المسار المحجوب لا يطلب شيئاً
    const lookupsBefore = nurse.calls.lookups
    await nurse.page.goto(`${base}/patients/new`)
    await nurse.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(nurse.calls.createPatient, 0)
    assert.equal(nurse.calls.lookups - lookupsBefore, 0)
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

test('layout: eight numbered sections, all open, required vs optional marked, navigation moves focus', async () => {
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    const nav = page.getByRole('navigation', { name: 'أقسام النموذج' })
    const items = await nav.getByRole('link').allInnerTexts()
    assert.equal(items.length, 8)
    assert.match(items[0], /01\s*البيانات الأساسية/)
    assert.match(items[7], /08\s*التقييم العصبي الأساسي/)

    // 01 مفتوح دائماً ومعلّم إلزامياً، والبقية مفتوحة من البداية وقابلة للطي
    const core = page.locator('#section-core')
    await core.getByText('إلزامي', { exact: true }).waitFor()
    assert.equal(await core.getByRole('button', { name: /البيانات الأساسية/ }).count(), 0)
    for (const title of SECTION_TITLES) {
      assert.equal(await section(page, title).getAttribute('aria-expanded'), 'true', title)
      await section(page, title).getByText('اختياري', { exact: true }).waitFor()
    }

    // الانتقال من القائمة يفتح القسم المطوي وينقل التركيز إلى عنوانه
    await section(page, 'تاريخ المرض').click()
    assert.equal(await section(page, 'تاريخ المرض').getAttribute('aria-expanded'), 'false')
    await nav.getByRole('link', { name: /تاريخ المرض/ }).click()
    assert.equal(await section(page, 'تاريخ المرض').getAttribute('aria-expanded'), 'true')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'section-history-heading')
    await page.locator('#section-assessment').getByText('يُضاف بعد حفظ المريض، وهو اختياري.').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('minimum registration: one POST with an attempt key, exact payload, Arabic digits, no national ID on success', async () => {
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
        return { status: 201, json: { data: { id: 501, code: 'MS-0501', full_name: route.request().postDataJSON().full_name, research_consent: null, diagnoses: [] } } }
      },
    },
  })
  try {
    await openNew(page)
    assert.equal(await registrationDay(page).inputValue(), today)
    assert.equal(await group(page, 'تاريخ التسجيل: ما المعروف منه؟').getByRole('radio', { name: 'اليوم معروف' }).isChecked(), true)
    assert.equal(await textbox(page, 'الرقم الوطني').evaluate((el) => getComputedStyle(el).direction), 'ltr')
    await fillMinimum(page)
    await saveButton(page).click()
    const saving = page.getByRole('button', { name: 'جارٍ الحفظ…' })
    await saving.waitFor()
    assert.equal(await saving.isDisabled(), true)
    // القيم مقفلة أثناء الحفظ، والنقر المتكرر لا يرسل طلباً ثانياً
    assert.equal(await textbox(page, 'الاسم الكامل').isDisabled(), true)
    await saving.click({ force: true })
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
      registration_date_precision: 'day',
      diagnosis: { diagnosis: 'ms' },
    })
    const request = requestsOf(calls, 'createPatient')[0]
    assert.equal(request.url.pathname, '/api/patients')
    assert.equal(request.url.search, '')
    assert.equal(request.headers['x-xsrf-token'], 'test-xsrf')
    assert.match(request.headers['idempotency-key'], KEY_PATTERN)

    const panel = page.locator('main')
    await panel.getByText('MS-0501').waitFor()
    assert.doesNotMatch(await panel.innerText(), /0000123456|٠٠٠٠١٢٣٤٥٦/)
    assert.equal(page.url(), `${base}/patients/new`)
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).waitFor()
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).waitFor()
    await page.getByRole('link', { name: 'العودة إلى المرضى' }).waitFor()
    // الموافقة لم تُسجّل: لا زر إرفاق. ملف المريض بالمعرّف الداخلي، لا بالرقم الوطني
    assert.equal(await page.getByRole('button', { name: 'إرفاق الموافقة البحثية' }).count(), 0)
    assert.equal(await page.getByRole('link', { name: 'فتح ملف المريض' }).getAttribute('href'), '/patients/501')
    assert.equal(calls.uploadAttachment + calls.attachments, 0)

    const stored = await page.evaluate(() =>
      [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))),
    )
    assert.deepEqual(stored, [])
    assert.deepEqual(errors, [])

    // «تسجيل مريض آخر» يفتح نموذجاً فارغاً بمحاولة جديدة
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    assert.equal(await textbox(page, 'الرقم الوطني').inputValue(), '')
  } finally {
    await context.close()
  }
})

test('extended registration: sections 02–06, collapsed values kept, partial dates, zeros, lists and findings', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page, { nationalId: '0001234' })
    // تاريخ التسجيل بالشهر فقط (جواب المشفى)
    await group(page, 'تاريخ التسجيل: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).check()
    await textbox(page, 'سنة التسجيل').fill('٢٠٢٤')
    await combo(page, 'شهر التسجيل').selectOption('3')

    await textbox(page, 'رقم الهاتف').fill('٠٩٣٣١٢٣٤٥٦')
    await textbox(page, 'هاتف قريب للتواصل').fill('۰۹۴۴۱۱۱۲۲۲')
    await combo(page, 'المحافظة').selectOption({ index: 1 })
    await group(page, 'مدينة أو ريف').getByRole('radio', { name: 'ريف' }).check()
    await textbox(page, 'سنة الميلاد').fill('1990')
    await combo(page, 'شهر الميلاد (اختياري مع السنة)').selectOption('4')
    await group(page, 'التدخين').getByRole('radio', { name: 'سابق' }).check()
    await textbox(page, 'علب-سنة (Pack-years)').fill('0')
    await textbox(page, 'الطول').fill('165.5')
    await group(page, 'قصة عائلية للتصلب المتعدد').getByRole('radio', { name: 'غير معروف' }).check()
    await group(page, 'الحالة الإنجابية الحالية').getByRole('radio', { name: 'تخطيط للحمل' }).check()
    await combo(page, 'حالة المتابعة').selectOption('active')
    // طي القسم لا يمسح القيم
    await section(page, 'المعلومات الشخصية والاجتماعية').click()
    await expand(page, 'المعلومات الشخصية والاجتماعية')
    assert.equal(await textbox(page, 'رقم الهاتف').inputValue(), '٠٩٣٣١٢٣٤٥٦')

    await checks(page, 'الأمراض المرافقة الموجودة').getByRole('checkbox', { name: 'سكري' }).check()
    await textbox(page, 'تفاصيل: سكري').fill('نوع 2')
    await page.getByRole('button', { name: 'إضافة حساسية' }).click()
    await textbox(page, 'مادة الحساسية').fill('Penicillin')
    await textbox(page, 'رد الفعل').fill('طفح جلدي')
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await textbox(page, 'اسم الدواء').fill('Metformin')
    await textbox(page, 'الجرعة').fill('500 mg')
    await page.getByRole('checkbox', { name: 'يتناوله حالياً' }).uncheck()

    // 04: الصفر قيمة، وأكثر من عرض أول، ودون اشتراط السنة
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('3')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('0')
    await group(page, 'علاج DMT قبل التسجيل').getByRole('radio', { name: 'لا' }).check()
    const symptoms = checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)')
    await symptoms.getByRole('checkbox', { name: 'بصري' }).check()
    await symptoms.getByRole('checkbox', { name: 'حسي' }).check()
    await textbox(page, 'تفاصيل: بصري').fill('التهاب عصب بصري')

    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /RRMS/ }).check()
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'السنة فقط' }).check()
    await textbox(page, 'سنة التشخيص').fill('2021')

    await group(page, 'الانتشار في المكان (DIS)').getByRole('radio', { name: 'نعم' }).check()
    const regions = checks(page, 'المناطق النموذجية المصابة')
    await regions.getByRole('checkbox', { name: 'العصب البصري' }).check()
    await regions.getByRole('checkbox', { name: 'النخاع الشوكي' }).check()
    await regions.getByText('2 / 5').waitFor()
    await checks(page, 'الأدلة المتوفرة').getByRole('checkbox', { name: 'MRI', exact: true }).check()
    await checks(page, 'الأدلة المتوفرة').getByRole('checkbox', { name: 'أخرى' }).check()
    await page.getByRole('group', { name: 'الأدلة المتوفرة' }).getByRole('textbox', { name: 'حدّد «أخرى»' }).fill('فحص سريري إضافي')
    await checks(page, 'فحوص الاستبعاد المُجراة').getByRole('checkbox', { name: 'B12' }).check()
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'لا' }).check()
    await page.screenshot({ path: 'test-results/patient-new-extended-1440.png', fullPage: true })

    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(calls.createPatient, 1)
    const body = createBody(calls)[0]
    assert.equal(body.national_id, '0001234')
    assert.equal(body.registration_date, '2024-03-01')
    assert.equal(body.registration_date_precision, 'month')
    assert.equal(body.phone, '0933123456')
    assert.equal(body.relative_phone, '0944111222')
    assert.equal(body.area_type, 'countryside')
    assert.equal(body.birth_year, 1990)
    assert.equal(body.birth_month, 4)
    assert.equal(body.pack_years, 0)
    assert.equal(body.height_cm, 165.5)
    assert.equal(body.family_history_ms, 'unknown')
    assert.equal(body.reproductive_status, 'planning')
    assert.equal(body.follow_up_status, 'active')
    assert.equal(body.research_consent, false)
    assert.equal('consent_date' in body, false)
    assert.equal('no_comorbidities' in body, false)
    assert.equal('no_known_allergies' in body, false)
    assert.deepEqual(body.comorbidities, [{ comorbidity: 'diabetes', details: 'نوع 2' }])
    assert.deepEqual(body.allergies, [{ allergen: 'Penicillin', reaction: 'طفح جلدي' }])
    assert.deepEqual(body.medications, [{ drug_name: 'Metformin', dose: '500 mg', is_current: false }])
    assert.deepEqual(body.history, {
      prior_dmt: 'no',
      relapses_before_registration: 3,
      relapses_12m_before_registration: 0,
      symptoms: [{ neuro_system: 'visual', details: 'التهاب عصب بصري' }, { neuro_system: 'sensory' }],
    })
    assert.deepEqual(body.diagnosis, {
      diagnosis: 'ms',
      phenotype: 'rrms',
      diagnosis_date: '2021-01-01',
      diagnosis_date_precision: 'year',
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

test('06 diagnostic tests: all six, «not done» hides values, no-repeat rule shown, incomplete rows refused, server errors mapped', async () => {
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
  const card = (name) => page.getByRole('group', { name, exact: true })
  try {
    await openNew(page)
    await fillMinimum(page)
    // تاريخ المرض يُحفظ دون سنة أول عرض
    await group(page, 'شدة النوبة الأولى').getByRole('radio', { name: 'خفيف' }).check()

    // القاعدة من الخادم: لا يُعاد الفحص الإيجابي
    await card('OCB في CSF').getByText('لا يُعاد إذا كانت النتيجة: موجودة.').waitFor()
    await card('AQP4-IgG').getByText('لا يُعاد إذا كانت النتيجة: إيجابي.').waitFor()
    assert.equal(await card('مشعر KFLC').getByText(/لا يُعاد/).count(), 0)

    // الطريقة والتاريخ وحدهما لا يكفيان
    await card('AQP4-IgG').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'سلبي' }).check()
    await card('AQP4-IgG').getByRole('radiogroup', { name: 'الطريقة' }).getByRole('radio', { name: 'CBA' }).check()
    await card('MOG-IgG').getByRole('radiogroup', { name: 'الطريقة' }).getByRole('radio', { name: 'ELISA' }).check()
    await saveButton(page).click()
    await page.getByText('أدخل نتيجة الفحص، أو امسح التاريخ والملاحظات.').waitFor()
    assert.equal(calls.createPatient, 0)

    await card('MOG-IgG').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'إيجابي' }).check()
    await card('OCB في CSF').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'موجودة' }).check()
    await card('OCB في CSF').getByLabel('تاريخ الفحص').fill('2025-05-01')
    await textbox(page, 'قيمة مشعر KFLC').fill('٨.٢')
    // VEP لم يُجرَ: يختفي التاريخ، وتبقى الملاحظات
    await card('VEP').getByLabel('تاريخ الفحص').fill('2025-06-01')
    await card('VEP').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'لم يُجرَ / غير متوفر' }).check()
    assert.equal(await card('VEP').getByLabel('تاريخ الفحص').count(), 0)
    await card('VEP').getByRole('textbox', { name: 'ملاحظات الفحص' }).fill('الجهاز معطل')
    await textbox(page, 'RNFL يمين').fill('92')
    await textbox(page, 'RNFL يسار').fill('88.5')
    await page.screenshot({ path: 'test-results/patient-new-tests-1440.png', fullPage: true })
    await saveButton(page).click()
    await page.getByText('رسالة تجريبية من الخادم.').waitFor()
    assert.equal(await focused(textbox(page, 'قيمة مشعر KFLC')), true)

    await textbox(page, 'قيمة مشعر KFLC').fill('8.3')
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const [first, second] = requestsOf(calls, 'createPatient')
    // الجواب 422 نهائي: الحفظ التالي محاولة جديدة بمفتاح جديد
    assert.notEqual(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.deepEqual(second.json.history, { first_attack_severity: 'mild' })
    assert.deepEqual(second.json.diagnostic_tests, [
      { test_type: 'csf_ocb', result: 'present', test_date: '2025-05-01' },
      { test_type: 'kflc', kflc_index: 8.3 },
      { test_type: 'aqp4_igg', result: 'negative', method: 'cba' },
      { test_type: 'mog_igg', result: 'positive', method: 'elisa' },
      { test_type: 'vep', result: 'not_done', notes: 'الجهاز معطل' },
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
    await group(page, 'الحالة الإنجابية الحالية').getByRole('radio', { name: 'حمل حالي' }).check()
    await group(page, 'نمط التصلب المتعدد (Lublin)').getByRole('radio', { name: /SPMS/ }).check()

    await combo(page, 'التشخيص').selectOption('other')
    assert.equal(await group(page, 'نمط التصلب المتعدد (Lublin)').count(), 0)
    await page.getByText('يظهر عند اختيار التشخيص', { exact: false }).waitFor()
    await saveButton(page).click()
    await page.getByText('أدخل التشخيص الآخر.').waitFor()
    assert.equal(await focused(textbox(page, 'التشخيص الآخر')), true)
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

test('client validation: collapsed sections open, error summary lists and focuses fields, nothing is sent', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await page.getByRole('button', { name: 'إضافة حساسية' }).click()
    await textbox(page, 'مادة الحساسية').fill('Sulfa')
    await page.getByRole('checkbox', { name: 'لا توجد حساسية دوائية معروفة (سُئل المريض)' }).check()
    assert.equal(await page.getByRole('button', { name: 'إضافة حساسية' }).isDisabled(), true)
    await section(page, 'السوابق المرضية والحساسية والأدوية').click() // طي القسم قبل الحفظ

    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('1')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('2')
    await section(page, 'تاريخ المرض').click()

    // الموافقة: التاريخ لا يسبق القيم المسموحة
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('تاريخ الموافقة').fill(`${thisYear + 1}-01-01`)

    await saveButton(page).click()
    await page.getByText('اخترت «لا توجد حساسية دوائية معروفة» مع حساسية مسجّلة.', { exact: false }).waitFor()
    await page.getByText('انتكاسات آخر 12 شهراً لا يمكن أن تتجاوز العدد الكلي.').waitFor()
    await page.locator('#section-consent').getByText('التاريخ لا يمكن أن يكون في المستقبل.').waitFor()
    assert.equal(await section(page, 'السوابق المرضية والحساسية والأدوية').getAttribute('aria-expanded'), 'true')
    assert.equal(await section(page, 'تاريخ المرض').getAttribute('aria-expanded'), 'true')
    await section(page, 'السوابق المرضية والحساسية والأدوية').getByText('خطأ واحد').waitFor()
    // لا شيء يُمسح تلقائياً، والتركيز على أول خطأ
    assert.equal(await textbox(page, 'مادة الحساسية').inputValue(), 'Sulfa')
    assert.equal(await focused(page.getByRole('checkbox', { name: 'لا توجد حساسية دوائية معروفة (سُئل المريض)' })), true)
    await page.getByText('3 حقول تحتاج مراجعة', { exact: true }).waitFor()
    await page.getByRole('navigation', { name: 'أقسام النموذج' }).getByRole('link', { name: /تاريخ المرض.*1 خطأ/ }).waitFor()

    // ملخص الأخطاء: الزر يفتح القسم وينقل التركيز إلى الحقل
    const summary = page.getByRole('navigation', { name: 'ملخص الأخطاء' })
    await section(page, 'تاريخ المرض').click()
    await summary.getByRole('button', { name: /انتكاسات/ }).click()
    assert.equal(await section(page, 'تاريخ المرض').getAttribute('aria-expanded'), 'true')
    assert.equal(await focused(textbox(page, 'الانتكاسات في آخر 12 شهراً')), true)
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
            national_id: ['الرقم الوطني مسجّل لمريض آخر (MS-0042). افتح ملفه بدل تسجيله مرة ثانية.'],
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
    await textbox(page, 'سنة أول عرض').fill('2020')
    await checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)').getByRole('checkbox', { name: 'بصري' }).check()
    await section(page, 'تاريخ المرض').click()
    await section(page, 'أساس التشخيص والفحوص التشخيصية').click()
    await saveButton(page).click()

    await page.getByRole('alert').filter({ hasText: 'لم يُحفظ المريض. راجع الحقول المعلّمة' }).waitFor()
    await page.getByText('الرقم الوطني مسجّل لمريض آخر (MS-0042).', { exact: false }).waitFor()
    await page.getByText('حقل نوع العرض الأول مطلوب.').waitFor()
    await page.getByText('أسس التشخيص فيها خيار غير صحيح أو مكرر.').waitFor()
    await page.getByText('رفض الخادم قيمة لا تظهر في هذا النموذج. راجع البيانات أو أبلغ مسؤول النظام.').waitFor()
    assert.equal(await section(page, 'تاريخ المرض').getAttribute('aria-expanded'), 'true')
    assert.equal(await section(page, 'أساس التشخيص والفحوص التشخيصية').getAttribute('aria-expanded'), 'true')
    await page.getByRole('navigation', { name: 'ملخص الأخطاء' }).waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /history\.symptoms|neuro_system|something new/)
    assert.equal(await focused(textbox(page, 'الرقم الوطني')), true)
    assert.equal(await textbox(page, 'الاسم الكامل').inputValue(), 'مريضة اختبار اصطناعية')
    assert.equal(calls.createPatient, 1)
    await page.screenshot({ path: 'test-results/patient-new-422.png', fullPage: true })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('uncertain save: the form locks and «verify» resends the same attempt; the server replays instead of duplicating', async () => {
  // 1) انقطاع بعد الإرسال، ثم الخادم يعيد المريض المحفوظ في المحاولة الأولى
  const cut = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: (route, count) =>
        count === 1
          ? 'abort'
          : { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: { id: 78, code: 'MS-0078', full_name: 'مريضة اختبار اصطناعية', research_consent: null } } },
    },
  })
  try {
    await openNew(cut.page)
    await fillMinimum(cut.page, { nationalId: '٠٠٠٤٤٤' })
    await saveButton(cut.page).click()
    await cut.page.getByText('الحفظ غير مؤكد.').waitFor()
    assert.equal(await saveButton(cut.page).isDisabled(), true)
    assert.equal(await textbox(cut.page, 'الاسم الكامل').isDisabled(), true)
    // لا بحث بالرقم الوطني: التحقق يكون بإعادة المحاولة نفسها
    await cut.page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await cut.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    await cut.page.locator('main').getByText('MS-0078').waitFor()
    await cut.page.getByText('تبيّن أن الحفظ نجح في المحاولة الأولى، ولم يُسجَّل المريض مرة ثانية.').waitFor()
    const [first, second] = requestsOf(cut.calls, 'createPatient')
    assert.equal(cut.calls.createPatient, 2)
    assert.equal(cut.calls.patients, 0)
    assert.equal(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.equal(first.body, second.body)
  } finally {
    await cut.context.close()
  }

  // 2) الاتصال ما زال مقطوعاً: يبقى القفل والرسالة، ثم ينجح
  const down = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: (route, count) => (count < 3 ? 'abort' : { status: 201, json: { data: { id: 502, code: 'MS-0502', full_name: 'x' } } }),
    },
  })
  try {
    await openNew(down.page)
    await fillMinimum(down.page)
    await saveButton(down.page).click()
    await down.page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await down.page.getByText('ما زال الاتصال متعذراً. أعد المحاولة بعد قليل.').waitFor()
    assert.equal(await saveButton(down.page).isDisabled(), true)
    await down.page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await down.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(new Set(requestsOf(down.calls, 'createPatient').map((r) => r.headers['idempotency-key'])).size, 1)
    assert.equal(await down.page.getByText('تبيّن أن الحفظ نجح في المحاولة الأولى', { exact: false }).count(), 0)
  } finally {
    await down.context.close()
  }

  // 3) 500 قد يحدث بعد الحفظ: غير مؤكد أيضاً، ولا تظهر تفاصيل تقنية
  const server = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: (route, count) =>
        count === 1
          ? { status: 500, json: { message: 'Server Error', exception: 'QueryException', trace: ['secret-frame'] } }
          : { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: { id: 504, code: 'MS-0504', full_name: 'x' } } },
    },
  })
  try {
    await openNew(server.page)
    await fillMinimum(server.page)
    await saveButton(server.page).click()
    await server.page.getByText('الحفظ غير مؤكد.').waitFor()
    assert.doesNotMatch(await server.page.locator('body').innerText(), /secret-frame|QueryException|SQLSTATE/)
    await server.page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await server.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(server.calls.createPatient, 2)
  } finally {
    await server.context.close()
  }
})

test('final refusals: no permission and expired session are explained and nothing is retried', async () => {
  const forbidden = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), createPatient: () => ({ status: 403, json: { message: 'This action is unauthorized.' } }) },
  })
  try {
    await openNew(forbidden.page)
    await fillMinimum(forbidden.page)
    await saveButton(forbidden.page).click()
    await forbidden.page.getByText('لم يُحفظ المريض: حسابك لا يملك صلاحية تسجيل المرضى والتشخيص.').waitFor()
    assert.equal(await saveButton(forbidden.page).isDisabled(), false)
    assert.equal(await textbox(forbidden.page, 'الاسم الكامل').inputValue(), 'مريضة اختبار اصطناعية')
    assert.equal(forbidden.calls.createPatient, 1)
  } finally {
    await forbidden.context.close()
  }

  const expired = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), createPatient: () => ({ status: 401, json: { message: 'Unauthenticated.' } }) },
  })
  try {
    await openNew(expired.page)
    await fillMinimum(expired.page)
    await saveButton(expired.page).click()
    await expired.page.getByText('انتهت الجلسة ولم يُحفظ المريض. سجّل الدخول ثم أعد التسجيل.').waitFor()
    assert.equal(expired.calls.createPatient, 1)
  } finally {
    await expired.context.close()
  }
})

test('07 research consent: explicit only, date and signed copy with «yes», upload after the patient is saved', async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      uploadAttachment: async (route, count) => {
        if (count === 1) return 'abort'
        await pending
        return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: attachment(31, route.request().postDataBuffer()) } }
      },
      attachments: (route, count) => ({ status: 200, json: { data: count === 1 ? [] : [attachment(31, null, { original_name: 'موافقة موقعة.pdf' })] } }),
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page)
    const consent = group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي')
    assert.equal(await consent.getByRole('radio', { name: 'غير محدد' }).isChecked(), true)
    assert.equal(await page.getByLabel('تاريخ الموافقة').count(), 0)
    await consent.getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('تاريخ الموافقة').fill('2026-12-01')

    // نوع غير مقبول يُرفض قبل الرفع
    const picker = page.getByLabel('نسخة الموافقة الموقّعة (اختياري)')
    await picker.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
    await page.getByText('نوع الملف غير مقبول.', { exact: false }).waitFor()
    await picker.setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) })
    await page.getByText('الملف فارغ.').waitFor()
    await picker.setInputFiles(pdf('موافقة موقعة.pdf'))
    await page.locator('#section-consent').getByText('موافقة موقعة.pdf').waitFor()
    await page.screenshot({ path: 'test-results/patient-new-consent-1440.png', fullPage: false })

    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const body = createBody(calls)[0]
    assert.equal(body.research_consent, true)
    assert.equal(body.consent_date, '2026-12-01')
    // الملف لا يُرسل مع المريض: طلب مستقل بعد الإنشاء
    assert.equal(JSON.stringify(body).includes('consent_file'), false)

    // الرفع الأول ينقطع: إعادة المحاولة بالمفتاح نفسه
    const panel = page.getByRole('region', { name: 'الموافقة البحثية الموقّعة' })
    await panel.getByText('انقطع الاتصال قبل تأكيد الرفع.', { exact: false }).waitFor()
    await panel.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await panel.getByText('جارٍ الرفع…', { exact: false }).waitFor()
    release()
    await panel.getByText('تبيّن أن الملف رُفع في المحاولة السابقة، ولم يُكرَّر.').waitFor()
    const uploads = requestsOf(calls, 'uploadAttachment')
    assert.equal(uploads.length, 2)
    assert.equal(uploads[0].url.pathname, '/api/patients/501/attachments')
    assert.equal(uploads[0].headers['idempotency-key'], uploads[1].headers['idempotency-key'])
    assert.match(uploads[0].headers['content-type'], /^multipart\/form-data/)
    assert.match(uploads[0].body, /name="category"\r\n\r\nresearch_consent/)
    // الملف في القائمة، والتنزيل عبر طلب موثّق لا رابط عام
    await panel.getByText('موافقة موقعة.pdf').waitFor()
    const download = page.waitForEvent('download')
    await panel.getByRole('button', { name: 'تنزيل' }).click()
    assert.equal((await download).suggestedFilename(), 'موافقة موقعة.pdf')
    assert.equal(requestsOf(calls, 'downloadAttachment')[0].url.pathname, '/api/patients/501/attachments/31/file')
    assert.equal(await page.locator('a[href*="/attachments/"]').count(), 0)

    // الحذف بعد تأكيد صريح
    await panel.getByRole('button', { name: 'حذف المرفق موافقة موقعة.pdf' }).click()
    await page.getByRole('dialog', { name: 'حذف المرفق' }).getByRole('button', { name: 'حذف المرفق' }).click()
    await page.getByText('حُذف المرفق.').waitFor()
    assert.equal(requestsOf(calls, 'deleteAttachment')[0].url.pathname, '/api/patients/501/attachments/31')
    assert.equal(calls.createPatient, 1)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('consent: switching back from «yes» drops the date and the file; «yes» without a file offers the attachment later', async () => {
  const no = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(no.page)
    await fillMinimum(no.page)
    const consent = group(no.page, 'موافقة المريض على استخدام بياناته في البحث العلمي')
    await consent.getByRole('radio', { name: 'نعم' }).check()
    await no.page.getByLabel('تاريخ الموافقة').fill('2026-12-01')
    await no.page.getByLabel('نسخة الموافقة الموقّعة (اختياري)').setInputFiles(pdf())
    await consent.getByRole('radio', { name: 'لا' }).check()
    await saveButton(no.page).click()
    await no.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const body = createBody(no.calls)[0]
    assert.equal(body.research_consent, false)
    assert.equal('consent_date' in body, false)
    assert.equal(no.calls.uploadAttachment, 0)
    assert.equal(await no.page.getByRole('button', { name: 'إرفاق الموافقة البحثية' }).count(), 0)
  } finally {
    await no.context.close()
  }

  const later = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(later.page)
    await fillMinimum(later.page)
    await group(later.page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await saveButton(later.page).click()
    await later.page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(later.calls.uploadAttachment, 0)
    await later.page.getByRole('button', { name: 'إرفاق الموافقة البحثية' }).click()
    const panel = later.page.getByRole('region', { name: 'الموافقة البحثية الموقّعة' })
    await panel.getByLabel('الملف').setInputFiles(pdf())
    await panel.getByRole('button', { name: 'رفع الملف' }).click()
    await panel.getByText('رُفع الملف.').waitFor()
    assert.equal(later.calls.uploadAttachment, 1)
  } finally {
    await later.context.close()
  }
})

test('upload refused by the server: Arabic message, the patient stays saved, a new file can be chosen', async () => {
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      uploadAttachment: () => ({ status: 422, json: { message: 'x', errors: { file: ['تعذّرت قراءة الملف. تأكد أنه PDF أو صورة سليمة.'] } } }),
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page)
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('نسخة الموافقة الموقّعة (اختياري)').setInputFiles(pdf())
    await saveButton(page).click()
    const panel = page.getByRole('region', { name: 'الموافقة البحثية الموقّعة' })
    await panel.getByText('تعذّرت قراءة الملف. تأكد أنه PDF أو صورة سليمة.').waitFor()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(calls.createPatient, 1)
    assert.equal(calls.uploadAttachment, 1)
  } finally {
    await context.close()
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

    await page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link', { name: 'المرضى', exact: true }).click()
    await dialog.getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await page.waitForURL(`${base}/patients`)
  } finally {
    await context.close()
  }
})

test('08 baseline assessment: optional, needs a result, EDSS scale, T25FW «unable», PHQ-9 severity, failure keeps patient and values', async () => {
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
    const phq9 = await form.getByRole('combobox', { name: 'PHQ-9: شدة الأعراض (إن أُجري)' }).locator('option').allInnerTexts()
    assert.deepEqual(phq9.slice(1).map((text) => text.slice(0, 5)), ['0–4 ل', '5–9 ا', '10–14', '15–19', '20–27'])

    // التاريخ والفاحص والملاحظات وحدها لا تكفي
    await form.getByRole('combobox', { name: 'الفاحص' }).selectOption('3')
    await form.getByRole('textbox', { name: 'ملاحظات' }).fill('ملاحظة فقط')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByText('أدخل نتيجة واحدة على الأقل', { exact: false }).waitFor()
    assert.equal(calls.createAssessment, 0)

    await edss.getByRole('radio', { name: '2.5' }).check()
    await form.getByRole('combobox', { name: 'الهرمي (0–6)' }).selectOption('2')
    await form.getByRole('combobox', { name: 'PHQ-9: شدة الأعراض (إن أُجري)' }).selectOption('mild')
    await form.getByRole('textbox', { name: 'عدد الخطوات' }).fill('12')
    await form.getByRole('checkbox', { name: 'غير قادر على إجراء T25FW' }).check()
    assert.equal(await form.getByRole('textbox', { name: 'عدد الخطوات' }).count(), 0)
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByRole('alert').filter({ hasText: 'المريض مسجّل، وتعذّر حفظ التقييم العصبي.' }).waitFor()
    await form.getByText('قيمة EDSS غير صحيحة', { exact: false }).waitFor()
    assert.equal(await edss.getByRole('radio', { name: '2.5' }).isChecked(), true)

    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    assert.equal(calls.createPatient, 1, 'a failed assessment never re-registers the patient')
    assert.equal(calls.createAssessment, 2)
    const [first, second] = requestsOf(calls, 'createAssessment')
    assert.notEqual(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.equal(second.url.pathname, '/api/patients/501/assessments')
    assert.deepEqual(second.json, {
      context: 'baseline',
      assessment_date: today,
      assessed_by: 3,
      fs_pyramidal: 2,
      edss: 2.5,
      t25fw_unable: true,
      phq9_severity: 'mild',
      notes: 'ملاحظة فقط',
    })
    assert.equal(await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('assessment with an ambiguous response resends the same attempt and is not saved twice', async () => {
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createAssessment: (route, count) =>
        count === 1 ? 'abort' : { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: { id: 9, context: 'baseline', assessment_date: today } } },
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
    await form.getByText('المريض مسجّل، وحفظ التقييم العصبي غير مؤكد.').waitFor()
    assert.equal(await form.getByRole('button', { name: 'حفظ التقييم' }).isDisabled(), true)
    assert.equal(await form.getByRole('textbox', { name: 'SDMT (إجابات صحيحة)' }).isDisabled(), true)
    await form.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('وتبيّن أن التقييم العصبي الأساسي حُفظ في المحاولة السابقة.').waitFor()
    const [first, second] = requestsOf(calls, 'createAssessment')
    assert.equal(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.equal(first.json.sdmt_correct, 45)
    assert.equal(calls.createPatient, 1)
    assert.equal(calls.assessments, 0)
  } finally {
    await context.close()
  }
})

test('after saving: «register another» and «later» never discard a modified assessment without confirmation', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await saveButton(page).click()
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    const sdmt = form.getByRole('textbox', { name: 'SDMT (إجابات صحيحة)' })
    await sdmt.fill('٤٥')

    // تغيير داخلي في الصفحة: الحماية نفسها التي للتنقل
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    const dialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /في التقييم العصبي قيم لم تُحفظ/)
    assert.match(await dialog.innerText(), /المريض نفسه مسجّل/)
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    assert.equal(await sdmt.inputValue(), '٤٥')

    // Esc = البقاء
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await sdmt.inputValue(), '٤٥')

    // التنقل داخل النظام
    await page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link', { name: 'المرضى', exact: true }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(page.url(), `${base}/patients/new`)

    // «لاحقاً» يمر بالتأكيد نفسه
    await form.getByRole('button', { name: 'لاحقاً' }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(await sdmt.inputValue(), '٤٥')
    await form.getByRole('button', { name: 'لاحقاً' }).click()
    await dialog.getByRole('button', { name: 'مغادرة دون حفظ' }).click()
    await form.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).waitFor()

    // لا شيء معلّق بعد الإغلاق: «تسجيل مريض آخر» يفتح نموذجاً فارغاً مباشرة
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await saveButton(page).waitFor()
    assert.equal(await textbox(page, 'الرقم الوطني').inputValue(), '')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(calls.createAssessment, 0)
    assert.equal(calls.createPatient, 1)
  } finally {
    await context.close()
  }
})

test('after saving: an assessment being sent cannot be interrupted, and an uncertain one keeps its attempt key', async () => {
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createAssessment: async (route, count) => {
        if (count === 1) {
          await held
          return 'abort'
        }
        return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: { id: 9, context: 'baseline', assessment_date: today } } }
      },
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

    // أثناء الإرسال: لا خيار للمغادرة إطلاقاً
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    const sending = page.getByRole('dialog', { name: 'الحفظ جارٍ الآن' })
    await sending.waitFor()
    assert.match(await sending.innerText(), /التقييم العصبي يُحفظ الآن/)
    assert.deepEqual(await sending.getByRole('button').allInnerTexts(), ['البقاء حتى ينتهي'])
    await page.keyboard.press('Escape')
    await sending.waitFor({ state: 'hidden' })
    await page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link', { name: 'لوحة التحكم' }).click()
    await sending.waitFor()
    assert.deepEqual(await sending.getByRole('button').allInnerTexts(), ['البقاء حتى ينتهي'])

    // انتهى الإرسال دون تأكيد والنافذة مفتوحة: تتحول إلى تحذير «غير مؤكد» ولا تُنفَّذ المغادرة
    release()
    const unsure = page.getByRole('dialog', { name: 'الحفظ غير مؤكد' })
    await unsure.waitFor()
    assert.match(await unsure.innerText(), /حفظ التقييم العصبي لم يتأكد بعد/)
    await unsure.getByRole('button', { name: 'البقاء والتحقق' }).click()
    assert.equal(page.url(), `${base}/patients/new`)
    await form.getByText('المريض مسجّل، وحفظ التقييم العصبي غير مؤكد.').waitFor()

    // «لاحقاً» و«تسجيل مريض آخر» يحذّران صراحة قبل التخلي عن المحاولة
    await form.getByRole('button', { name: 'لاحقاً' }).click()
    await unsure.getByRole('button', { name: 'البقاء والتحقق' }).click()
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    assert.deepEqual(await unsure.getByRole('button').allInnerTexts(), ['البقاء والتحقق', 'المغادرة دون تحقق'])
    await unsure.getByRole('button', { name: 'البقاء والتحقق' }).click()

    await form.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('وتبيّن أن التقييم العصبي الأساسي حُفظ في المحاولة السابقة.').waitFor()
    const [first, second] = requestsOf(calls, 'createAssessment')
    assert.equal(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.equal(first.body, second.body)

    // بعد الحفظ لا تأكيد
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await saveButton(page).waitFor()
    assert.equal(calls.createAssessment, 2)
  } finally {
    await context.close()
  }
})

test('after saving: a consent upload in progress or unconfirmed is protected and keeps its attempt key', async () => {
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      uploadAttachment: async (route, count) => {
        if (count === 1) {
          await held
          return 'abort'
        }
        return { status: 201, headers: { 'idempotent-replayed': 'true' }, json: { data: attachment(31, route.request().postDataBuffer()) } }
      },
    },
  })
  try {
    await openNew(page)
    await fillMinimum(page)
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('نسخة الموافقة الموقّعة (اختياري)').setInputFiles(pdf())
    await saveButton(page).click()
    const panel = page.getByRole('region', { name: 'الموافقة البحثية الموقّعة' })
    await panel.getByText('جارٍ الرفع…', { exact: false }).waitFor()

    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    const sending = page.getByRole('dialog', { name: 'الحفظ جارٍ الآن' })
    await sending.waitFor()
    assert.match(await sending.innerText(), /ملف الموافقة البحثية يُرفع الآن/)
    assert.deepEqual(await sending.getByRole('button').allInnerTexts(), ['البقاء حتى ينتهي'])

    release()
    const unsure = page.getByRole('dialog', { name: 'الحفظ غير مؤكد' })
    await unsure.waitFor()
    assert.match(await unsure.innerText(), /رفع الموافقة البحثية لم يتأكد بعد/)
    await unsure.getByRole('button', { name: 'البقاء والتحقق' }).click()
    await panel.getByText('انقطع الاتصال قبل تأكيد الرفع.', { exact: false }).waitFor()
    // الملف مربوط بمفتاحه حتى يُحسم: لا يُستبدل
    assert.equal(await panel.getByRole('button', { name: 'إزالة الملف consent.pdf' }).isDisabled(), true)

    await panel.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await panel.getByText('تبيّن أن الملف رُفع في المحاولة السابقة، ولم يُكرَّر.').waitFor()
    const [first, second] = requestsOf(calls, 'uploadAttachment')
    assert.equal(first.headers['idempotency-key'], second.headers['idempotency-key'])
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await saveButton(page).waitFor()
  } finally {
    await context.close()
  }
})

test('a replayed attempt whose record was deleted since (409) is reported as such: no success, nothing recreated silently', async () => {
  const deleted = { status: 409, headers: { 'idempotent-replayed': 'true' }, json: { message: 'x', reason: 'deleted' } }

  // 1) المريض: لا نجاح، والنموذج يبقى بقيمه، ولا إعادة تلقائية
  const first = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createPatient: (route, count) => (count === 1 ? 'abort' : deleted),
    },
  })
  try {
    const { page, calls, errors } = first
    await openNew(page)
    await fillMinimum(page)
    await saveButton(page).click()
    await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await page.getByText('تبيّن أن هذه المحاولة سجّلت المريض، ثم حُذف سجله بعد ذلك، فلم يُسجَّل من جديد.', { exact: false }).waitFor()
    await page.getByText('يستطيع من يملك صلاحية الحذف استعادته', { exact: false }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'تم تسجيل المريض' }).count(), 0)
    assert.equal(await textbox(page, 'الاسم الكامل').inputValue(), 'مريضة اختبار اصطناعية')
    assert.equal(await page.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).count(), 0)
    const [sent, replay] = requestsOf(calls, 'createPatient')
    assert.equal(sent.headers['idempotency-key'], replay.headers['idempotency-key'])
    assert.equal(calls.createPatient, 2)
    // جواب نهائي: يمكن مغادرة النموذج المعدّل بالتأكيد المعتاد
    await page.getByRole('link', { name: 'إلغاء' }).click()
    await page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await first.context.close()
  }

  // 2) الموافقة الموقّعة والتقييم العصبي: رسالة الحذف، ثم الحفظ مجدداً قرار المستخدم بمفتاح جديد
  const second = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      createAssessment: (route, count) =>
        count === 1 ? 'abort' : count === 2 ? deleted : { status: 201, json: { data: { id: 9, context: 'baseline', assessment_date: today } } },
      uploadAttachment: (route, count) =>
        count === 1 ? 'abort' : count === 2 ? deleted : { status: 201, json: { data: attachment(32, route.request().postDataBuffer()) } },
    },
  })
  try {
    const { page, calls, errors } = second
    await openNew(page)
    await fillMinimum(page)
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('نسخة الموافقة الموقّعة (اختياري)').setInputFiles(pdf())
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()

    const panel = page.getByRole('region', { name: 'الموافقة البحثية الموقّعة' })
    await panel.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await panel.getByText('تبيّن أن هذا الملف رُفع في المحاولة السابقة ثم حُذف بعد ذلك، فلم يُرفع من جديد.', { exact: false }).waitFor()
    assert.equal(await panel.getByText('رُفع الملف.').count(), 0)
    await panel.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await panel.getByText('رُفع الملف.').waitFor()
    const uploads = requestsOf(calls, 'uploadAttachment')
    assert.equal(uploads[0].headers['idempotency-key'], uploads[1].headers['idempotency-key'])
    assert.notEqual(uploads[1].headers['idempotency-key'], uploads[2].headers['idempotency-key'])

    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    await form.getByRole('textbox', { name: 'SDMT (إجابات صحيحة)' }).fill('٤٥')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await form.getByRole('button', { name: 'التحقق وإكمال الحفظ' }).click()
    await form.getByText('تبيّن أن هذا التقييم حُفظ في المحاولة السابقة ثم حُذف بعد ذلك، فلم يُحفظ من جديد.', { exact: false }).waitFor()
    assert.equal(await page.getByText('وحُفظ التقييم العصبي الأساسي.').count(), 0)
    assert.equal(await form.getByRole('textbox', { name: 'SDMT (إجابات صحيحة)' }).inputValue(), '٤٥')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    const assessments = requestsOf(calls, 'createAssessment')
    assert.equal(assessments[0].headers['idempotency-key'], assessments[1].headers['idempotency-key'])
    assert.notEqual(assessments[1].headers['idempotency-key'], assessments[2].headers['idempotency-key'])
    assert.equal(calls.createPatient, 1)
    assert.deepEqual(errors, [])
  } finally {
    await second.context.close()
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

test('responsive: one column on phones, 2–3 on wider screens, no horizontal overflow, save always reachable', async () => {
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
      await page.getByRole('button', { name: 'إضافة حساسية' }).click()
      await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      assert.ok(scrollWidth <= width, `${width}: overflow ${scrollWidth}`)
      const save = await saveButton(page).boundingBox()
      assert.ok(save.y + save.height <= height, `${width}: save button visible without scrolling`)
      const [a, b] = await Promise.all([textbox(page, 'رقم الهاتف').boundingBox(), textbox(page, 'هاتف قريب للتواصل').boundingBox()])
      if (width < 640) assert.ok(b.y > a.y + a.height - 1, 'single column on phones')
      else assert.ok(Math.abs(a.y - b.y) < 2, `${width}: fields side by side`)
      await page.screenshot({ path: `test-results/patient-new-${width}x${height}.png` })
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('registration date: range follows the clinic day; month and year precision need a year', async () => {
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await openNew(page)
    await fillMinimum(page)
    await registrationDay(page).fill(`${thisYear + 1}-01-01`)
    await saveButton(page).click()
    await page.getByText('التاريخ لا يمكن أن يكون في المستقبل.').waitFor()
    await registrationDay(page).fill('1950-01-01')
    await page.getByText('التاريخ قديم جداً.').waitFor()

    const precision = group(page, 'تاريخ التسجيل: ما المعروف منه؟')
    await precision.getByRole('radio', { name: 'الشهر فقط' }).check()
    await saveButton(page).click()
    await page.getByText('أدخل السنة مع الشهر.').waitFor()
    await page.getByText('اختر الشهر، أو اختر «السنة فقط».').waitFor()
    await precision.getByRole('radio', { name: 'السنة فقط' }).check()
    await textbox(page, 'سنة التسجيل').fill(String(thisYear + 1))
    await page.getByText(`القيمة بين 1951 و${thisYear}.`).waitFor()
    assert.equal(calls.createPatient, 0)

    await textbox(page, 'سنة التسجيل').fill('2023')
    await saveButton(page).click()
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    const body = createBody(calls)[0]
    assert.equal(body.registration_date, '2023-01-01')
    assert.equal(body.registration_date_precision, 'year')
  } finally {
    await context.close()
  }
})

// اختبار حقيقي اختياري على Laravel محلي وقاعدة تطوير معزولة (بيانات اصطناعية فقط، لا بيانات مرضى ولا حسابات إنتاج):
// PATIENT_LIVE_TEST=1 مع TEST_EMAIL وTEST_PASSWORD لطبيب تطوير، والخادم خلف وكيل Vite (/api).
test('live local Laravel: registration end to end with attempt keys, tests, consent upload and baseline assessment', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development doctor')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const serial = String(Date.now()).slice(-8)
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  let attempt = 0
  const key = () => `live-${serial}-${String(++attempt).padStart(4, '0')}`

  // طلبات مباشرة للتحقق من سلوك الخادم نفسه (بنفس جلسة المتصفح)
  const direct = async (method, url, { data, multipart, headers = {} } = {}) => {
    const xsrf = (await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? ''
    const response = await page.request.fetch(`${base}/api${url}`, {
      method,
      data,
      multipart,
      headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': decodeURIComponent(xsrf), ...headers },
    })
    const text = await response.text()
    let body = null
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
    return { status: response.status(), headers: response.headers(), body }
  }
  const minimal = (nationalId, extra = {}) => ({
    national_id: nationalId,
    full_name: 'مريض اختبار اصطناعي',
    sex: 'male',
    hospital_id: 1,
    registration_date: today,
    diagnosis: { diagnosis: 'ms' },
    ...extra,
  })

  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    // 1 و3 و4) الحد الأدنى بأرقام عربية وأصفار في البداية، عبر الواجهة
    await page.goto(`${base}/patients`)
    await page.getByRole('link', { name: 'إضافة مريض' }).click()
    await textbox(page, 'الرقم الوطني').waitFor()
    const minimumId = `00${serial}`
    await fillMinimum(page, { nationalId: minimumId.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]) })
    const created = page.waitForResponse((r) => r.url().endsWith('/api/patients') && r.request().method() === 'POST')
    await saveButton(page).click()
    const createdResponse = await created
    assert.equal(createdResponse.status(), 201)
    assert.match(createdResponse.request().headers()['idempotency-key'], KEY_PATTERN)
    const patientId = (await createdResponse.json()).data.id
    await page.getByRole('heading', { name: 'تم تسجيل المريض' }).waitFor()
    // 20) القراءة بعد الإنشاء
    const stored = await direct('GET', `/patients/${patientId}`)
    assert.equal(stored.body.data.national_id, minimumId)
    assert.equal(stored.body.data.registration_date_precision, 'day')
    assert.equal(stored.body.data.diagnoses[0].diagnosis, 'ms')
    assert.equal(stored.body.data.history, null)

    // 15) التقييم الأساسي عبر الواجهة: EDSS و«غير قادر» وPHQ-9
    await page.getByRole('button', { name: 'إضافة التقييم العصبي الأساسي' }).click()
    const form = page.getByRole('form', { name: /التقييم العصبي الأساسي/ })
    await form.getByRole('radiogroup', { name: 'EDSS (درجة واحدة، يحددها الفاحص)' }).getByRole('radio', { name: '2.5' }).check()
    await form.getByRole('checkbox', { name: 'غير قادر على إجراء T25FW' }).check()
    await form.getByRole('combobox', { name: 'PHQ-9: شدة الأعراض (إن أُجري)' }).selectOption('moderate')
    // تقييم معدّل لم يُحفظ: «تسجيل مريض آخر» يسأل أولاً، والبقاء يحفظ القيم
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    const guardDialog = page.getByRole('dialog', { name: 'مغادرة دون حفظ؟' })
    await guardDialog.getByRole('button', { name: 'متابعة التعديل' }).click()
    await guardDialog.waitFor({ state: 'hidden' })
    assert.equal(await form.getByRole('combobox', { name: 'PHQ-9: شدة الأعراض (إن أُجري)' }).inputValue(), 'moderate')
    await form.getByRole('button', { name: 'حفظ التقييم' }).click()
    await page.getByText('وحُفظ التقييم العصبي الأساسي.').waitFor()
    const assessments = await direct('GET', `/patients/${patientId}/assessments`)
    assert.equal(assessments.body.data.length, 1)
    assert.equal(assessments.body.data[0].context, 'baseline')
    assert.equal(assessments.body.data[0].edss, 2.5)
    assert.equal(assessments.body.data[0].t25fw_unable, true)
    assert.equal(assessments.body.data[0].t25fw_steps, null)
    assert.equal(assessments.body.data[0].phq9_severity, 'moderate')

    // 5) تكرار الرقم الوطني عبر الواجهة: رسالة على الحقل برمز المريض الموجود
    await page.getByRole('button', { name: 'تسجيل مريض آخر' }).click()
    await fillMinimum(page, { nationalId: minimumId })
    await saveButton(page).click()
    await page.getByText(/الرقم الوطني مسجّل لمريض آخر \(MS-\d+\)/).waitFor()

    // 2 و7 و8 و10 و12 و13 و14) نموذج موسّع عبر الواجهة
    await textbox(page, 'الرقم الوطني').fill(`01${serial}`)
    await group(page, 'تاريخ التسجيل: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).check()
    await textbox(page, 'سنة التسجيل').fill('2024')
    await combo(page, 'شهر التسجيل').selectOption('3')
    await textbox(page, 'رقم الهاتف').fill('۰۹۳۳۱۱۱۲۲۲')
    await group(page, 'التدخين').getByRole('radio', { name: 'سابق' }).check()
    await textbox(page, 'علب-سنة (Pack-years)').fill('0')
    await page.getByRole('checkbox', { name: 'لا توجد أمراض مرافقة (سُئل المريض)' }).check()
    await page.getByRole('button', { name: 'إضافة حساسية' }).click()
    await textbox(page, 'مادة الحساسية').fill('Penicillin')
    await textbox(page, 'رد الفعل').fill('طفح')
    await page.getByRole('button', { name: 'إضافة دواء' }).click()
    await textbox(page, 'اسم الدواء').fill('Vitamin D')
    await textbox(page, 'الجرعة').fill('50000 IU')
    await textbox(page, 'عدد الانتكاسات الكلي قبل التسجيل').fill('2')
    await textbox(page, 'الانتكاسات في آخر 12 شهراً').fill('0')
    const symptoms = checks(page, 'نوع العرض الأول (يمكن اختيار أكثر من نوع)')
    await symptoms.getByRole('checkbox', { name: 'بصري' }).check()
    await symptoms.getByRole('checkbox', { name: 'حسي' }).check()
    await group(page, 'تاريخ التشخيص: ما المعروف منه؟').getByRole('radio', { name: 'الشهر فقط' }).check()
    await textbox(page, 'سنة التشخيص').fill('2021')
    await combo(page, 'شهر التشخيص').selectOption('5')
    await checks(page, 'المناطق النموذجية المصابة').getByRole('checkbox', { name: 'حول البطينات' }).check()
    await checks(page, 'فحوص الاستبعاد المُجراة').getByRole('checkbox', { name: 'أخرى' }).check()
    await page.getByRole('group', { name: 'فحوص الاستبعاد المُجراة' }).getByRole('textbox', { name: 'حدّد «أخرى»' }).fill('NMO panel')
    const card = (name) => page.getByRole('group', { name, exact: true })
    await card('OCB في CSF').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'موجودة' }).check()
    await textbox(page, 'قيمة مشعر KFLC').fill('8.3')
    await card('AQP4-IgG').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'سلبي' }).check()
    await card('AQP4-IgG').getByRole('radiogroup', { name: 'الطريقة' }).getByRole('radio', { name: 'CBA' }).check()
    await card('MOG-IgG').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'لم يُجرَ / غير متوفر' }).check()
    await card('VEP').getByRole('radiogroup', { name: 'النتيجة' }).getByRole('radio', { name: 'غير طبيعي' }).check()
    await textbox(page, 'RNFL يمين').fill('92')
    await textbox(page, 'RNFL يسار').fill('88.5')
    await group(page, 'موافقة المريض على استخدام بياناته في البحث العلمي').getByRole('radio', { name: 'نعم' }).check()
    await page.getByLabel('تاريخ الموافقة').fill('2026-12-01')
    await page.getByLabel('نسخة الموافقة الموقّعة (اختياري)').setInputFiles(pdf('موافقة اصطناعية.pdf'))
    const extended = page.waitForResponse((r) => r.url().endsWith('/api/patients') && r.request().method() === 'POST')
    const uploaded = page.waitForResponse((r) => /\/api\/patients\/\d+\/attachments$/.test(r.url()) && r.request().method() === 'POST')
    await saveButton(page).click()
    const extendedResponse = await extended
    assert.equal(extendedResponse.status(), 201)
    const extendedId = (await extendedResponse.json()).data.id
    assert.equal((await uploaded).status(), 201)
    await page.getByText('رُفع الملف.').waitFor()
    await page.screenshot({ path: 'test-results/patient-new-live-saved.png', fullPage: true })

    const full = (await direct('GET', `/patients/${extendedId}`)).body.data
    assert.equal(full.national_id, `01${serial}`)
    assert.equal(full.phone, '0933111222')
    assert.equal(full.registration_date.slice(0, 10), '2024-03-01')
    assert.equal(full.registration_date_precision, 'month')
    assert.equal(full.pack_years, 0)
    assert.equal(full.no_comorbidities, true)
    assert.equal(full.follow_up_status, 'active', 'omitted follow_up_status takes the server default')
    assert.equal(full.research_consent, true)
    assert.equal(full.consent_date.slice(0, 10), '2026-12-01')
    assert.equal(full.history.first_symptom_year, null)
    assert.equal(full.history.relapses_12m_before_registration, 0)
    assert.deepEqual(full.history.symptoms.map((s) => s.neuro_system).sort(), ['sensory', 'visual'])
    assert.deepEqual(full.allergies.map((a) => [a.allergen, a.reaction]), [['Penicillin', 'طفح']])
    assert.deepEqual(full.medications.map((m) => [m.drug_name, m.dose, m.is_current]), [['Vitamin D', '50000 IU', true]])
    assert.equal(full.diagnoses[0].diagnosis_date.slice(0, 10), '2021-05-01')
    assert.equal(full.diagnoses[0].diagnosis_date_precision, 'month')
    assert.deepEqual(
      full.diagnoses[0].findings.map((f) => [f.category, f.code, f.details ?? null]),
      [
        ['dis_region', 'periventricular', null],
        ['exclusion_test', 'other', 'NMO panel'],
      ],
    )
    const tests = Object.fromEntries((await direct('GET', `/patients/${extendedId}/diagnostic-tests`)).body.data.map((t) => [t.test_type, t]))
    assert.deepEqual(Object.keys(tests).sort(), ['aqp4_igg', 'csf_ocb', 'kflc', 'mog_igg', 'oct', 'vep'])
    assert.equal(tests.csf_ocb.result, 'present')
    assert.equal(tests.kflc.kflc_index, 8.3)
    assert.equal(tests.kflc.result, null)
    assert.equal(tests.aqp4_igg.method, 'cba')
    assert.equal(tests.mog_igg.result, 'not_done')
    assert.equal(tests.oct.rnfl_right_um, 92)
    assert.equal(tests.oct.rnfl_left_um, 88.5)

    // 14) المرفق: خاص، والتنزيل موثّق بترويسات آمنة
    const files = (await direct('GET', `/patients/${extendedId}/attachments`)).body.data
    assert.equal(files.length, 1)
    assert.equal(files[0].category, 'research_consent')
    assert.equal(files[0].original_name, 'موافقة اصطناعية.pdf')
    assert.equal('path' in files[0], false)
    const file = await direct('GET', `/patients/${extendedId}/attachments/${files[0].id}/file`)
    assert.equal(file.status, 200)
    assert.match(file.headers['content-disposition'], /^attachment/)
    assert.equal(file.headers['x-content-type-options'], 'nosniff')
    assert.match(file.headers['cache-control'], /no-store/)
    assert.match(String(file.body), /^%PDF-/)
    const disguised = await direct('POST', `/patients/${extendedId}/attachments`, {
      headers: { 'Idempotency-Key': key() },
      multipart: { category: 'research_consent', file: { name: 'script.pdf', mimeType: 'application/pdf', buffer: Buffer.from('<?php echo 1;') } },
    })
    assert.equal(disguised.status, 422, 'a script renamed to .pdf is refused')
    // الموافقة الموقّعة تتطلب «نعم» مسجّلة على المريض (المريض الأول بلا موافقة)
    const noConsent = await direct('POST', `/patients/${patientId}/attachments`, {
      headers: { 'Idempotency-Key': key() },
      multipart: { category: 'research_consent', file: pdf() },
    })
    assert.equal(noConsent.status, 422)
    assert.match(noConsent.body.errors.category[0], /لم تُسجَّل موافقته/)
    assert.equal((await direct('GET', `/patients/${patientId}/attachments`)).body.data.length, 0)
    // إعادة محاولة رفعٍ حُذف ملفه بعد ذلك: 409 لا نجاح، ولا يُرفع من جديد
    const uploadKey = key()
    const firstUpload = await direct('POST', `/patients/${extendedId}/attachments`, {
      headers: { 'Idempotency-Key': uploadKey },
      multipart: { category: 'research_consent', file: pdf('نسخة ثانية.pdf') },
    })
    assert.equal(firstUpload.status, 201)
    assert.equal((await direct('DELETE', `/patients/${extendedId}/attachments/${firstUpload.body.data.id}`)).status, 204)
    const replayDeleted = await direct('POST', `/patients/${extendedId}/attachments`, {
      headers: { 'Idempotency-Key': uploadKey },
      multipart: { category: 'research_consent', file: pdf('نسخة ثانية.pdf') },
    })
    assert.equal(replayDeleted.status, 409)
    assert.equal(replayDeleted.body.reason, 'deleted')
    assert.equal(replayDeleted.headers['idempotent-replayed'], 'true')
    assert.equal((await direct('GET', `/patients/${extendedId}/attachments`)).body.data.length, 1, 'nothing was recreated')
    const otherPatient = await direct('GET', `/patients/${patientId}/attachments/${files[0].id}/file`)
    assert.equal(otherPatient.status, 404, 'an attachment is only reachable through its own patient')

    // 11) فحص إيجابي لا يُعاد، والتصحيح بالتعديل
    const repeat = await direct('POST', `/patients/${extendedId}/diagnostic-tests`, { data: { test_type: 'csf_ocb', result: 'present' } })
    assert.equal(repeat.status, 422)
    assert.ok(repeat.body.errors.test_type)
    const negativeAgain = await direct('POST', `/patients/${extendedId}/diagnostic-tests`, { data: { test_type: 'aqp4_igg', result: 'positive', method: 'cba' } })
    assert.equal(negativeAgain.status, 201, 'a negative test may be repeated')
    const correction = await direct('PUT', `/patients/${extendedId}/diagnostic-tests/${tests.csf_ocb.id}`, {
      // PUT يستبدل السجل كله: كل الحقول تُرسل، والفارغ null
      data: { test_type: 'csf_ocb', result: 'absent', test_date: null, method: null, kflc_index: null, rnfl_right_um: null, rnfl_left_um: null, notes: 'تصحيح إدخال' },
    })
    assert.equal(correction.status, 200, `the positive record itself can be corrected: ${JSON.stringify(correction.body)}`)

    // 6 و17) المحاولة نفسها مرتين (انقطاع بعد الإرسال ثم إعادة): مريض واحد ورد معاد
    const retryKey = key()
    const payload = minimal(`03${serial}`)
    const once = await direct('POST', '/patients', { data: payload, headers: { 'Idempotency-Key': retryKey } })
    const twice = await direct('POST', '/patients', { data: payload, headers: { 'Idempotency-Key': retryKey } })
    assert.equal(once.status, 201)
    assert.equal(twice.status, 201)
    assert.equal(twice.headers['idempotent-replayed'], 'true')
    assert.equal(twice.body.data.id, once.body.data.id)
    const changed = await direct('POST', '/patients', { data: { ...payload, full_name: 'اسم آخر' }, headers: { 'Idempotency-Key': retryKey } })
    assert.equal(changed.status, 422, 'the same key with a different body is refused')

    // 6) إرسالان متزامنان بمفتاحين مختلفين للرقم نفسه: واحد يُحفظ والآخر 422
    const racing = await Promise.all(
      [key(), key()].map((k) => direct('POST', '/patients', { data: minimal(`04${serial}`), headers: { 'Idempotency-Key': k } })),
    )
    assert.deepEqual(racing.map((r) => r.status).sort(), [201, 422])
    assert.ok(racing.find((r) => r.status === 422).body.errors.national_id)
    // وإرسالان متزامنان بالمفتاح نفسه: سجل واحد
    const sameKey = key()
    const twins = await Promise.all([0, 1].map(() => direct('POST', '/patients', { data: minimal(`05${serial}`), headers: { 'Idempotency-Key': sameKey } })))
    assert.deepEqual(twins.map((r) => r.status), [201, 201])
    assert.equal(twins[0].body.data.id, twins[1].body.data.id)

    // 3) أرقام فارسية ومسافات
    const persian = await direct('POST', '/patients', { data: minimal(` ۰۶${serial.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d])} `), headers: { 'Idempotency-Key': key() } })
    assert.equal(persian.status, 201)
    assert.equal(persian.body.data.national_id, `06${serial}`)

    // 18) فشل متداخل: لا شيء يُحفظ
    const nested = await direct('POST', '/patients', {
      data: minimal(`07${serial}`, { history: { first_symptom_year: 2018, symptoms: [{ details: 'x' }] } }),
      headers: { 'Idempotency-Key': key() },
    })
    assert.equal(nested.status, 422)
    assert.equal(nested.body.errors['history.symptoms.0.neuro_system'][0], 'حقل نوع العرض الأول مطلوب.')
    const afterRollback = await direct('POST', '/patients', { data: minimal(`07${serial}`), headers: { 'Idempotency-Key': key() } })
    assert.equal(afterRollback.status, 201, 'nothing of the refused request was kept')

    // 7) تاريخ مرض بلا سنة أول عرض (كان 500 قبل PR #12)
    const noYear = await direct('POST', '/patients', { data: minimal(`08${serial}`, { history: { relapses_before_registration: 1 } }), headers: { 'Idempotency-Key': key() } })
    assert.equal(noYear.status, 201)

    // 12) دقة تاريخ التسجيل
    const badMonth = await direct('POST', '/patients', {
      data: minimal(`09${serial}`, { registration_date: '2024-03-15', registration_date_precision: 'month' }),
      headers: { 'Idempotency-Key': key() },
    })
    assert.equal(badMonth.status, 422)
    assert.ok(badMonth.body.errors.registration_date)

    // 16) تقييم فاشل بعد تسجيل ناجح: المريض باقٍ، ولا يُعاد تسجيله
    const emptyAssessment = await direct('POST', `/patients/${patientId}/assessments`, {
      data: { context: 'baseline', assessment_date: today, notes: 'ملاحظة فقط' },
      headers: { 'Idempotency-Key': key() },
    })
    assert.equal(emptyAssessment.status, 422)
    assert.ok(emptyAssessment.body.errors.edss)
    const assessmentKey = key()
    const assessmentBody = { context: 'baseline', assessment_date: today, sdmt_correct: 40 }
    const a1 = await direct('POST', `/patients/${patientId}/assessments`, { data: assessmentBody, headers: { 'Idempotency-Key': assessmentKey } })
    const a2 = await direct('POST', `/patients/${patientId}/assessments`, { data: assessmentBody, headers: { 'Idempotency-Key': assessmentKey } })
    assert.equal(a1.status, 201)
    assert.equal(a2.body.data.id, a1.body.data.id)
    assert.equal((await direct('GET', `/patients/${patientId}/assessments`)).body.data.length, 2)

    // لا تسرّب للرقم الوطني في console أو التخزين
    assert.equal(consoleLines.some((line) => line.includes(serial)), false)
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(storage.includes(serial), false)
  } finally {
    await context.close()
  }
})

// 19) الوصول غير المصرّح به على الخادم الحقيقي: دون جلسة، ودور لا يملك الصلاحية
test('live local Laravel: unauthorized access is refused', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const context = await getBrowser().newContext()
  try {
    const anonymous = await context.request.post(`${base}/api/patients`, {
      headers: { Accept: 'application/json', Origin: base, Referer: `${base}/` },
      data: { national_id: '1', full_name: 'x', sex: 'male', hospital_id: 1, registration_date: today, diagnosis: { diagnosis: 'ms' } },
    })
    assert.ok([401, 419].includes(anonymous.status()), `anonymous create refused (${anonymous.status()})`)
    const anonymousFile = await context.request.get(`${base}/api/patients/1/attachments/1/file`, { headers: { Accept: 'application/json' } })
    assert.equal(anonymousFile.status(), 401)

    const nurseEmail = process.env.TEST_NURSE_EMAIL
    const nursePassword = process.env.TEST_NURSE_PASSWORD
    if (!nurseEmail || !nursePassword) return
    const page = await context.newPage()
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(nurseEmail)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(nursePassword)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)
    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const headers = { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf, 'Idempotency-Key': `nurse-${Date.now()}-attempt` }
    const create = await context.request.post(`${base}/api/patients`, { headers, data: { national_id: '1' } })
    assert.equal(create.status(), 403)
  } finally {
    await context.close()
  }
})
