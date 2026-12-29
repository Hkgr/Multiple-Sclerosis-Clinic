// اختبارات المرحلة 4A: إدارة المواعيد (يومي، أسبوعي، شهري، قائمة)، والحجز والتعديل وإعادة الجدولة والإلغاء،
// واستقبال المرضى وغرفة الانتظار والحضور دون موعد، وتبويب «المواعيد» في ملف المريض، والصلاحيات والأمان.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// كل البيانات اصطناعية، وطلبات /api مُحاكاة داخل المتصفح بخادم يتبع قواعد الخادم الحقيقي (appointment-server.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, getBrowser, pageFor, patientRecord, signedIn, summaryOf } from './helpers.mjs'
import { ACTIVE, addDays, appointmentServer, receptionDay, revisionOf, row, today } from './appointment-server.mjs'

const DOCTOR = ['patients.view', 'patients.manage', 'clinical.manage', 'care.manage', 'alerts.handle', 'reports.view', 'data.export']
const NURSE = ['patients.view', 'care.manage']
const VIEWER = ['patients.view']

const MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول']
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay()
const day = (iso) => `${WEEKDAYS[weekday(iso)]} ${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
const startOfWeek = (iso) => addDays(iso, -weekday(iso))

const requestsTo = (calls, name) => calls.requests.filter((request) => request.name === name)
const lastQuery = (calls) => Object.fromEntries(requestsTo(calls, 'appointments').at(-1).url.searchParams)
const drawer = (page) => page.locator('dialog[open][aria-labelledby="drawer-title"]')
const queue = (page) => page.getByRole('table', { name: 'قائمة مواعيد اليوم' })
const card = (page, name) => page.getByRole('group', { name: /ملخص مواعيد اليوم/ }).getByRole('button', { name: new RegExp(`^${name}`) })

async function eventually(condition, message, timeout = 5000) {
  for (let waited = 0; waited < timeout; waited += 50) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(message)
}

/** لا شيء من بيانات المرضى في التخزين الدائم، ولا هاتف معروض */
async function assertPrivate(page) {
  // مفاتيح devframes- لأداة تطوير Vite فقط، ولا وجود لها في البناء
  const stored = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-'))))
  assert.deepEqual(stored, [])
  assert.equal(await page.getByText(/0933000\d{3}/).count(), 0, 'phone numbers are never shown')
  assert.doesNotMatch(decodeURIComponent(page.url()), /[\u0600-\u06FF]/, 'no names in the URL')
}

async function openMenu(scope, page, item) {
  await scope.getByRole('button', { name: /^المزيد/ }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/* ───────────── A. التقويم ───────────── */

test('calendar: today by default, four views with their server periods, navigation, URL state with back/forward and reload, Arabic titles', async () => {
  const server = appointmentServer([...receptionDay(), row(30, { patient: 12, date: addDays(today, 40), time: '08:00' })])
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('heading', { name: 'إدارة المواعيد', level: 1 }).waitFor()
    assert.equal(await page.title(), 'إدارة المواعيد | عيادة التصلب المتعدد')
    const nav = page.getByRole('navigation', { name: 'القائمة الرئيسية' })
    assert.equal(await nav.getByRole('link', { name: 'المواعيد', exact: true }).getAttribute('aria-current'), 'page')

    // اليومي افتراضياً: مواعيد اليوم بتوقيت دمشق
    await page.getByRole('heading', { name: day(today), level: 2 }).waitFor()
    await page.getByRole('table', { name: `مواعيد ${day(today)}` }).getByRole('row', { name: /باسل اختبار/ }).waitFor()
    assert.deepEqual(lastQuery(calls), { from: today, to: today })

    await page.getByRole('button', { name: 'أسبوعي' }).click()
    await page.waitForURL(/view=week/)
    await eventually(() => lastQuery(calls).from === startOfWeek(today), 'week requested')
    assert.deepEqual(lastQuery(calls), { from: startOfWeek(today), to: addDays(startOfWeek(today), 6) })
    assert.equal(weekday(lastQuery(calls).from), 0, 'the week starts on Sunday')

    await page.getByRole('button', { name: 'شهري' }).click()
    await page.waitForURL(/view=month/)
    const month = `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)}`
    await page.getByRole('heading', { name: month, level: 2 }).waitFor()
    await eventually(() => lastQuery(calls).to === addDays(lastQuery(calls).from, 41), 'six whole weeks requested')
    assert.equal(weekday(lastQuery(calls).from), 0)
    const grid = page.getByRole('grid', { name: 'المواعيد في الشهر' })
    assert.deepEqual(await grid.getByRole('columnheader').allInnerTexts().then((names) => names.map((name) => name.trim())), WEEKDAYS)
    assert.equal(await grid.locator('[aria-current="date"]').count(), 1, 'today is highlighted')

    // الشهر التالي ثم الرجوع بالمتصفح
    await page.getByRole('button', { name: 'الشهر التالي' }).click()
    const next = addDays(`${today.slice(0, 8)}01`, 40)
    await page.getByRole('heading', { name: `${MONTHS[Number(next.slice(5, 7)) - 1]} ${next.slice(0, 4)}`, level: 2 }).waitFor()
    await page.goBack()
    await page.getByRole('heading', { name: month, level: 2 }).waitFor()

    await page.getByRole('button', { name: 'قائمة' }).click()
    await page.waitForURL(/view=list/)
    await eventually(() => lastQuery(calls).from === today && lastQuery(calls).to === addDays(today, 30), 'list requests 30 days from the date')
    const list = page.getByRole('table', { name: 'قائمة المواعيد' })
    await list.getByRole('row', { name: /هالة اختبار/ }).waitFor()
    assert.deepEqual(
      (await list.locator('thead th').allInnerTexts()).map((text) => text.trim()),
      ['التاريخ', 'الوقت', 'المريض', 'نوع الموعد', 'نوع الزيارة', 'الحالة', 'الإجراءات'],
    )

    // ترتيب القائمة الكاملة: بالمريض ثم بالتاريخ تنازلياً
    await list.getByRole('button', { name: /ترتيب حسب المريض/ }).click()
    const names = await list.locator('tbody th').allInnerTexts()
    assert.deepEqual(names.map((name) => name.split('\n')[0]), [...names.map((name) => name.split('\n')[0])].sort((a, b) => a.localeCompare(b, 'ar')))

    // رابط مباشر وإعادة تحميل
    await page.goto(`${base}/appointments?view=month&date=2027-02-10`)
    await page.getByRole('heading', { name: 'شباط 2027', level: 2 }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'شباط 2027', level: 2 }).waitFor()
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('calendar filters: type and status go to the server, a chosen patient is searched on the server, clear filters, empty results', async () => {
  const server = appointmentServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('table', { name: `مواعيد ${day(today)}` }).waitFor()

    await page.getByRole('combobox', { name: 'نوع الموعد' }).selectOption('infusion')
    await eventually(() => lastQuery(calls).type === 'infusion', 'type filter sent')
    await page.getByRole('combobox', { name: 'الحالة' }).selectOption('scheduled')
    await eventually(() => lastQuery(calls).status === 'scheduled', 'status filter sent')
    assert.match(page.url(), /type=infusion/)
    await page.getByText('بلا وقت محدد (1)', { exact: false }).waitFor()
    assert.equal(await page.getByRole('row', { name: /باسل اختبار/ }).count(), 0)

    // المريض: بحث من الخادم، ثم فلتر patient_id (لا بحث في جزء محمّل)
    await page.getByRole('combobox', { name: 'مريض محدد' }).fill('باسل')
    await page.getByRole('option', { name: /باسل اختبار/ }).click()
    await eventually(() => lastQuery(calls).patient_id === '12', 'patient filter sent to the server')
    assert.equal(new URL(page.url()).searchParams.get('patient_id'), null, 'the patient is not in the URL')
    await page.getByText('لا مواعيد في', { exact: false }).waitFor()

    await page.getByRole('button', { name: 'مسح الفلاتر' }).click()
    // الاستعلام بلا فلاتر محفوظ في ذاكرة الصفحة من التحميل الأول، فيظهر دون انتظار
    await page.getByRole('row', { name: /باسل اختبار/ }).first().waitFor()
    assert.deepEqual([...new URL(page.url()).searchParams.keys()], [])
    assert.equal(await page.getByRole('combobox', { name: 'نوع الموعد' }).inputValue(), '')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('calendar dates: Damascus day in a far timezone, untimed appointments after timed ones, list range over 62 days is refused before any request', async () => {
  const server = appointmentServer()
  // جهاز في منطقة زمنية بعيدة: اليوم والتواريخ تبقى بتوقيت دمشق
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', timezoneId: 'Pacific/Kiritimati', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('heading', { name: day(today), level: 2 }).waitFor()
    assert.deepEqual(lastQuery(calls), { from: today, to: today })
    const untimed = page.getByText('بلا وقت محدد (1)', { exact: false })
    await untimed.waitFor()
    const timedTable = page.getByRole('table', { name: `مواعيد ${day(today)}` })
    const untimedTable = page.getByRole('table', { name: `مواعيد بلا وقت في ${day(today)}` })
    assert.equal(await untimedTable.getByRole('row', { name: /نور اختبار/ }).count(), 1)
    const [timedBox, untimedBox] = [await timedTable.boundingBox(), await untimedTable.boundingBox()]
    assert.ok(untimedBox.y > timedBox.y, 'untimed appointments come after timed ones')

    await page.goto(`${base}/appointments?view=list&from=2027-01-01&to=2027-03-10`)
    await page.getByRole('alert').filter({ hasText: 'الفترة أطول من 62 يوماً' }).waitFor()
    assert.equal(requestsTo(calls, 'appointments').some((request) => request.url.searchParams.get('to') === '2027-03-10'), false, 'no request beyond the server limit')
    await page.goto(`${base}/appointments?view=list&from=2027-01-01&to=2027-03-04`)
    await eventually(() => lastQuery(calls).to === '2027-03-04', '62 days is accepted')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── B. الحجز والتعديل ───────────── */

test('booking: debounced server search with keyboard, follow-up visit type only for follow-up, notes counter, one request on a double click, refreshed calendar and reception', async () => {
  const server = appointmentServer()
  const target = addDays(today, 5)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments?date=${target}`)
    await page.getByText('لا مواعيد في', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('heading', { name: 'حجز موعد جديد' }).waitFor()
    assert.equal(await form.getByLabel('تاريخ الموعد').inputValue(), target, 'the viewed day is proposed')

    const search = form.getByRole('combobox', { name: 'المريض' })
    await search.pressSequentially('اختبار', { delay: 20 })
    await form.getByRole('listbox', { name: 'نتائج البحث عن مريض' }).getByRole('option').first().waitFor()
    const searches = requestsTo(calls, 'patients')
    assert.ok(searches.length <= 2, `typing is debounced (${searches.length} searches)`)
    assert.equal(searches.at(-1).url.searchParams.get('per_page'), '8', 'only the first results, never the whole register')
    await search.press('ArrowDown')
    await search.press('Enter')
    await form.getByRole('group', { name: 'المريض' }).getByText('MS-0012').waitFor()

    // نوع الزيارة للمتابعة فقط، ويُمسح عند التبديل
    assert.equal(await form.getByRole('combobox', { name: 'نوع الزيارة' }).count(), 0)
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('combobox', { name: 'نوع الزيارة' }).selectOption('urgent')
    await form.getByRole('radio', { name: 'تسريب' }).check()
    assert.equal(await form.getByRole('combobox', { name: 'نوع الزيارة' }).count(), 0)
    await form.getByRole('radio', { name: 'متابعة' }).check()
    assert.equal(await form.getByRole('combobox', { name: 'نوع الزيارة' }).inputValue(), '', 'the hidden value was cleared')
    await form.getByRole('combobox', { name: 'نوع الزيارة' }).selectOption('follow_up')

    await form.getByLabel('وقت الموعد').fill('10:15')
    await form.getByLabel('ملاحظات', { exact: true }).fill('ن'.repeat(501))
    await form.getByText('501 / 500 حرف').waitFor()
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('الملاحظات أطول من 500 حرف.').waitFor()
    assert.equal(calls.createAppointment, 0, 'nothing is sent over the limit')
    await form.getByLabel('ملاحظات', { exact: true }).fill('ملاحظة اصطناعية')
    await form.getByText('15 / 500 حرف').waitFor()

    const before = server.state.gets
    await form.getByRole('button', { name: 'حجز الموعد' }).evaluate((button) => {
      button.click()
      button.click()
    })
    await page.getByText('حُجز الموعد.').waitFor()
    assert.equal(calls.createAppointment, 1, 'a double click sends one request')
    assert.deepEqual(requestsTo(calls, 'createAppointment')[0].json, {
      patient_id: 12, appointment_type: 'follow_up', appointment_date: target, appointment_time: '10:15', visit_type: 'follow_up', notes: 'ملاحظة اصطناعية',
    })
    await form.getByRole('heading', { name: 'تفاصيل الموعد' }).waitFor()
    await eventually(() => server.state.gets > before, 'the calendar is refreshed')
    await page.keyboard.press('Escape')
    await page.getByRole('table', { name: `مواعيد ${day(target)}` }).getByRole('row', { name: /باسل اختبار/ }).waitFor()
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('booking: an infusion with no visit type; a duplicate is refused on its field in Arabic and every value stays', async () => {
  const server = appointmentServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...server.api } })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('نور')
    await form.getByRole('option', { name: /نور اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByLabel('ملاحظات', { exact: true }).fill('تسريب اصطناعي')
    await form.getByRole('button', { name: 'حجز الموعد' }).click()

    // للمريضة موعد تسريب نشط اليوم: الرفض على حقل التاريخ، والقيم باقية
    await form.getByText('للمريض موعد من النوع نفسه في هذا اليوم.').waitFor()
    assert.equal(await form.getByLabel('تاريخ الموعد').getAttribute('aria-invalid'), 'true')
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'تسريب اصطناعي')
    assert.equal(await form.getByRole('radio', { name: 'تسريب' }).isChecked(), true)
    assert.equal(requestsTo(calls, 'createAppointment')[0].json.visit_type, null)

    await form.getByLabel('تاريخ الموعد').fill(addDays(today, 7))
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await page.getByText('حُجز الموعد.').waitFor()
    assert.equal(server.state.rows.filter((item) => item.patient.id === 15 && item.appointment_type === 'infusion' && ACTIVE.includes(item.status)).length, 2)
    assert.deepEqual(errors.filter((error) => !/422/.test(error)), [])
  } finally {
    await context.close()
  }
})

test('booking with an uncertain outcome: nothing is resent until asked; the check resends the same attempt, so a saved booking is never duplicated', async () => {
  const server = appointmentServer()
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      ...server.api,
      // الحجز يُحفظ ثم ينقطع الاتصال قبل وصول الجواب
      createAppointment: (route, count) => {
        const result = server.api.createAppointment(route)
        return count === 1 ? 'abort' : result
      },
    },
  })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByLabel('تاريخ الموعد').fill(addDays(today, 9))
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    assert.equal(calls.createAppointment, 1, 'nothing resent on its own')
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await page.getByText('تبيّن أن الموعد حُفظ قبل انقطاع الاتصال، ولم يُكرَّر.').waitFor()
    const [first, check] = requestsTo(calls, 'createAppointment')
    assert.equal(check.headers['idempotency-key'], first.headers['idempotency-key'], 'the same attempt')
    assert.deepEqual(check.json, first.json)
    assert.equal(server.state.rows.filter((item) => item.patient.id === 14 && item.appointment_type === 'infusion').length, 1)
  } finally {
    await context.close()
  }

  // لم يُحفظ فعلاً: يقال ذلك بعد التحقق، والقيم باقية، والحفظ ممكن مجدداً
  const again = appointmentServer()
  const second = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...again.api, createAppointment: (route, count) => (count === 1 ? 'abort' : again.api.createAppointment(route)) } })
  try {
    await second.page.goto(`${base}/appointments`)
    await second.page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(second.page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    assert.equal(await form.getByRole('radio', { name: 'تسريب' }).isChecked(), true)
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await second.page.getByText('لم يكن الحجز قد وصل إلى الخادم، وحُجز الآن مرة واحدة.').waitFor()
    assert.equal(again.state.rows.filter((item) => item.patient.id === 14 && item.appointment_type === 'infusion').length, 1)
    assert.equal(second.calls.createAppointment, 2)
  } finally {
    await second.context.close()
  }
})

test('edit, reschedule and cancel: patient locked, previous and proposed dates with the status reset, cancel by status with confirmation, completed is read-only, 409 when completed meanwhile', async () => {
  const later = addDays(today, 3)
  const server = appointmentServer([...receptionDay(), row(40, { patient: 12, date: later, time: '08:30', notes: 'قديمة' })])
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments?date=${later}`)
    const table = page.getByRole('table', { name: `مواعيد ${day(later)}` })
    const target = table.getByRole('row', { name: /باسل اختبار/ })
    await openMenu(target, page, 'تعديل الموعد')
    const form = drawer(page)
    await form.getByRole('group', { name: 'المريض' }).getByText('لا يتغير').waitFor()
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'قديمة', 'existing values are kept')
    assert.equal(await form.getByLabel('وقت الموعد').inputValue(), '08:30')
    await form.getByLabel('ملاحظات', { exact: true }).fill('معدّلة')
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل الموعد.').waitFor()
    const edit = requestsTo(calls, 'updateAppointment')[0]
    assert.equal(edit.json.patient_id, undefined, 'the patient is never sent on edit')
    assert.deepEqual(Object.keys(edit.json).sort(), ['appointment_date', 'appointment_time', 'appointment_type', 'notes', 'revision', 'visit_type'])

    // إعادة الجدولة من التفاصيل
    await form.getByRole('button', { name: 'إعادة جدولة الموعد' }).click()
    await form.getByText('الموعد الحالي').waitFor()
    const moved = addDays(today, 6)
    await form.getByLabel('التاريخ الجديد').fill(moved)
    await form.getByText(`من ${day(later)} إلى ${day(moved)}. نقل الموعد إلى يوم آخر يعيد حالته إلى «مجدول».`).waitFor()
    await form.getByRole('button', { name: 'نقل الموعد' }).click()
    await page.getByText(`نُقل الموعد إلى ${day(moved)}.`).waitFor()
    assert.equal(server.state.rows.find((item) => item.id === 40).appointment_date, moved)

    // الإلغاء بالحالة وبتأكيد، لا حذف، ببصمة النسخة بعد النقل
    const afterMove = revisionOf(server.state.rows.find((item) => item.id === 40))
    await form.getByRole('button', { name: 'إلغاء الموعد' }).click()
    await form.getByText('يبقى الموعد في السجل بحالة «ملغى»، ولا يُحذف.').waitFor()
    await form.getByRole('button', { name: 'إلغاء الموعد' }).click()
    await page.getByText('أُلغي الموعد.').waitFor()
    assert.deepEqual(requestsTo(calls, 'appointmentStatus').at(-1).json, { status: 'cancelled', revision: afterMove })
    assert.equal(calls.requests.some((request) => request.method === 'DELETE'), false)
    await form.getByRole('button', { name: 'استعادة الموعد' }).waitFor()
    await page.keyboard.press('Escape')

    // الموعد الذي تم بزيارة: لا تعديل ولا تغيير حالة
    await page.goto(`${base}/appointments`)
    const completed = page.getByRole('row', { name: /سلمى اختبار/ }).first()
    await openMenu(completed, page, 'عرض التفاصيل')
    await drawer(page).getByText('تمّ بزيارة مسجّلة.', { exact: false }).waitFor()
    assert.equal(await drawer(page).getByRole('button', { name: 'تعديل الموعد' }).count(), 0)
    await page.keyboard.press('Escape')

    // زيارة أكملت الموعد والنموذج مفتوح: 409، ولا إعادة إرسال
    await openMenu(page.getByRole('row', { name: /رامي اختبار/ }), page, 'تعديل الموعد')
    server.set(4, { status: 'completed', visit_id: 950 })
    await drawer(page).getByLabel('ملاحظات', { exact: true }).fill('بعد الإكمال')
    await drawer(page).getByRole('button', { name: 'حفظ التعديل' }).click()
    await drawer(page).getByText('سُجّلت زيارة أو تسريبة لهذا الموعد', { exact: false }).waitFor()
    assert.equal(await drawer(page).getByRole('button', { name: 'حفظ التعديل' }).count(), 0)
    await drawer(page).getByRole('button', { name: 'إغلاق', exact: true }).last().click()
    await page.getByRole('row', { name: /رامي اختبار/ }).getByText('تم').waitFor()
    assert.deepEqual(errors.filter((error) => !/409/.test(error)), [])
  } finally {
    await context.close()
  }
})

test('unsaved booking: closing the drawer asks inside it, without a second window on top', async () => {
  const server = appointmentServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    await drawer(page).getByLabel('ملاحظات', { exact: true }).click()
    await page.keyboard.type('لم تُحفظ')
    await page.keyboard.press('Escape')
    await drawer(page).getByText('في النموذج قيم لم تُحفظ. إغلاقه يُفقدها.').waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 1, 'no nested modal')
    await drawer(page).getByRole('button', { name: 'متابعة التعديل' }).click()
    assert.equal(await drawer(page).getByLabel('ملاحظات', { exact: true }).inputValue(), 'لم تُحفظ')
    // Escape ثانٍ دون تفاعل بينهما: المتصفح يغلق النافذة قسراً، واللوحة تعود وتسأل
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await drawer(page).getByText('في النموذج قيم لم تُحفظ. إغلاقه يُفقدها.').waitFor()
    assert.equal(await drawer(page).getByLabel('ملاحظات', { exact: true }).inputValue(), 'لم تُحفظ')
    await drawer(page).getByRole('button', { name: 'إغلاق دون حفظ' }).click()
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── C. الاستقبال ───────────── */

test('reception: counts from the whole day, cards and tabs filter, attendance → doctor → back to waiting, missed with confirmation, counts follow every change', async () => {
  const server = appointmentServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('heading', { name: 'استقبال المرضى', level: 1 }).waitFor()
    assert.equal(await page.title(), 'استقبال المرضى | عيادة التصلب المتعدد')
    assert.deepEqual(Object.fromEntries(requestsTo(calls, 'appointments')[0].url.searchParams), {}, 'today as the server defines it')
    await page.getByText(day(today)).first().waitFor()
    const counts = async () => Object.fromEntries(await Promise.all(
      ['إجمالي مواعيد اليوم', 'مجدول', 'في الانتظار', 'عند الطبيب', 'مكتمل', 'لم يحضر', 'ملغى'].map(async (name) => [name, (await card(page, name).innerText()).split('\n').at(-1)]),
    ))
    await eventually(async () => (await counts())['إجمالي مواعيد اليوم'] === '7', 'counts loaded')
    assert.deepEqual(await counts(), { 'إجمالي مواعيد اليوم': '7', مجدول: '2', 'في الانتظار': '1', 'عند الطبيب': '1', مكتمل: '1', 'لم يحضر': '1', ملغى: '1' })
    assert.equal(await queue(page).locator('tbody tr').count(), 7)

    await card(page, 'في الانتظار').click()
    assert.equal(await card(page, 'في الانتظار').getAttribute('aria-pressed'), 'true')
    assert.equal(await queue(page).locator('tbody tr').count(), 1)
    await page.getByRole('group', { name: 'تصفية حسب الحالة' }).getByRole('button', { name: /^الكل/ }).click()

    // رامي: مجدول ← في الانتظار ← عند الطبيب ← في الانتظار
    const rami = queue(page).getByRole('row', { name: /رامي اختبار/ })
    await rami.getByRole('button', { name: 'تسجيل الحضور' }).click()
    await page.getByText('سُجّل الحضور، والمريض في الانتظار.').waitFor()
    await rami.getByRole('button', { name: 'إدخال إلى الطبيب' }).click()
    // عند الطبيب: الإجراء الأساسي للطبيب «بدء زيارة» (رابط لا يغيّر الحالة)، والإعادة إلى الانتظار في «المزيد»
    assert.match(await rami.getByRole('link', { name: 'بدء زيارة' }).getAttribute('href'), /^\/patients\/14\/visits\/new\?appointment=\d+$/)
    await openMenu(rami, page, 'إعادة إلى الانتظار')
    await rami.getByRole('button', { name: 'إدخال إلى الطبيب' }).waitFor()
    assert.deepEqual(requestsTo(calls, 'appointmentStatus').map((request) => request.json.status), ['waiting', 'with_doctor', 'waiting'])
    await eventually(async () => (await counts())['في الانتظار'] === '2' && (await counts()).مجدول === '1', 'counts follow the change')

    // عدم الحضور بتأكيد
    await openMenu(queue(page).getByRole('row', { name: /نور اختبار/ }).last(), page, 'تسجيل عدم الحضور')
    const confirm = page.getByRole('dialog', { name: 'تسجيل عدم الحضور؟' })
    await confirm.getByRole('button', { name: 'تسجيل عدم الحضور' }).click()
    await page.getByText('سُجّل عدم الحضور.').waitFor()
    await eventually(async () => (await counts())['لم يحضر'] === '2', 'missed count updated')

    // لا «إكمال» يدوي في أي قائمة
    await queue(page).getByRole('row', { name: /باسل اختبار/ }).getByRole('button', { name: /^المزيد/ }).click()
    assert.equal(await page.getByRole('menuitem', { name: /تم|مكتمل|إكمال/ }).count(), 0)
    await page.keyboard.press('Escape')
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('reception: a pending status change ignores repeated clicks; future appointments only offer cancel or restore', async () => {
  let release
  const held = new Promise((resolve) => {
    release = resolve
  })
  const future = addDays(today, 2)
  const server = appointmentServer([...receptionDay(), row(50, { patient: 12, date: future, time: '09:00' }), row(51, { patient: 13, date: future, time: '10:00', status: 'cancelled' })])
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      ...server.api,
      appointmentStatus: async (route) => {
        await held
        return server.api.appointmentStatus(route)
      },
    },
  })
  try {
    await page.goto(`${base}/reception`)
    const button = queue(page).getByRole('row', { name: /رامي اختبار/ }).getByRole('button', { name: 'تسجيل الحضور' })
    await button.evaluate((element) => {
      element.click()
      element.click()
    })
    await eventually(() => calls.appointmentStatus === 1, 'one request sent')
    assert.equal(await button.isDisabled(), true, 'disabled while pending')
    release()
    await page.getByText('سُجّل الحضور، والمريض في الانتظار.').waitFor()
    assert.equal(calls.appointmentStatus, 1)

    await page.goto(`${base}/appointments?date=${future}`)
    const scheduled = page.getByRole('row', { name: /باسل اختبار/ })
    assert.equal(await scheduled.getByRole('button', { name: 'تسجيل الحضور' }).count(), 0)
    await scheduled.getByRole('button', { name: /^المزيد/ }).click()
    const items = (await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim())
    assert.deepEqual(items, ['عرض التفاصيل', 'تعديل الموعد', 'إعادة جدولة الموعد', 'إلغاء الموعد', 'فتح ملف المريض'])
    await page.keyboard.press('Escape')
    await page.getByRole('row', { name: /هالة اختبار/ }).getByRole('button', { name: 'استعادة الموعد' }).click()
    await page.getByText('أُعيد الموعد إلى «مجدول».').waitFor()
  } finally {
    await context.close()
  }
})

test('walk-in: an existing appointment today gets the attendance; otherwise a booking for today then waiting; a taken type is not offered', async () => {
  const server = appointmentServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...server.api } })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    let form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('button', { name: 'تسجيل الحضور على هذا الموعد' }).click()
    await form.getByText('في الانتظار', { exact: false }).last().waitFor()
    await form.getByRole('button', { name: 'تم', exact: true }).click()
    assert.equal(calls.createAppointment, 0, 'no new appointment when one exists')
    assert.equal(server.state.rows.find((item) => item.id === 4).status, 'waiting')

    // باسل في الانتظار لمتابعة: لا تُعرض إلا التسريب
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('باسل')
    await form.getByRole('option', { name: /باسل اختبار/ }).click()
    await form.getByText('المريض مسجّل الحضور بالفعل.').waitFor()
    assert.deepEqual(await form.getByRole('radiogroup', { name: 'نوع الموعد' }).getByRole('radio').evaluateAll((inputs) => inputs.map((input) => input.value)), ['infusion'])
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByRole('button', { name: 'تم', exact: true }).click()
    const created = requestsTo(calls, 'createAppointment')[0].json
    assert.equal(created.appointment_date, today)
    assert.equal(created.appointment_type, 'infusion')
    assert.equal(server.state.rows.at(-1).status, 'waiting')
    await queue(page).getByRole('row', { name: /باسل اختبار/ }).nth(1).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('walk-in partial failure: the booking is kept and only the attendance is retried; an uncertain booking is checked, never repeated', async () => {
  const server = appointmentServer()
  let failStatus = true
  let salmaTries = 0
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      ...server.api,
      appointmentStatus: (route) => (failStatus ? { status: 500, json: {} } : server.api.appointmentStatus(route)),
      // حجز سلمى الأول: يُحفظ ثم ينقطع الاتصال
      createAppointment: (route) => {
        const result = server.api.createAppointment(route)
        return route.request().postDataJSON().patient_id === 11 && (salmaTries += 1) === 1 ? 'abort' : result
      },
    },
  })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    let form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('هالة')
    await form.getByRole('option', { name: /هالة اختبار/ }).click()
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByText('الموعد محجوز لليوم، وأعد تسجيل الحضور فقط.', { exact: false }).waitFor()
    assert.equal(calls.createAppointment, 1)
    // الإغلاق الآن يُنبّه داخل اللوحة
    await page.keyboard.press('Escape')
    await form.getByText('لم يكتمل تسجيل الحضور.', { exact: false }).waitFor()
    await form.getByRole('button', { name: 'البقاء' }).click()

    failStatus = false
    await form.getByRole('button', { name: 'إعادة تسجيل الحضور' }).click()
    await form.getByRole('button', { name: 'تم', exact: true }).click()
    assert.equal(calls.createAppointment, 1, 'the retry never creates a second appointment')
    const halaToday = server.state.rows.filter((item) => item.patient.id === 13 && item.appointment_type === 'follow_up' && item.appointment_date === today)
    assert.deepEqual(halaToday.map((item) => item.status), ['waiting'])

    // سلمى: الحجز انقطع بعد حفظه، فالتحقق يعيد المحاولة نفسها فيُعاد الموعد نفسه ويُسجّل الحضور عليه
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('سلمى')
    await form.getByRole('option', { name: /سلمى اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
    assert.equal(calls.createAppointment, 3)
    const salma = server.state.rows.filter((item) => item.patient.id === 11 && item.appointment_type === 'infusion' && ACTIVE.includes(item.status))
    assert.deepEqual(salma.map((item) => item.status), ['waiting'], 'exactly one active infusion, now waiting')
  } finally {
    await context.close()
  }
})

test('reception refresh: another workstation\'s change appears on the next 30 s refresh; a failed refresh keeps the data with a warning; no refresh while the tab is hidden', async () => {
  const server = appointmentServer()
  let failing = false
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), ...server.api, appointments: (route) => (failing ? { status: 500, json: {} } : server.api.appointments(route)) },
  })
  try {
    await page.clock.install()
    await page.goto(`${base}/reception`)
    await queue(page).getByRole('row', { name: /رامي اختبار/ }).getByText('مجدول').waitFor()
    const loads = calls.appointments

    // محطة أخرى تسجّل حضور رامي
    server.set(4, { status: 'waiting' })
    await page.clock.runFor(31_000)
    await queue(page).getByRole('row', { name: /رامي اختبار/ }).getByText('في الانتظار').waitFor()
    assert.equal(calls.appointments, loads + 1)

    // فشل التحديث: البيانات باقية مع تحذير، ولا شاشة تحميل
    failing = true
    server.set(4, { status: 'with_doctor' })
    await page.clock.runFor(31_000)
    await page.getByRole('alert').filter({ hasText: 'تعذّر تحديث القائمة' }).waitFor()
    assert.equal(await queue(page).getByRole('row', { name: /رامي اختبار/ }).getByText('في الانتظار').count(), 1, 'the last good data stays')
    assert.equal(await page.getByRole('status', { name: 'جارٍ تحميل مواعيد اليوم' }).count(), 0)

    // التبويب مخفي: لا طلبات
    failing = false
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const hidden = calls.appointments
    await page.clock.runFor(95_000)
    assert.equal(calls.appointments, hidden, 'no requests while hidden')
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await queue(page).getByRole('row', { name: /رامي اختبار/ }).getByText('مع الطبيب').waitFor()
    assert.equal(await page.getByRole('alert').filter({ hasText: 'تعذّر تحديث القائمة' }).count(), 0)
  } finally {
    await context.close()
  }
})

test('reception clinical columns: EDSS 0 shown, missing EDSS and change never shown as 0, several current treatments kept, infusion history labelled as past with server alert labels', async () => {
  const server = appointmentServer()
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/reception`)
    const salma = queue(page).getByRole('row', { name: /سلمى اختبار/ }).first()
    await salma.waitFor()
    assert.match(await salma.innerText(), /0\.0/, 'EDSS zero is a value')
    assert.match(await salma.innerText(), /لا تقييم سابق للمقارنة|0\.0\s*$/m)
    const rami = queue(page).getByRole('row', { name: /رامي اختبار/ })
    assert.match(await rami.innerText(), /لم يُسجَّل/)
    assert.doesNotMatch(await rami.innerText(), /\b0\.0\b/, 'missing EDSS is not zero')
    const basel = queue(page).getByRole('row', { name: /باسل اختبار/ })
    assert.match(await basel.innerText(), /Ocrelizumab \+ Vitamin D/)
    assert.match(await basel.innerText(), /\+0\.5/)
    const hala = queue(page).getByRole('row', { name: /هالة اختبار/ })
    assert.match(await hala.innerText(), /\(0\.0\)/, 'a recorded change of zero is shown as zero')
    assert.match(await hala.innerText(), /آخر تسريبة \(سجل سابق\): 20 حزيران 2026 · الدورة 3 · 1000 mg/)
    await hala.getByText('تسريب قريب بلا CBC حديث').waitFor()
    const stopped = queue(page).getByRole('row', { name: /نور اختبار/ }).last()
    await stopped.getByText('موعد تسريب رغم قرار الإيقاف').waitFor()
    assert.match(await stopped.innerText(), /لا تسريبات سابقة مسجّلة/)

    // التفاصيل: «لا تنبيهات» لا تعني «جاهز»
    await openMenu(queue(page).getByRole('row', { name: /سلمى اختبار/ }).last(), page, 'عرض التفاصيل')
    await drawer(page).getByText('لا تنبيهات مفتوحة لهذا الموعد. هذا لا يعني أن التسريب جاهز.').waitFor()
    await drawer(page).getByText('وليست خطة هذا الموعد', { exact: false }).waitFor()
    assert.equal(await page.getByText(/جاهز للتسريب|الجرعة المقترحة|الجرعة القادمة/).count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── D. ملف المريض ───────────── */

function workspaceApi(server) {
  return {
    ...server.api,
    patient: (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/')[3])
      return { status: 200, json: { data: id === 141 ? patientRecord({ id: 141, code: 'MS-0141', full_name: 'سارة الاصطناعية', national_id: '00099988877' }) : patientRecord() } }
    },
    // الموعد القادم في الرأس من حالة «الخادم» الحالية
    summary: (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/')[3])
      const next = server.state.rows
        .filter((item) => item.patient.id === id && item.appointment_type === 'follow_up' && item.status === 'scheduled' && item.appointment_date >= today)
        .sort((a, b) => a.appointment_date.localeCompare(b.appointment_date))[0]
      return { status: 200, json: { data: summaryOf({ next_follow_up: next ? { date: next.appointment_date, time: next.appointment_time } : null }) } }
    },
  }
}

test('patient workspace: «المواعيد» tab groups the patient\'s appointments, books with the patient locked, the header\'s next appointment updates, no data from another patient', async () => {
  const server = appointmentServer([
    row(60, { patient: 142, date: today, time: '12:00', status: 'waiting' }),
    row(61, { patient: 142, date: addDays(today, -30), status: 'completed' }),
    row(62, { patient: 142, date: addDays(today, -60), status: 'missed' }),
    row(63, { patient: 142, date: addDays(today, 15), type: 'infusion', status: 'cancelled' }),
    row(64, { patient: 141, date: addDays(today, 4) }),
  ])
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...workspaceApi(server) } })
  const cell = (name) => page.locator('dl[aria-label="الملخص السريري"] div').filter({ hasText: name }).locator('dd')
  try {
    await page.goto(`${base}/patients/142/appointments`)
    await page.getByRole('heading', { name: 'مريضة اختبار اصطناعية', level: 1 }).waitFor()
    await page.getByRole('heading', { name: 'المواعيد', level: 2 }).waitFor()
    assert.equal(new URL(lastQuery(calls) ? requestsTo(calls, 'appointments').at(-1).url : '').searchParams.get('patient_id'), '142')
    for (const [group, count] of [['اليوم', 1], ['المواعيد القادمة', 0], ['المواعيد السابقة', 1], ['لم يحضرها', 1], ['الملغاة', 1]]) {
      const section = page.getByRole('region', { name: new RegExp(`^${group}`) })
      assert.match(await section.innerText(), new RegExp(`${group}\\s*${count}`))
    }
    assert.equal(await page.getByText('سارة الاصطناعية').count(), 0)
    // اسم المريض لا يتكرر في كل صف داخل ملفه: التاريخ عنوان الصف
    const past = page.getByRole('region', { name: /^المواعيد السابقة/ })
    assert.equal(await past.getByRole('columnheader', { name: 'المريض' }).count(), 0)
    assert.equal(await past.getByRole('rowheader').first().innerText(), day(addDays(today, -30)))
    await cell('موعد المتابعة القادم').getByText('لا موعد مجدول').waitFor()

    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('group', { name: 'المريض' }).getByText('MS-0142').waitFor()
    assert.equal(await form.getByRole('button', { name: /تغيير المريض/ }).count(), 0, 'the patient is locked')
    const next = addDays(today, 20)
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByLabel('تاريخ الموعد').fill(next)
    await form.getByLabel('وقت الموعد').fill('09:45')
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await page.getByText('حُجز الموعد.').waitFor()
    assert.equal(requestsTo(calls, 'createAppointment')[0].json.patient_id, 142)
    await page.keyboard.press('Escape')
    const [y, m, d] = next.split('-').map(Number)
    await cell('موعد المتابعة القادم').getByText(`${d} ${MONTHS[m - 1]} ${y}`).waitFor()
    assert.match(await page.getByRole('region', { name: /^المواعيد القادمة/ }).innerText(), /المواعيد القادمة\s*1/)

    // مريض آخر: لا تظهر مواعيد الأول لحظة واحدة
    await page.goto(`${base}/patients/141/appointments`)
    await page.getByRole('heading', { name: 'سارة الاصطناعية', level: 1 }).waitFor()
    await page.getByRole('region', { name: /^المواعيد القادمة/ }).waitFor()
    assert.equal(await page.getByText('MS-0142').count(), 0)
    assert.match(await page.getByRole('region', { name: /^المواعيد القادمة/ }).innerText(), /المواعيد القادمة\s*1/)

    // بقية التبويبات تعمل والرجوع يعيد التبويب
    await page.getByRole('navigation', { name: 'أقسام ملف المريض' }).getByRole('link', { name: 'المرفقات' }).click()
    await page.waitForURL(`${base}/patients/141/attachments`)
    await page.goBack()
    await page.waitForURL(`${base}/patients/141/appointments`)
    await page.getByRole('heading', { name: 'المواعيد', level: 2 }).waitFor()
    await assertPrivate(page)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

/* ───────────── E. الصلاحيات والأمان ───────────── */

test('permissions: read-only users see schedules without actions; care.manage users act; no patients.view = no menu items and blocked routes', async () => {
  const server = appointmentServer()
  const viewer = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(VIEWER, { code: 'viewer', name_ar: 'مطّلع', name_en: 'Viewer' }), ...server.api } })
  try {
    await viewer.page.goto(`${base}/reception`)
    await queue(viewer.page).getByRole('row', { name: /رامي اختبار/ }).waitFor()
    assert.equal(await viewer.page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).count(), 0)
    assert.equal(await queue(viewer.page).getByRole('button', { name: /تسجيل الحضور|إدخال إلى الطبيب|إعادة إلى الانتظار/ }).count(), 0)
    await openMenu(queue(viewer.page).getByRole('row', { name: /رامي اختبار/ }), viewer.page, 'عرض التفاصيل')
    await drawer(viewer.page).getByText('العرض فقط: حسابك لا يملك صلاحية إدارة المواعيد.').waitFor()
    await viewer.page.keyboard.press('Escape')
    await viewer.page.goto(`${base}/appointments`)
    await viewer.page.getByRole('heading', { name: 'إدارة المواعيد', level: 1 }).waitFor()
    assert.equal(await viewer.page.getByRole('button', { name: 'حجز موعد جديد' }).count(), 0)
    assert.equal(viewer.calls.createAppointment + viewer.calls.appointmentStatus + viewer.calls.updateAppointment, 0)
  } finally {
    await viewer.context.close()
  }

  const researcher = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(['research.view'], { code: 'researcher', name_ar: 'باحث', name_en: 'Researcher' }), ...server.api } })
  try {
    await researcher.page.goto(`${base}/reception`)
    await researcher.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    await researcher.page.goto(`${base}/appointments`)
    await researcher.page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    const labels = await researcher.page.getByRole('navigation', { name: 'القائمة الرئيسية' }).getByRole('link').allInnerTexts()
    assert.equal(labels.some((label) => /المواعيد|استقبال/.test(label)), false)
    assert.equal(researcher.calls.appointments, 0, 'no appointment data is requested')
  } finally {
    await researcher.context.close()
  }
})

test('server refusals: 403, 404 and 409 on status changes in Arabic with a refresh, a failed load can be retried, an expired session returns to login', async () => {
  const server = appointmentServer()
  let loadFails = true
  let status = 403
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(DOCTOR),
      ...server.api,
      appointments: (route) => (loadFails ? { status: 500, json: { message: 'SQLSTATE[HY000] secret stack' } } : server.api.appointments(route)),
      appointmentStatus: () => ({ status, json: { message: 'Internal detail' } }),
    },
  })
  try {
    await page.goto(`${base}/reception`)
    await page.getByText('تعذّر تحميل مواعيد اليوم.', { exact: false }).waitFor()
    assert.equal(await page.getByText(/SQLSTATE|stack/).count(), 0, 'no technical details')
    loadFails = false
    await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
    const rami = queue(page).getByRole('row', { name: /رامي اختبار/ })
    await rami.waitFor()

    for (const [code, message] of [[403, 'حسابك لا يملك صلاحية إدارة المواعيد.'], [404, 'لم يعد هذا الموعد أو مريضه موجوداً. عُرضت آخر البيانات.'], [409, 'سُجّلت زيارة أو تسريبة لهذا الموعد، فلم يعد قابلاً للتغيير. عُرضت آخر حالة له.']]) {
      status = code
      const before = calls.appointments
      await rami.getByRole('button', { name: 'تسجيل الحضور' }).click()
      await page.getByText(message).waitFor()
      await eventually(() => calls.appointments > before, `refreshed after ${code}`)
    }
    assert.equal(await page.getByText('Internal detail').count(), 0)

    status = 401
    await rami.getByRole('button', { name: 'تسجيل الحضور' }).click()
    await page.waitForURL(/\/login/)
  } finally {
    await context.close()
  }
})

/* ───────────── G. سلامة البيانات بين المرضى والمحطات ───────────── */

test('booking: changing the patient asks first, then clears that patient\'s time, visit type and notes; the date stays; the request carries nothing of the previous patient', async () => {
  const server = appointmentServer()
  const target = addDays(today, 6)
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments?date=${target}`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('باسل')
    await form.getByRole('option', { name: /باسل اختبار/ }).click()
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('combobox', { name: 'نوع الزيارة' }).selectOption('urgent')
    await form.getByLabel('وقت الموعد').fill('10:15')
    await form.getByLabel('ملاحظات', { exact: true }).fill('ملاحظة خاصة بباسل')

    // التراجع يُبقي المريض وقيمه
    await form.getByRole('button', { name: 'تغيير المريض: MS-0012' }).click()
    const ask = form.getByRole('alert').filter({ hasText: 'تغيير المريض يمسح' })
    await ask.waitFor()
    await ask.getByRole('button', { name: 'إبقاء المريض' }).click()
    await form.getByRole('group', { name: 'المريض' }).getByText('MS-0012').waitFor()
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظة خاصة بباسل')

    await form.getByRole('button', { name: 'تغيير المريض: MS-0012' }).click()
    await form.getByRole('alert').filter({ hasText: 'تغيير المريض يمسح' }).getByRole('button', { name: 'تغيير المريض' }).click()
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), '')
    assert.equal(await form.getByLabel('وقت الموعد').inputValue(), '')
    assert.equal(await form.getByRole('combobox', { name: 'نوع الزيارة' }).inputValue(), '')
    assert.equal(await form.getByLabel('تاريخ الموعد').inputValue(), target, 'the chosen calendar day stays')

    await form.getByRole('combobox', { name: 'المريض' }).fill('هالة')
    await form.getByRole('option', { name: /هالة اختبار/ }).click()
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await page.getByText('حُجز الموعد.').waitFor()
    assert.deepEqual(requestsTo(calls, 'createAppointment')[0].json, {
      patient_id: 13, appointment_type: 'follow_up', appointment_date: target, appointment_time: null, visit_type: null, notes: null,
    })

    // بلا قيم خاصة بالمريض: التغيير لا يسأل
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    await drawer(page).getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await drawer(page).getByRole('option', { name: /رامي اختبار/ }).click()
    await drawer(page).getByRole('button', { name: 'تغيير المريض: MS-0014' }).click()
    await drawer(page).getByRole('combobox', { name: 'المريض' }).waitFor()
    assert.equal(await drawer(page).getByText('تغيير المريض يمسح').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('walk-in: changing the patient asks first and clears the visit type, time and notes; the booking sent is only the new patient\'s', async () => {
  const server = appointmentServer()
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...server.api } })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('هالة')
    await form.getByRole('option', { name: /هالة اختبار/ }).click()
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByLabel('نوع الزيارة').selectOption('urgent')
    await form.getByLabel('وقت الموعد (اختياري)').fill('11:45')
    await form.getByLabel('ملاحظات').fill('ملاحظة خاصة بهالة')

    await form.getByRole('button', { name: 'تغيير المريض: MS-0013' }).click()
    await form.getByRole('alert').filter({ hasText: 'تغيير المريض يمسح' }).getByRole('button', { name: 'تغيير المريض' }).click()
    await form.getByRole('combobox', { name: 'المريض' }).fill('سلمى')
    await form.getByRole('option', { name: /سلمى اختبار/ }).click()
    await form.getByRole('radiogroup', { name: 'نوع الموعد' }).waitFor()
    assert.equal(await form.getByRole('radio', { checked: true }).count(), 0, 'no type carried over')
    assert.equal(await form.getByLabel('ملاحظات').inputValue(), '')
    assert.equal(await form.getByLabel('وقت الموعد (اختياري)').inputValue(), '')

    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
    assert.deepEqual(requestsTo(calls, 'createAppointment')[0].json, {
      patient_id: 11, appointment_type: 'infusion', appointment_date: today, appointment_time: null, visit_type: null, notes: null,
    })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('stale edit: a background refresh does not move the open form to the new version; the save is refused (409), the latest is shown, entered values stay, a field changed on both sides needs a choice, untouched fields keep the other station\'s change', async () => {
  const server = appointmentServer()
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.clock.install()
    await page.goto(`${base}/reception`)
    await openMenu(queue(page).getByRole('row', { name: /رامي اختبار/ }), page, 'تعديل الموعد')
    const form = drawer(page)
    const opened = server.state.rows.find((item) => item.id === 4)
    await form.getByLabel('ملاحظات', { exact: true }).fill('ملاحظتي')

    // محطة أخرى تنقل الوقت وتكتب ملاحظة، والقائمة تتحدّث في الخلفية
    server.set(4, { appointment_time: '12:15', notes: 'ملاحظة المحطة الأخرى' })
    const loads = calls.appointments
    await page.clock.runFor(31_000)
    await eventually(() => calls.appointments > loads, 'background refresh ran')
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظتي', 'the refresh does not replace what is being typed')

    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    const review = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    await review.waitFor()
    assert.match(await review.innerText(), /12:15/)
    assert.match(await review.innerText(), /ملاحظة المحطة الأخرى/)
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظتي', 'entered values are kept for review')
    assert.equal(calls.updateAppointment, 1)
    assert.equal(requestsTo(calls, 'updateAppointment')[0].json.revision !== undefined, true)
    assert.equal(server.state.rows.find((item) => item.id === 4).notes, 'ملاحظة المحطة الأخرى', 'nothing was overwritten')
    assert.equal(await form.getByRole('button', { name: 'حفظ التعديل' }).isDisabled(), true, 'no retry before a choice')

    // الملاحظة عدّلتها المحطتان: لا دمج قبل اختيار صريح. الوقت لم يلمسه المستخدم فتبقى قيمة المحطة الأخرى
    const keep = review.getByRole('button', { name: 'إبقاء تعديلاتي على آخر نسخة' })
    assert.equal(await keep.isDisabled(), true)
    await review.getByRole('radiogroup', { name: 'الملاحظات' }).getByRole('radio', { name: /^تعديلي/ }).check()
    await keep.click()
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظتي')
    assert.equal(await form.getByLabel('وقت الموعد').inputValue(), '12:15')
    assert.equal(calls.updateAppointment, 1, 'nothing resent before an explicit save')
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل الموعد.').waitFor()
    const resent = requestsTo(calls, 'updateAppointment')[1].json
    assert.notEqual(resent.revision, requestsTo(calls, 'updateAppointment')[0].json.revision)
    assert.equal(resent.appointment_time, '12:15', 'the time the user did not touch keeps the other station\'s change')
    assert.equal(server.state.rows.find((item) => item.id === 4).notes, 'ملاحظتي')
    assert.notEqual(opened, undefined)
  } finally {
    await context.close()
  }
})

test('stale edit: «use the latest» replaces the form with the saved version; a cancellation by another user is shown as such', async () => {
  const later = addDays(today, 4)
  const server = appointmentServer([...receptionDay(), row(70, { patient: 12, date: later, time: '08:00' })])
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    await page.goto(`${base}/appointments?date=${later}`)
    await openMenu(page.getByRole('row', { name: /باسل اختبار/ }), page, 'إعادة جدولة الموعد')
    const form = drawer(page)
    await form.getByLabel('التاريخ الجديد').fill(addDays(later, 2))
    server.set(70, { status: 'cancelled', notes: 'ألغاه الاستقبال' })
    await form.getByRole('button', { name: 'نقل الموعد' }).click()
    const review = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    await review.getByText('ملغى').waitFor()
    assert.equal(server.state.rows.find((item) => item.id === 70).appointment_date, later, 'the move was not written')
    await review.getByRole('button', { name: 'اعتماد آخر نسخة' }).click()
    assert.equal(await form.getByLabel('التاريخ الجديد').inputValue(), later)
    assert.equal(calls.updateAppointment, 1)
  } finally {
    await context.close()
  }
})

test('reception: acting on an outdated status is refused, the latest state is shown, and nothing is retried automatically', async () => {
  const server = appointmentServer()
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...server.api } })
  try {
    await page.goto(`${base}/reception`)
    const rami = queue(page).getByRole('row', { name: /رامي اختبار/ })
    await rami.getByRole('button', { name: 'تسجيل الحضور' }).waitFor()
    // الطبيب سجّل غيابه من محطته، والشاشة لم تتحدّث بعد
    server.set(4, { status: 'missed' })
    await rami.getByRole('button', { name: 'تسجيل الحضور' }).click()
    await page.getByText('تغيّر هذا الموعد من محطة أخرى بعد أن عرضته', { exact: false }).waitFor()
    await rami.getByText('لم يحضر').waitFor()
    assert.equal(calls.appointmentStatus, 1)
    assert.equal(server.state.rows.find((item) => item.id === 4).status, 'missed')
  } finally {
    await context.close()
  }
})

test('uncertain booking: the same attempt (key and original values) is resent only on request; a replay is confirmed as this booking; editing and switching patient wait for it', async () => {
  const server = appointmentServer()
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(DOCTOR), ...server.api, createAppointment: (route, count) => {
      const result = server.api.createAppointment(route)
      return count === 1 ? 'abort' : result
    } },
  })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByLabel('تاريخ الموعد').fill(addDays(today, 9))
    await form.getByLabel('ملاحظات', { exact: true }).fill('المحاولة الأصلية')
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    assert.equal(calls.createAppointment, 1, 'nothing is resent by itself')
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).isDisabled(), true, 'values are frozen while the attempt is unresolved')
    assert.equal(await form.getByRole('button', { name: /تغيير المريض/ }).isDisabled(), true)

    await form.getByRole('button', { name: 'التحقق من الحجز' }).evaluate((button) => {
      button.click()
      button.click()
    })
    await page.getByText('تبيّن أن الموعد حُفظ قبل انقطاع الاتصال، ولم يُكرَّر.').waitFor()
    assert.equal(calls.createAppointment, 2, 'one verification request')
    const [first, second] = requestsTo(calls, 'createAppointment')
    assert.equal(first.headers['idempotency-key'], second.headers['idempotency-key'])
    assert.match(first.headers['idempotency-key'], /^[A-Za-z0-9_-]{16,100}$/)
    assert.deepEqual(second.json, first.json, 'the original request, not the current form')
    assert.equal(server.state.rows.filter((item) => item.patient.id === 14 && item.appointment_type === 'infusion').length, 1)
  } finally {
    await context.close()
  }
})

test('uncertain booking: another user\'s appointment for the same day and type is never reported as this booking; abandoning the attempt frees the form', async () => {
  const server = appointmentServer()
  const day = addDays(today, 9)
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    // الطلب الأول لا يصل أبداً، ثم تحجز محطة أخرى الموعد نفسه بتفاصيل أخرى
    api: { user: signedIn(DOCTOR), ...server.api, createAppointment: (route, count) => (count === 1 ? 'abort' : server.api.createAppointment(route)) },
  })
  try {
    await page.goto(`${base}/appointments`)
    await page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByLabel('تاريخ الموعد').fill(day)
    await form.getByLabel('ملاحظات', { exact: true }).fill('حجزي')
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    server.state.rows.push(row(90, { patient: 14, date: day, type: 'infusion', time: '13:00', notes: 'حجز من الاستقبال' }))

    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    const other = form.getByRole('alert').filter({ hasText: 'لم يُحفظ حجزك' })
    await other.waitFor()
    assert.match(await other.innerText(), /13:00/)
    assert.match(await other.innerText(), /حجز من الاستقبال/)
    assert.equal(await page.getByText(/حُجز الموعد|تبيّن أن الموعد حُفظ/).count(), 0, 'no success claimed')
    assert.equal(server.state.rows.filter((item) => item.patient.id === 14 && item.appointment_type === 'infusion' && item.appointment_date === day).length, 1)

    // نتيجة غير مؤكدة ثم التخلي عن المحاولة: النموذج يعود قابلاً للتعديل، والحجز التالي بمفتاح جديد
    await form.getByLabel('تاريخ الموعد').fill(addDays(day, 1))
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await page.getByText('حُجز الموعد.').waitFor()
    const keys = requestsTo(calls, 'createAppointment').map((request) => request.headers['idempotency-key'])
    assert.equal(keys[0], keys[1])
    assert.notEqual(keys[2], keys[1], 'a new attempt has a new key')
  } finally {
    await context.close()
  }

  const third = appointmentServer()
  const abandon = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...third.api, createAppointment: () => 'abort' } })
  try {
    await abandon.page.goto(`${base}/appointments`)
    await abandon.page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    const form = drawer(abandon.page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('رامي')
    await form.getByRole('option', { name: /رامي اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await form.getByText('تعذّر التحقق', { exact: false }).waitFor()
    await form.getByRole('button', { name: 'التخلي عن هذه المحاولة' }).click()
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).isDisabled(), false)
    assert.equal(await form.getByRole('button', { name: /تغيير المريض/ }).isDisabled(), false)
  } finally {
    await abandon.context.close()
  }
})

test('walk-in uncertain booking: a different appointment found for the patient is offered for review, never attended automatically; a confirmed booking keeps its id and only the attendance is retried', async () => {
  const server = appointmentServer()
  let statusFails = true
  const tries = {}
  const { context, page, calls } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(NURSE),
      ...server.api,
      createAppointment: (route) => {
        const patient = route.request().postDataJSON().patient_id
        tries[patient] = (tries[patient] ?? 0) + 1
        // هالة: الطلب الأول لا يصل. سلمى: الأول يُحفظ ثم ينقطع الاتصال
        if (patient === 13 && tries[13] === 1) return 'abort'
        const result = server.api.createAppointment(route)
        return patient === 11 && tries[11] === 1 ? 'abort' : result
      },
      appointmentStatus: (route) => (statusFails ? { status: 500, json: {} } : server.api.appointmentStatus(route)),
    },
  })
  try {
    await page.goto(`${base}/reception`)
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    let form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('هالة')
    await form.getByRole('option', { name: /هالة اختبار/ }).click()
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    server.state.rows.push(row(91, { patient: 13, time: '15:00', notes: 'حجز من محطة أخرى' }))
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await form.getByRole('alert').filter({ hasText: 'لم يُحفظ حجزك' }).waitFor()
    assert.equal(calls.appointmentStatus, 0, 'no attendance on someone else\'s booking without review')
    // المراجعة الصريحة: الموعد الآخر ظاهر في مواعيد اليوم بزر حضوره
    await form.getByRole('button', { name: 'تسجيل الحضور على هذا الموعد' }).waitFor()
    await page.keyboard.press('Escape')
    await form.getByText('لم يكتمل تسجيل الحضور.', { exact: false }).waitFor()
    await form.getByRole('alert').filter({ hasText: 'لم يكتمل تسجيل الحضور' }).getByRole('button', { name: 'إغلاق', exact: true }).click()
    await page.locator('dialog[open]').waitFor({ state: 'detached' })

    // سلمى: الحجز حُفظ والجواب انقطع، ثم يفشل تسجيل الحضور، ثم يُعاد الحضور وحده
    await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    form = drawer(page)
    await form.getByRole('combobox', { name: 'المريض' }).fill('سلمى')
    await form.getByRole('option', { name: /سلمى اختبار/ }).click()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
    await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
    await form.getByText('الموعد محجوز لليوم، وأعد تسجيل الحضور فقط.', { exact: false }).waitFor()
    const salma = server.state.rows.filter((item) => item.patient.id === 11 && item.appointment_type === 'infusion' && ACTIVE.includes(item.status))
    assert.equal(salma.length, 1)
    const creates = calls.createAppointment
    statusFails = false
    await form.getByRole('button', { name: 'إعادة تسجيل الحضور' }).evaluate((button) => {
      button.click()
      button.click()
    })
    await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
    assert.equal(calls.createAppointment, creates, 'the booking is not sent again')
    assert.equal(requestsTo(calls, 'appointmentStatus').filter((request) => request.url.pathname.endsWith(`/${salma[0].id}/status`)).length, 2, 'one failed and one repeated attendance, no duplicate')
    assert.equal(server.state.rows.find((item) => item.id === salma[0].id).status, 'waiting')
  } finally {
    await context.close()
  }
})

test('stale edit merge: only the fields the user changed are applied to the latest version; an explicit clearing stays cleared; type and visit type move together; reschedule never writes hidden fields', async () => {
  const later = addDays(today, 4)
  const server = appointmentServer([...receptionDay(), row(70, { patient: 12, date: later, time: '08:00', notes: 'ملاحظة باسل' })])
  server.set(4, { notes: 'ملاحظة قديمة' })
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(DOCTOR), ...server.api } })
  try {
    // أ. المستخدم يمسح الملاحظة ويغيّر نوع الزيارة، والمحطة الأخرى تغيّر الوقت وحده: لا تعارض
    await page.goto(`${base}/reception`)
    await openMenu(queue(page).getByRole('row', { name: /رامي اختبار/ }), page, 'تعديل الموعد')
    let form = drawer(page)
    await form.getByLabel('ملاحظات', { exact: true }).fill('')
    await form.getByLabel('نوع الزيارة').selectOption('urgent')
    server.set(4, { appointment_time: '12:15' })
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    let review = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    await review.getByText('ما عدّلتَه: نوع الموعد، الملاحظات.', { exact: false }).waitFor()
    await review.getByText('ما تغيّر من المحطة الأخرى: الوقت.', { exact: false }).waitFor()
    assert.equal(await review.getByRole('radiogroup').count(), 0, 'no conflict to choose')
    await review.getByRole('button', { name: 'إبقاء تعديلاتي على آخر نسخة' }).click()
    assert.equal(await form.getByLabel('وقت الموعد').inputValue(), '12:15', 'the other station\'s time is kept')
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), '', 'the clearing is kept')
    assert.equal(calls.updateAppointment, 1, 'nothing is sent before an explicit save')
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل الموعد.').waitFor()
    let sent = requestsTo(calls, 'updateAppointment').at(-1).json
    assert.deepEqual([sent.appointment_time, sent.notes, sent.appointment_type, sent.visit_type], ['12:15', null, 'follow_up', 'urgent'])

    // ب. المحطتان غيّرتا النوع: يُعرض التعارض ويُختار صراحة، ونوع الزيارة يتبع نوعه
    await form.getByRole('button', { name: 'تعديل الموعد' }).click()
    await form.getByLabel('نوع الزيارة').selectOption('first')
    server.set(4, { appointment_type: 'infusion', visit_type: null })
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    review = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    const choice = review.getByRole('radiogroup', { name: 'نوع الموعد' })
    await choice.waitFor()
    const keep = review.getByRole('button', { name: 'إبقاء تعديلاتي على آخر نسخة' })
    assert.equal(await keep.isDisabled(), true, 'no merge before a choice for the conflicting field')
    assert.equal(await choice.getByRole('radio', { name: /^تعديلي/ }).isChecked(), false)
    await choice.getByRole('radio', { name: /^المحفوظ الآن/ }).check()
    await keep.click()
    assert.equal(await form.getByRole('radio', { name: 'تسريب' }).isChecked(), true)
    assert.equal(await form.getByLabel('نوع الزيارة').count(), 0)
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await page.getByText('حُفظ تعديل الموعد.').last().waitFor()
    sent = requestsTo(calls, 'updateAppointment').at(-1).json
    assert.deepEqual([sent.appointment_type, sent.visit_type, sent.appointment_time], ['infusion', null, '12:15'])
    await page.keyboard.press('Escape')

    // ج. إعادة الجدولة: المستخدم ينقل التاريخ، والمحطة الأخرى تغيّر الوقت والنوع والملاحظة المخفية
    await page.goto(`${base}/appointments?date=${later}`)
    await openMenu(page.getByRole('row', { name: /باسل اختبار/ }), page, 'إعادة جدولة الموعد')
    form = drawer(page)
    const moved = addDays(later, 2)
    await form.getByLabel('التاريخ الجديد').fill(moved)
    server.set(70, { appointment_time: '13:00', appointment_type: 'infusion', visit_type: null, notes: 'ملاحظة الاستقبال' })
    await form.getByRole('button', { name: 'نقل الموعد' }).click()
    review = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    await review.getByText('ما عدّلتَه: التاريخ.', { exact: false }).waitFor()
    await review.getByRole('button', { name: 'إبقاء تعديلاتي على آخر نسخة' }).click()
    assert.equal(await form.getByLabel('وقت الموعد').inputValue(), '13:00')
    await form.getByRole('button', { name: 'نقل الموعد' }).click()
    await page.getByText(`نُقل الموعد إلى ${day(moved)}.`).waitFor()
    sent = requestsTo(calls, 'updateAppointment').at(-1).json
    assert.deepEqual([sent.appointment_date, sent.appointment_time, sent.appointment_type, sent.visit_type, sent.notes], [moved, '13:00', 'infusion', null, 'ملاحظة الاستقبال'])
  } finally {
    await context.close()
  }
})

test('walk-in replay: an appointment changed by another workstation between the booking and its verification is never attended automatically; only an unchanged booking for today is', async () => {
  const cases = [
    ['waiting', { status: 'waiting' }, 'done'],
    ['with_doctor', { status: 'with_doctor' }, 'done'],
    ['completed by an infusion', { status: 'completed', infusion_id: 777 }, 'اكتمل هذا الموعد بزيارة أو تسريبة مسجّلة'],
    ['cancelled', { status: 'cancelled' }, 'أُلغي هذا الموعد من محطة أخرى بعد حجزه'],
    ['moved to another day', { appointment_date: addDays(today, 1) }, 'نُقل هذا الموعد من محطة أخرى إلى'],
    ['missed', { status: 'missed' }, 'تغيّرت حالة هذا الموعد من محطة أخرى إلى «لم يحضر»'],
    ['unchanged', null, 'arrive'],
  ]
  for (const [name, change, expected] of cases) {
    const server = appointmentServer()
    const { context, page, calls } = await pageFor({
      reducedMotion: 'reduce',
      api: {
        user: signedIn(NURSE),
        ...server.api,
        // الحجز الأول يُحفظ ثم ينقطع الاتصال
        createAppointment: (route, count) => {
          const result = server.api.createAppointment(route)
          return count === 1 ? 'abort' : result
        },
      },
    })
    try {
      await page.goto(`${base}/reception`)
      await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
      const form = drawer(page)
      await form.getByRole('combobox', { name: 'المريض' }).fill('سلمى')
      await form.getByRole('option', { name: /سلمى اختبار/ }).click()
      await form.getByRole('radio', { name: 'تسريب' }).check()
      await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
      await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
      const booked = server.state.rows.at(-1)
      if (change) server.set(booked.id, change)
      const before = { ...server.state.rows.find((item) => item.id === booked.id) }
      await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
      if (expected === 'arrive') {
        await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
        assert.equal(calls.appointmentStatus, 1, `${name}: attendance once`)
        assert.equal(server.state.rows.find((item) => item.id === booked.id).status, 'waiting')
      } else {
        if (expected === 'done') await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
        else await form.getByRole('alert').filter({ hasText: expected }).waitFor()
        assert.equal(calls.appointmentStatus, 0, `${name}: no attendance sent`)
        assert.deepEqual(server.state.rows.find((item) => item.id === booked.id), before, `${name}: the newer state is kept`)
      }
      assert.equal(calls.createAppointment, 2, `${name}: one verification`)
      assert.equal(server.state.rows.filter((item) => item.patient.id === 11 && item.appointment_type === 'infusion').length, 2, `${name}: no second booking (one older cancelled row)`)
    } finally {
      await context.close()
    }
  }
})

test('walk-in replay: a booking still scheduled for today but changed in type, visit type or time is shown for review, never attended; the same booking (time as HH:MM:SS) is attended once', async () => {
  const cases = [
    ['time changed', { appointment_time: '12:30' }, 'متابعة، أولى، 12:30'],
    ['visit type changed', { visit_type: 'urgent' }, 'متابعة، طارئة، 11:00'],
    ['visit type removed', { visit_type: null }, 'متابعة، 11:00'],
    ['time removed', { appointment_time: null }, 'متابعة، أولى، بلا وقت'],
    ['type changed', { appointment_type: 'infusion', visit_type: null }, 'تسريب، 11:00'],
    ['unchanged', { appointment_time: '11:00:00' }, 'arrive'],
  ]
  for (const [name, change, expected] of cases) {
    const server = appointmentServer()
    const { context, page, calls } = await pageFor({
      reducedMotion: 'reduce',
      api: {
        user: signedIn(NURSE),
        ...server.api,
        createAppointment: (route, count) => {
          const result = server.api.createAppointment(route)
          return count === 1 ? 'abort' : result
        },
      },
    })
    try {
      await page.goto(`${base}/reception`)
      await page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
      const form = drawer(page)
      await form.getByRole('combobox', { name: 'المريض' }).fill('سلمى')
      await form.getByRole('option', { name: /سلمى اختبار/ }).click()
      await form.getByRole('radio', { name: 'متابعة' }).check()
      await form.getByLabel('نوع الزيارة').selectOption('first')
      await form.getByLabel('وقت الموعد (اختياري)').fill('11:00')
      await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
      await form.getByText('لم يتأكد الحجز', { exact: false }).waitFor()
      const booked = server.state.rows.at(-1)
      assert.deepEqual(
        [booked.appointment_type, booked.visit_type, booked.appointment_time, booked.status],
        ['follow_up', 'first', '11:00', 'scheduled'],
        `${name}: the frozen attempt was saved`,
      )
      server.set(booked.id, change)
      const before = { ...server.state.rows.find((item) => item.id === booked.id) }
      await form.getByRole('button', { name: 'التحقق من الحجز' }).click()
      if (expected === 'arrive') {
        await form.getByRole('button', { name: 'تم', exact: true }).waitFor()
        assert.equal(calls.appointmentStatus, 1, `${name}: attendance once`)
        assert.equal(server.state.rows.find((item) => item.id === booked.id).status, 'waiting')
      } else {
        await form.getByRole('alert').filter({ hasText: `تغيّر هذا الموعد من محطة أخرى بعد حجزه، وصار: ${expected}.` }).waitFor()
        assert.equal(calls.appointmentStatus, 0, `${name}: no attendance sent`)
        assert.deepEqual(server.state.rows.find((item) => item.id === booked.id), before, `${name}: the current booking is kept`)
      }
      assert.equal(calls.createAppointment, 2, `${name}: one verification, no second booking`)
    } finally {
      await context.close()
    }
  }
})

test('status confirmation: the revision is frozen when it opens; a change seen by the 30 s refresh invalidates it, a change not yet seen is refused (409); the newer status is kept', async () => {
  const server = appointmentServer()
  const { context, page, calls } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn(NURSE), ...server.api } })
  try {
    await page.clock.install()
    await page.goto(`${base}/reception`)

    // أ. القائمة تتحدّث والتأكيد مفتوح: لا تأكيد على النسخة الجديدة
    await openMenu(queue(page).getByRole('row', { name: /رامي اختبار/ }), page, 'إلغاء الموعد')
    const dialog = page.getByRole('dialog', { name: 'إلغاء الموعد؟' })
    await dialog.waitFor()
    server.set(4, { status: 'waiting' })
    const loads = calls.appointments
    await page.clock.runFor(31_000)
    await eventually(() => calls.appointments > loads, 'background refresh ran')
    await dialog.getByText('تغيّر هذا الموعد من محطة أخرى بعد فتح هذا التأكيد، وحالته الآن «في الانتظار».', { exact: false }).waitFor()
    const confirm = dialog.getByRole('button', { name: 'إلغاء الموعد' })
    assert.equal(await confirm.isDisabled(), true)
    await confirm.evaluate((button) => button.click())
    assert.equal(calls.appointmentStatus, 0, 'nothing is sent')
    assert.equal(server.state.rows.find((item) => item.id === 4).status, 'waiting')
    await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click()

    // ب. التغيير لم يصل بعد إلى القائمة: التأكيد يرسل بصمة ما أُكّد عليه، فيرفضه الخادم
    const infusion = queue(page).getByRole('row', { name: /نور اختبار/ }).filter({ hasText: 'تسريب' })
    const original = revisionOf(server.state.rows.find((item) => item.id === 7))
    await openMenu(infusion, page, 'إلغاء الموعد')
    await dialog.waitFor()
    server.set(7, { status: 'waiting' })
    await dialog.getByRole('button', { name: 'إلغاء الموعد' }).click()
    await page.getByText('تغيّر هذا الموعد من محطة أخرى بعد أن عرضته', { exact: false }).first().waitFor()
    assert.deepEqual(requestsTo(calls, 'appointmentStatus').at(-1).json, { status: 'cancelled', revision: original })
    assert.equal(server.state.rows.find((item) => item.id === 7).status, 'waiting', 'the newer status is preserved')

    // ج. التفاصيل: التأكيد داخل اللوحة يُبطَل كذلك حين يصل التحديث
    await openMenu(queue(page).getByRole('row', { name: /رامي اختبار/ }), page, 'عرض التفاصيل')
    const panel = drawer(page)
    await panel.getByRole('group', { name: 'إجراءات الموعد' }).getByRole('button', { name: 'إلغاء الموعد' }).click()
    const inline = panel.getByRole('alert').filter({ hasText: 'إلغاء الموعد؟' })
    await inline.waitFor()
    server.set(4, { status: 'with_doctor' })
    const again = calls.appointments
    await page.clock.runFor(31_000)
    await eventually(() => calls.appointments > again, 'background refresh ran')
    await inline.getByText('حالته الآن «مع الطبيب»', { exact: false }).waitFor()
    assert.equal(await inline.getByRole('button', { name: 'إلغاء الموعد' }).isDisabled(), true)
    const sentBefore = calls.appointmentStatus
    await inline.getByRole('button', { name: 'إلغاء الموعد' }).evaluate((button) => button.click())
    assert.equal(calls.appointmentStatus, sentBefore)
    assert.equal(server.state.rows.find((item) => item.id === 4).status, 'with_doctor', 'the newer status is preserved')
  } finally {
    await context.close()
  }
})

/* ───────────── F. خادم Laravel المحلي (اختياري) ───────────── */

// PATIENT_LIVE_TEST=1 مع TEST_NURSE_EMAIL/TEST_NURSE_PASSWORD (الاستقبال) وTEST_EMAIL/TEST_PASSWORD (طبيب) لحسابات تطوير اصطناعية،
// والخادم خلف وكيل Vite (/api) على قاعدة معزولة. كل خطوة يُتحقق منها بطلب GET جديد من الخادم.
test('live local Laravel: reception and doctor sessions on a synthetic patient; booking, duplicate refused, attendance, doctor, walk-in, workspace reschedule and cancel, each verified by a fresh GET', { skip: process.env.PATIENT_LIVE_TEST !== '1' }, async () => {
  const accounts = [
    [process.env.TEST_NURSE_EMAIL, process.env.TEST_NURSE_PASSWORD],
    [process.env.TEST_EMAIL, process.env.TEST_PASSWORD],
  ]
  assert.ok(accounts.flat().every(Boolean), 'Set TEST_NURSE_EMAIL/TEST_NURSE_PASSWORD and TEST_EMAIL/TEST_PASSWORD for local synthetic accounts')
  const sessions = []
  const consoleLines = []
  for (const [email, password] of accounts) {
    const context = await getBrowser().newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.on('console', (message) => consoleLines.push(message.text()))
    await page.goto(`${base}/login`)
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(email)
    await page.getByLabel('كلمة المرور', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'دخول', exact: true }).click()
    await page.waitForURL(`${base}/dashboard`)
    const api = async (method, url, data, extra = {}) => {
      const xsrf = decodeURIComponent((await context.cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? '')
      const response = await page.request.fetch(`${base}/api${url}`, { method, data, headers: { Accept: 'application/json', Origin: base, Referer: `${base}/`, 'X-XSRF-TOKEN': xsrf, ...extra } })
      return { status: response.status(), headers: response.headers(), body: response.status() === 204 ? null : await response.json() }
    }
    sessions.push({ context, page, api })
  }
  const [reception, doctor] = sessions
  const serial = String(Date.now()).slice(-8)
  const nationalId = `09${serial}`
  const name = `مريضة مواعيد ${serial.replace(/\d/g, (d) => 'أبتثجحخدذر'[d])}`
  const fresh = async (query) => {
    const response = await doctor.api('GET', `/appointments?${new URLSearchParams(query)}`)
    assert.equal(response.status, 200)
    return response.body.data
  }
  const pick = async (form) => {
    await form.getByRole('combobox', { name: 'المريض' }).fill(name.slice(-8))
    await form.getByRole('option', { name: new RegExp(name) }).click()
  }
  try {
    const created = await doctor.api('POST', '/patients', {
      national_id: nationalId, full_name: name, sex: 'female', hospital_id: 1, registration_date: today, birth_year: 1991,
      diagnosis: { diagnosis: 'ms', phenotype: 'rrms' },
    })
    assert.equal(created.status, 201)
    const id = created.body.data.id
    // EDSS صفر قيمة حقيقية، ولا تغيّر بعد (تقييم واحد)
    assert.equal((await doctor.api('POST', `/patients/${id}/assessments`, { context: 'baseline', assessment_date: today, edss: 0 })).status, 201)

    // 1. الاستقبال يحجز متابعة لليوم من صفحة المواعيد
    await reception.page.goto(`${base}/appointments`)
    await reception.page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    let form = drawer(reception.page)
    await pick(form)
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('combobox', { name: 'نوع الزيارة' }).selectOption('first')
    await form.getByLabel('وقت الموعد').fill('10:00')
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await reception.page.getByText('حُجز الموعد.').waitFor()
    let rows = await fresh({ patient_id: id })
    assert.deepEqual(rows.map((item) => [item.appointment_type, item.visit_type, item.appointment_date, item.appointment_time, item.status]), [['follow_up', 'first', today, '10:00', 'scheduled']])
    await reception.page.keyboard.press('Escape')
    await reception.page.getByRole('table', { name: `مواعيد ${day(today)}` }).getByRole('row', { name: new RegExp(name) }).waitFor()

    // 2. المكرر يُرفض بالعربية، ويبقى موعد واحد
    await reception.page.getByRole('button', { name: 'حجز موعد جديد' }).click()
    form = drawer(reception.page)
    await pick(form)
    await form.getByRole('radio', { name: 'متابعة' }).check()
    await form.getByRole('button', { name: 'حجز الموعد' }).click()
    await form.getByText('للمريض موعد من النوع نفسه في هذا اليوم.').waitFor()
    assert.equal((await fresh({ patient_id: id })).length, 1)
    await reception.page.keyboard.press('Escape')
    await form.getByRole('button', { name: 'إغلاق دون حفظ' }).click()

    // 3. الاستقبال يسجّل الحضور
    await reception.page.goto(`${base}/reception`)
    let row = queue(reception.page).getByRole('row', { name: new RegExp(name) })
    assert.match(await row.innerText(), /0\.0/, 'EDSS 0 from the server is shown as a value')
    await row.getByRole('button', { name: 'تسجيل الحضور' }).click()
    await reception.page.getByText('سُجّل الحضور، والمريض في الانتظار.').waitFor()
    assert.equal((await fresh({ patient_id: id }))[0].status, 'waiting')

    // 4. جلسة الطبيب تراه في الانتظار وتدخله
    await doctor.page.goto(`${base}/reception`)
    const doctorRow = queue(doctor.page).getByRole('row', { name: new RegExp(name) })
    await doctorRow.getByText('في الانتظار').waitFor()
    await doctorRow.getByRole('button', { name: 'إدخال إلى الطبيب' }).click()
    await doctor.page.getByText('أُدخل المريض إلى الطبيب.').waitFor()
    assert.equal((await fresh({ patient_id: id }))[0].status, 'with_doctor')

    // 5. الاستقبال يحدّث يدوياً فيرى التغيير
    await reception.page.getByRole('button', { name: 'تحديث', exact: true }).click()
    await row.getByText('مع الطبيب').waitFor()

    // 6. حضور دون موعد: التسريب يُحجز لليوم ثم «في الانتظار»
    await reception.page.getByRole('button', { name: 'تسجيل حضور دون موعد مسبق' }).click()
    form = drawer(reception.page)
    await pick(form)
    await form.getByText('المريض مسجّل الحضور بالفعل.').waitFor()
    await form.getByRole('radio', { name: 'تسريب' }).check()
    await form.getByRole('button', { name: 'حجز لليوم وتسجيل الحضور' }).click()
    await form.getByRole('button', { name: 'تم', exact: true }).click()
    const infusions = await fresh({ patient_id: id, type: 'infusion' })
    assert.deepEqual(infusions.map((item) => [item.appointment_date, item.status]), [[today, 'waiting']])
    assert.equal((await fresh({ patient_id: id })).length, 2)
    row = queue(reception.page).getByRole('row', { name: new RegExp(name) }).filter({ hasText: 'تسريب' })
    await row.getByText('في الانتظار').waitFor()
    assert.match(await row.innerText(), /لا تسريبات سابقة مسجّلة/)
    // تنبيهات الخادم كما هي، لا يستنتجها الواجهة
    for (const rule of infusions[0].infusion.alerts) {
      await row.getByText({ infusion_stopped: 'موعد تسريب رغم قرار الإيقاف', infusion_labs_missing: 'تسريب قريب بلا CBC حديث' }[rule]).waitFor()
    }

    // 7. الجلستان تحجزان الموعد نفسه في اللحظة نفسها (php -S يعالجهما بالتتابع): يُقبل واحد فقط
    const future = addDays(today, 10)
    const both = await Promise.all([reception, doctor].map((session) => session.api('POST', '/appointments', { patient_id: id, appointment_type: 'follow_up', appointment_date: future })))
    assert.deepEqual(both.map((result) => result.status).sort(), [201, 422])
    assert.equal((await fresh({ patient_id: id, from: future, to: future })).length, 1)

    // 8. تبويب المواعيد عند الطبيب: الموعد القادم في الرأس، ثم إعادة الجدولة والإلغاء
    const short = (iso) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
    const nextCell = doctor.page.locator('dl[aria-label="الملخص السريري"] div').filter({ hasText: 'موعد المتابعة القادم' }).locator('dd')
    await doctor.page.goto(`${base}/patients/${id}/appointments`)
    await nextCell.getByText(short(future)).waitFor()
    await openMenu(doctor.page.getByRole('region', { name: /^المواعيد القادمة/ }), doctor.page, 'إعادة جدولة الموعد')
    const moved = addDays(future, 3)
    await drawer(doctor.page).getByLabel('التاريخ الجديد').fill(moved)
    await drawer(doctor.page).getByRole('button', { name: 'نقل الموعد' }).click()
    await doctor.page.getByText(`نُقل الموعد إلى ${day(moved)}.`).waitFor()
    rows = await fresh({ patient_id: id, from: moved, to: moved })
    assert.deepEqual(rows.map((item) => item.status), ['scheduled'])
    await nextCell.getByText(short(moved)).waitFor()

    await drawer(doctor.page).getByRole('button', { name: 'إلغاء الموعد' }).click()
    await drawer(doctor.page).getByRole('button', { name: 'إلغاء الموعد' }).click()
    await doctor.page.getByText('أُلغي الموعد.').waitFor()
    assert.deepEqual((await fresh({ patient_id: id, from: moved, to: moved })).map((item) => item.status), ['cancelled'])
    assert.equal((await doctor.api('GET', `/patients/${id}/summary`)).body.data.next_follow_up, null)
    await doctor.page.keyboard.press('Escape')
    await nextCell.getByText('لا موعد مجدول').waitFor()

    // 10. محاولة الحجز بمفتاحها: إعادتها تعيد الموعد نفسه ولا تكرّره، والمفتاح لا يُستعمل لطلب آخر
    const third = addDays(today, 20)
    const key = { 'Idempotency-Key': `live-${serial}-booking-attempt` }
    const attempt = { patient_id: id, appointment_type: 'follow_up', appointment_date: third, appointment_time: '09:00' }
    const booked = await reception.api('POST', '/appointments', attempt, key)
    const replay = await reception.api('POST', '/appointments', attempt, key)
    assert.deepEqual([booked.status, replay.status, replay.headers['idempotent-replayed'], replay.body.data.id], [201, 201, 'true', booked.body.data.id])
    const misuse = await reception.api('POST', '/appointments', { ...attempt, appointment_time: '09:30' }, key)
    assert.deepEqual([misuse.status, Object.keys(misuse.body.errors)], [422, ['idempotency_key']])
    assert.deepEqual((await fresh({ patient_id: id, from: third, to: third })).map((item) => item.appointment_time), ['09:00'])

    // 11. جلستان على الموعد نفسه: الطبيب يفتح التعديل، والاستقبال يغيّره قبل أن يحفظ الطبيب
    const opened = booked.body.data
    await doctor.page.goto(`${base}/appointments?date=${third}`)
    await openMenu(doctor.page.getByRole('table', { name: `مواعيد ${day(third)}` }).getByRole('row', { name: new RegExp(name) }), doctor.page, 'تعديل الموعد')
    form = drawer(doctor.page)
    await form.getByLabel('ملاحظات', { exact: true }).fill('ملاحظة الطبيب')
    const other = await reception.api('PUT', `/appointments/${opened.id}`, { appointment_type: 'follow_up', appointment_date: third, appointment_time: '11:00', visit_type: null, notes: 'ملاحظة الاستقبال', revision: opened.revision })
    assert.equal(other.status, 200)
    const staleStatus = await doctor.api('PUT', `/appointments/${opened.id}/status`, { status: 'cancelled', revision: opened.revision })
    assert.deepEqual([staleStatus.status, staleStatus.body.reason], [409, 'appointment_changed'])
    const byHand = await doctor.api('PUT', `/appointments/${opened.id}/status`, { status: 'completed', revision: other.body.data.revision })
    assert.deepEqual([byHand.status, Object.keys(byHand.body.errors)], [422, ['status']])
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    const latestShown = form.getByRole('region', { name: 'آخر نسخة محفوظة' })
    await latestShown.getByRole('definition').filter({ hasText: 'ملاحظة الاستقبال' }).waitFor()
    await latestShown.getByRole('radiogroup', { name: 'الملاحظات' }).getByRole('radio', { name: 'المحفوظ الآن: ملاحظة الاستقبال' }).waitFor()
    let kept = (await fresh({ patient_id: id, from: third, to: third }))[0]
    assert.deepEqual([kept.appointment_time, kept.notes, kept.status], ['11:00', 'ملاحظة الاستقبال', 'scheduled'], 'the other session\'s change is not overwritten')
    assert.equal(await form.getByLabel('ملاحظات', { exact: true }).inputValue(), 'ملاحظة الطبيب', 'the doctor\'s values stay')
    // الملاحظة عدّلتها الجلستان: الطبيب يختار ملاحظته صراحة، والوقت الذي لم يلمسه يبقى كما غيّره الاستقبال
    await form.getByRole('radiogroup', { name: 'الملاحظات' }).getByRole('radio', { name: /^تعديلي/ }).check()
    await form.getByRole('button', { name: 'إبقاء تعديلاتي على آخر نسخة' }).click()
    await form.getByRole('button', { name: 'حفظ التعديل' }).click()
    await doctor.page.getByText('حُفظ تعديل الموعد.').waitFor()
    kept = (await fresh({ patient_id: id, from: third, to: third }))[0]
    assert.deepEqual([kept.appointment_time, kept.notes], ['11:00', 'ملاحظة الطبيب'])
    await doctor.page.keyboard.press('Escape')

    // 9. الخصوصية: لا تخزين، ولا اسم أو رقم وطني في الروابط أو السجل
    for (const session of sessions) {
      await assertPrivate(session.page)
      assert.equal(session.page.url().includes(nationalId), false)
    }
    assert.equal(consoleLines.some((line) => line.includes(nationalId) || line.includes(name)), false)
  } finally {
    for (const session of sessions) await session.context.close()
  }
})
