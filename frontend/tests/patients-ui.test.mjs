// اختبارات صفحة المرضى وملف المريض: البحث والفلاتر والصفحات، والعرض للقراءة، والخصوصية.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح (عدا الاختبار الحي الاختياري).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn } from './helpers.mjs'

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const ADMIN = [...DOCTOR, 'patients.delete', 'users.manage', 'audit.view']
const NURSE = ['patients.view', 'care.manage']

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const [thisYear, thisMonth] = today.split('-').map(Number)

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

const SAMPLE = [
  row(142, {
    full_name: 'مريضة اختبار اصطناعية',
    national_id_tail: '678',
    sex: 'female',
    birth_year: 1990,
    hospital_id: 2,
    registration_date: '2024-03-01',
    registration_date_precision: 'month',
  }),
  row(141, {
    full_name: 'سارة الاصطناعية',
    national_id_tail: null,
    birth_year: null,
    follow_up_status: 'lost_to_follow_up',
    registration_date: '2026-12-20',
    diagnosis: { diagnosis: 'other', diagnosis_other: 'التهاب دماغ مناعي', phenotype: null },
  }),
  row(140, { full_name: 'مريض بلا تشخيص', follow_up_status: null, registration_date: '2025-01-01', registration_date_precision: 'year', diagnosis: null }),
]

/** خادم مُحاكى للقائمة: يطبّق search والفلاتر والصفحات كما يفعل Laravel */
function listServer(rows, { deleted = [] } = {}) {
  return (route) => {
    const params = new URL(route.request().url()).searchParams
    const perPage = Number(params.get('per_page') ?? 25)
    const page = Number(params.get('page') ?? 1)
    const search = params.get('search') ?? ''
    const matching = (params.get('deleted') === '1' ? deleted : rows).filter(
      (patient) =>
        (!search || patient.full_name.includes(search) || patient.code === search) &&
        (!params.get('diagnosis') || patient.diagnosis?.diagnosis === params.get('diagnosis')) &&
        (!params.get('hospital_id') || String(patient.hospital_id) === params.get('hospital_id')) &&
        (!params.get('follow_up_status') || patient.follow_up_status === params.get('follow_up_status')),
    )
    const lastPage = Math.max(1, Math.ceil(matching.length / perPage))
    return {
      status: 200,
      json: {
        data: matching.slice((page - 1) * perPage, page * perPage),
        links: {},
        meta: { current_page: page, last_page: lastPage, per_page: perPage, total: matching.length },
      },
    }
  }
}

const listRequests = (calls) => calls.requests.filter((r) => r.name === 'patients')
const lastParams = (calls) => Object.fromEntries(listRequests(calls).at(-1).url.searchParams)
const table = (page) => page.getByRole('table', { name: 'المرضى' })
const search = (page) => page.getByRole('searchbox', { name: 'بحث' })
const results = (page) => page.getByRole('region', { name: /سجل المرضى|المرضى المحذوفون/ })
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const fact = (page, label) => page.locator('dt', { hasText: new RegExp(`^${escape(label)}$`) }).locator('xpath=following-sibling::dd[1]')

async function openList(page) {
  await page.goto(`${base}/patients`)
  await page.getByRole('heading', { name: 'المرضى', level: 1 }).waitFor()
}

test('list: rows with labels, links by internal id, never the national ID, add button by permission', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: listServer(SAMPLE) } })
  try {
    await openList(page)
    await table(page).waitFor()
    assert.deepEqual(lastParams(calls), { page: '1', per_page: '25' })
    await results(page).getByText('3 مرضى').waitFor()

    const rows = table(page).locator('tbody tr')
    assert.equal(await rows.count(), 3)
    const first = await rows.nth(0).innerText()
    assert.match(first, /مريضة اختبار اصطناعية/)
    assert.match(first, /MS-0142/)
    assert.match(first, /•••678/)
    assert.match(first, new RegExp(`أنثى · ${thisYear - 1990} سنة`))
    assert.match(first, /RRMS/)
    assert.match(first, /مستشفى إدلب الجامعي/)
    assert.match(first, /آذار 2024/)
    assert.match(first, /قيد المتابعة/)
    const second = await rows.nth(1).innerText()
    assert.match(second, /التهاب دماغ مناعي/)
    assert.match(second, /منقطع عن المتابعة/)
    assert.match(second, /20 كانون الأول 2026/)
    assert.doesNotMatch(second, /•••/, 'a short national ID shows nothing')
    const third = await rows.nth(2).innerText()
    assert.match(third, /2025/)
    assert.doesNotMatch(third, /كانون الثاني/, 'a year-only date shows no month')
    assert.equal(await rows.nth(2).getByText('غير مسجّل').count(), 2, 'missing diagnosis and follow-up are announced')

    // الرابط بالمعرّف الداخلي فقط: الاسم، ثم الأزرار السريعة (فتح، تعديل، بطاقة)
    const hrefs = await table(page).getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
    assert.deepEqual(
      hrefs,
      [142, 141, 140].flatMap((id) => [`/patients/${id}`, `/patients/${id}`, `/patients/${id}/edit`, `/patients/${id}/print`]),
    )
    await page.getByRole('link', { name: 'إضافة مريض' }).click()
    await page.waitForURL(`${base}/patients/new`)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  // ممرض: يرى القائمة والملف، بلا زر إضافة ولا خيار المحذوفين
  const nurse = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE, { code: 'nurse', name_ar: 'ممرض/ة', name_en: 'Nurse' }), patients: listServer(SAMPLE) } })
  try {
    await openList(nurse.page)
    await table(nurse.page).waitFor()
    assert.equal(await nurse.page.getByRole('link', { name: 'إضافة مريض' }).count(), 0)
    assert.equal(await nurse.page.getByRole('checkbox', { name: 'عرض المحذوفين فقط' }).count(), 0)
    await table(nurse.page).getByRole('link', { name: 'مريضة اختبار اصطناعية' }).click()
    await nurse.page.waitForURL(`${base}/patients/142`)
    await nurse.page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
    assert.equal(await nurse.page.getByRole('main').getByRole('button', { name: /تعديل|حذف/ }).count(), 0)
  } finally {
    await nurse.context.close()
  }

  // باحث: لا قائمة ولا ملف، ولا أي طلب لبيانات المرضى
  const researcher = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['research.view'], { code: 'researcher', name_ar: 'باحث', name_en: 'Researcher' }) } })
  try {
    for (const path of ['/patients', '/patients/142']) {
      await researcher.page.goto(`${base}${path}`)
      await researcher.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    }
    assert.equal(researcher.calls.patients + researcher.calls.patient, 0)
  } finally {
    await researcher.context.close()
  }
})

test('search and filters: debounced, kept out of the URL and storage, remembered across a profile visit only', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: listServer(SAMPLE) } })
  try {
    await openList(page)
    await table(page).waitFor()
    const before = listRequests(calls).length

    // كتابة متتابعة: طلب واحد بعد التوقف، لا طلب لكل حرف
    await search(page).pressSequentially('سارة', { delay: 60 })
    await page.waitForTimeout(900)
    const searched = listRequests(calls).slice(before)
    assert.equal(searched.length, 1, `one request after typing, got ${searched.length}`)
    assert.equal(searched[0].url.searchParams.get('search'), 'سارة')
    await results(page).getByText('نتيجة واحدة').waitFor()
    assert.equal(await table(page).locator('tbody tr').count(), 1)
    // لا شيء في عنوان الصفحة ولا في التخزين
    assert.equal(page.url(), `${base}/patients`)
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(stored.includes('سارة'), false)

    // الفلاتر تعيد إلى الصفحة الأولى وتُرسل رموزها فقط
    await page.getByLabel('التشخيص', { exact: true }).selectOption('other')
    await page.waitForResponse((r) => r.url().includes('diagnosis=other'))
    assert.deepEqual(lastParams(calls), { search: 'سارة', diagnosis: 'other', page: '1', per_page: '25' })
    await page.getByLabel('المستشفى', { exact: true }).selectOption('1')
    await page.waitForResponse((r) => r.url().includes('hospital_id=1'))

    // فتح ملف والرجوع: البحث والفلاتر باقية
    await table(page).getByRole('link', { name: 'سارة الاصطناعية' }).click()
    await page.waitForURL(`${base}/patients/141`)
    await page.getByRole('link', { name: 'العودة إلى المرضى' }).click()
    await table(page).waitFor()
    assert.equal(await search(page).inputValue(), 'سارة')
    assert.equal(await page.getByLabel('التشخيص', { exact: true }).inputValue(), 'other')
    assert.equal(await table(page).locator('tbody tr').count(), 1)

    // لا نتائج: مسح الكل من حالة «لا نتائج»، ولا يعود البحث القديم بعد التأخير
    await search(page).fill('لا أحد بهذا الاسم')
    await search(page).press('Enter')
    await results(page).getByText('لا نتائج مطابقة للبحث والفلاتر.').waitFor()
    await results(page).getByRole('button', { name: 'مسح البحث والفلاتر' }).click()
    await table(page).waitFor()
    await page.waitForTimeout(700)
    assert.equal(await search(page).inputValue(), '')
    assert.equal(await table(page).locator('tbody tr').count(), 3)
    assert.deepEqual(lastParams(calls), { page: '1', per_page: '25' })

    // إعادة التحميل تمسح الحالة: لا تُحفظ في المتصفح
    await search(page).fill('سارة')
    await search(page).press('Enter')
    await results(page).getByText('نتيجة واحدة').waitFor()
    await page.reload()
    await table(page).waitFor()
    assert.equal(await search(page).inputValue(), '')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('deleted patients: only for patients.delete, marked, and not opened', async () => {
  const deleted = [row(90, { full_name: 'مريض محذوف اصطناعي', is_deleted: true })]
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(ADMIN), patients: listServer(SAMPLE, { deleted }) } })
  try {
    await openList(page)
    await table(page).waitFor()
    await page.getByRole('checkbox', { name: 'عرض المحذوفين فقط' }).check()
    await page.getByRole('heading', { name: 'المرضى المحذوفون' }).waitFor()
    await table(page).getByText('مريض محذوف اصطناعي').waitFor()
    assert.equal(lastParams(calls).deleted, '1')
    assert.match(await table(page).locator('tbody tr').innerText(), /محذوف/)
    assert.equal(await table(page).getByRole('link').count(), 0, 'a deleted record has no profile to open')
  } finally {
    await context.close()
  }
})

test('pagination: range, next and previous, focus on the results, a new filter starts at page one', async () => {
  const many = Array.from({ length: 60 }, (_, index) => row(200 - index, { diagnosis: index % 2 ? { diagnosis: 'nmosd', diagnosis_other: null, phenotype: null } : row(1).diagnosis }))
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: listServer(many) } })
  try {
    await openList(page)
    await table(page).waitFor()
    const pages = page.getByRole('navigation', { name: 'صفحات النتائج' })
    await results(page).getByText('60 مريضاً').waitFor()
    await pages.getByText('1–25 من 60').waitFor()
    await pages.getByText('صفحة 1 من 3').waitFor()
    assert.equal(await pages.getByRole('button', { name: 'السابق' }).isDisabled(), true)

    await pages.getByRole('button', { name: 'التالي' }).click()
    await pages.getByText('26–50 من 60').waitFor()
    assert.equal(lastParams(calls).page, '2')
    assert.equal(await page.getByRole('heading', { name: 'سجل المرضى' }).evaluate((el) => document.activeElement === el), true)
    await pages.getByRole('button', { name: 'التالي' }).click()
    await pages.getByText('51–60 من 60').waitFor()
    assert.equal(await table(page).locator('tbody tr').count(), 10)
    assert.equal(await pages.getByRole('button', { name: 'التالي' }).isDisabled(), true)
    await pages.getByRole('button', { name: 'السابق' }).click()
    await pages.getByText('26–50 من 60').waitFor()

    await page.getByLabel('التشخيص', { exact: true }).selectOption('nmosd')
    await pages.getByText('1–25 من 30').waitFor()
    assert.deepEqual(lastParams(calls), { diagnosis: 'nmosd', page: '1', per_page: '25' })
    await results(page).getByText('30 نتيجة').waitFor()
  } finally {
    await context.close()
  }
})

test('list states: loading, failure with retry, unreadable response, empty register', async () => {
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const slow = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      patients: async (route, count) => {
        if (count === 1) await held
        return listServer(SAMPLE)(route)
      },
    },
  })
  try {
    await openList(slow.page)
    await slow.page.getByRole('status', { name: 'جارٍ تحميل المرضى' }).waitFor()
    release()
    await table(slow.page).waitFor()
  } finally {
    await slow.context.close()
  }

  // خطأ خادم: إعادتان تلقائيتان ثم رسالة وزر إعادة
  const failing = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patients: (route, count) => (count <= 3 ? { status: 500, json: { message: 'Server Error', trace: 'x' } } : listServer(SAMPLE)(route)) },
  })
  try {
    await openList(failing.page)
    await failing.page.getByText('تعذّر تحميل المرضى.', { exact: false }).waitFor({ timeout: 15000 })
    assert.doesNotMatch(await failing.page.locator('main').innerText(), /Server Error|trace/)
    await failing.page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await table(failing.page).waitFor()
  } finally {
    await failing.context.close()
  }

  const garbled = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: () => ({ status: 200, json: { data: [{ id: 'x' }] } }) } })
  try {
    await openList(garbled.page)
    await garbled.page.getByText('تعذّرت قراءة استجابة الخادم', { exact: false }).waitFor({ timeout: 15000 })
  } finally {
    await garbled.context.close()
  }

  const empty = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patients: listServer([]) } })
  try {
    await openList(empty.page)
    await empty.page.getByText('لا يوجد مرضى مسجّلون بعد.').waitFor()
    await empty.page.getByRole('region', { name: 'سجل المرضى' }).getByRole('link', { name: 'إضافة مريض' }).waitFor()
  } finally {
    await empty.context.close()
  }
})

test('profile: header on every tab, read-only personal and diagnosis sections, partial dates, national ID hidden until asked, generic title', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR) } })
  try {
    await page.goto(`${base}/patients/142`)
    await page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
    assert.equal(requestsOf(calls).at(-1).url.pathname, '/api/patients/142')
    // العنوان والمسار لا يحملان الاسم ولا الرقم الوطني
    assert.equal(await page.title(), 'ملف المريض | عيادة التصلب المتعدد')
    assert.equal(page.url(), `${base}/patients/142`)

    const header = await page.getByRole('region', { name: 'مريضة اختبار اصطناعية' }).innerText()
    const age = thisYear - 1990 - (thisMonth < 5 ? 1 : 0)
    assert.match(header, /MS-0142/)
    assert.match(header, new RegExp(`أنثى · ${age} سنة`))
    assert.match(header, /RRMS/)
    assert.match(header, /قيد المتابعة/)

    // البيانات الشخصية في تبويبها. الرقم الوطني مخفي، ويظهر عند الطلب فقط
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'البيانات الشخصية' }).click()
    await page.waitForURL(`${base}/patients/142/personal`)
    const main = page.getByRole('main')
    const sheet = page.locator('#patient-tab')
    await fact(sheet, 'الرقم الوطني').getByText('••••••••678').waitFor()
    assert.equal((await main.innerText()).includes('00012345678'), false)
    const reveal = page.getByRole('button', { name: 'إظهار' })
    assert.equal(await reveal.getAttribute('aria-pressed'), 'false')
    await reveal.click()
    await fact(sheet, 'الرقم الوطني').getByText('00012345678').waitFor()
    await page.getByRole('button', { name: 'إخفاء' }).click()
    assert.equal((await main.innerText()).includes('00012345678'), false)

    const personal = {
      المستشفى: 'مستشفى إدلب الجامعي',
      'تاريخ التسجيل': 'آذار 2024',
      'رقم الهاتف': '0933111222',
      المحافظة: 'إدلب',
      'مدينة أو ريف': 'مدينة',
      الميلاد: 'أيار 1990',
      'الحالة الاجتماعية': 'متزوج',
      المهنة: 'معلّمة',
      التدخين: 'سابق',
      'علب-سنة': '0',
      الطول: '165.5 سم',
      'الوزن عند التسجيل': '60 كغ',
      'القصة العائلية للتصلب المتعدد': 'لا',
      'قصة EBV': 'غير معروف',
      'الأمراض المرافقة': 'لا توجد (سُئل المريض)',
      'الحساسية الدوائية': 'Penicillin · طفح',
      'الأدوية الدائمة': 'Vitamin D · 50000 IU',
      'موافقة البحث العلمي': 'نعم',
      'تاريخ الموافقة': '1 كانون الأول 2026',
    }
    for (const [label, value] of Object.entries(personal)) {
      assert.equal((await fact(sheet, label).innerText()).trim(), value, label)
    }
    // الفارغ «—» ويُقرأ «غير مسجّل»
    assert.match(await fact(sheet, 'هاتف قريب للتواصل').innerText(), /—/)
    await fact(sheet, 'هاتف قريب للتواصل').getByText('غير مسجّل').waitFor({ state: 'attached' })
    // للقراءة فقط: التعديل في صفحة التعديل، ولا أزرار غير إظهار الرقم
    assert.deepEqual(await sheet.getByRole('button').allInnerTexts(), ['إظهار'])

    // التشخيص وأساسه وسجله في تبويب التاريخ المرضي
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'التاريخ المرضي والتشخيص' }).click()
    await page.waitForURL(`${base}/patients/142/clinical-history`)
    await sheet.getByText('حول البطينات').waitFor()
    const expected = {
      التشخيص: 'التصلب المتعدد (MS)',
      'نمط التصلب المتعدد': 'RRMS - ناكس هاجع',
      'تاريخ التشخيص': 'أيار 2021',
      'نشاط المرض': 'نشط',
      'الانتشار في المكان (DIS)': 'نعم · 2 من 5 مناطق',
    }
    const current = page.getByRole('region', { name: 'التشخيص الحالي وأساسه' })
    for (const [label, value] of Object.entries(expected)) {
      assert.equal((await fact(current, label).innerText()).trim(), value, label)
    }
    await current.getByText('أخرى: NMO panel').waitFor()
    assert.match(await page.getByRole('region', { name: 'سجل التشخيصات' }).innerText(), /متلازمة سريرية معزولة \(CIS\)[\s\S]*سابق[\s\S]*2019/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

function requestsOf(calls) {
  return calls.requests.filter((r) => r.name === 'patient')
}

test('profile: unknown or deleted (404), malformed ids without a request, failure with retry', async () => {
  const missing = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), patient: () => ({ status: 404, json: { message: 'No query results for model [App\\Models\\Patient] 9' } }) } })
  try {
    await missing.page.goto(`${base}/patients/9`)
    await missing.page.getByRole('heading', { name: 'لم يُعثر على هذا المريض' }).waitFor()
    assert.doesNotMatch(await missing.page.locator('main').innerText(), /App\\Models|No query/)
    assert.equal(missing.calls.patient, 1, 'a 404 is final and not retried')
    for (const path of ['/patients/abc', '/patients/0', '/patients/12x']) {
      await missing.page.goto(`${base}${path}`)
      await missing.page.getByRole('heading', { name: 'لم يُعثر على هذا المريض' }).waitFor()
    }
    assert.equal(missing.calls.patient, 1, 'malformed ids send nothing')
  } finally {
    await missing.context.close()
  }

  const failing = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), patient: (route, count) => (count <= 3 ? 'abort' : { status: 200, json: { data: patientRecord() } }) },
  })
  try {
    await failing.page.goto(`${base}/patients/142`)
    await failing.page.getByText('تعذّر تحميل ملف المريض.', { exact: false }).waitFor({ timeout: 15000 })
    await failing.page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await failing.page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
  } finally {
    await failing.context.close()
  }
})

test('responsive: cards on phones and a table on wide screens, no horizontal overflow', async () => {
  for (const width of [360, 390, 768, 1024, 1440]) {
    const { context, page } = await pageFor({ reducedMotion: 'reduce', viewport: { width, height: 900 }, api: { user: signedIn(DOCTOR), patients: listServer(SAMPLE) } })
    try {
      await openList(page)
      const cards = page.getByRole('list', { name: 'المرضى' })
      if (width < 768) {
        await cards.waitFor()
        assert.equal(await table(page).count(), 0)
        assert.equal(await cards.getByRole('link').count(), 3 * 4, 'the name and three quick actions per card')
      } else {
        await table(page).waitFor()
        assert.equal(await cards.count(), 0)
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 0, `no horizontal scroll at ${width}px (overflow ${overflow})`)
      if (width === 390 || width === 1440) await page.screenshot({ path: `test-results/patients-list-${width}.png`, fullPage: true })

      await page.goto(`${base}/patients/142`)
      await page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
      const profileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(profileOverflow <= 0, `profile fits at ${width}px`)
      if (width === 390 || width === 1440) await page.screenshot({ path: `test-results/patients-profile-${width}.png`, fullPage: true })
    } finally {
      await context.close()
    }
  }
})

test('live local Laravel: list and profile on synthetic patients, no full national ID in the list', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development doctor')
  const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const serial = String(Date.now()).slice(-8)
  const nationalId = `09${serial}`
  const name = `مريضة قائمة ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
  const consoleLines = []
  page.on('console', (message) => consoleLines.push(message.text()))
  try {
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)

    const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
    const created = await page.request.post(`${base}/api/patients`, {
      data: { national_id: nationalId, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1991, diagnosis: { diagnosis: 'ms', phenotype: 'rrms' } },
      headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf },
    })
    assert.equal(created.status(), 201)
    const id = (await created.json()).data.id

    await page.goto(`${base}/patients`)
    const listed = page.waitForResponse((r) => r.url().includes('/api/patients?') && r.url().includes('search='))
    await search(page).fill(name)
    const response = await listed
    const body = await response.text()
    assert.equal(body.includes(nationalId), false, 'the list response never carries the full national ID')
    assert.equal(JSON.parse(body).data[0].national_id_tail, nationalId.slice(-3))
    await table(page).getByRole('link', { name }).click()
    await page.waitForURL(`${base}/patients/${id}`)
    await page.getByRole('heading', { name, level: 1 }).waitFor()
    assert.equal(await fact(page.getByRole('region', { name: 'الحالة السريرية الحالية' }), 'التشخيص').innerText(), 'التصلب المتعدد (MS)')
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'البيانات الشخصية' }).click()
    await page.getByRole('button', { name: 'إظهار' }).click()
    await fact(page.locator('#patient-tab'), 'الرقم الوطني').getByText(nationalId).waitFor()
    await page.getByRole('link', { name: 'العودة إلى المرضى' }).click()
    assert.equal(await search(page).inputValue(), name)
    await table(page).getByRole('link', { name }).waitFor()

    assert.equal(consoleLines.some((line) => line.includes(serial)), false)
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.equal(storage.includes(serial), false)
    await page.screenshot({ path: 'test-results/patients-live.png', fullPage: true })
  } finally {
    await context.close()
  }
})
