// اختبارات هيكل لوحة التحكم: القائمة حسب الصلاحيات، والبطاقات، والحالات (تحميل/خطأ/فراغ)، والجوال.
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base, pageFor, signedIn } from './helpers.mjs'

const nav = (page) => page.getByRole('navigation', { name: 'القائمة الرئيسية' })
const tile = (page, name) => page.getByRole('region', { name, exact: true })
const navLabels = (page) => nav(page).getByRole('link').allInnerTexts()

test('doctor: permission-aware sidebar, KPI tiles, today table and alerts from the API', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce', api: { user: signedIn() } })
  try {
    await page.goto(`${base}/dashboard`)
    await page.getByRole('heading', { name: 'مرحباً، مستخدم الاختبار' }).waitFor()
    assert.equal(await page.title(), 'لوحة التحكم | عيادة التصلب المتعدد')

    assert.deepEqual(await navLabels(page), [
      'لوحة التحكم',
      'استقبال المرضى',
      'المواعيد',
      'تنبيهات السلامة',
      'المرضى',
      'العلاج والتسريبات',
      'الرنين والتحاليل',
      'التقارير',
    ])
    assert.equal(await nav(page).getByRole('link', { name: 'لوحة التحكم' }).getAttribute('aria-current'), 'page')

    await tile(page, 'المرضى المسجّلون').getByText('142', { exact: true }).waitFor()
    await tile(page, 'مواعيد اليوم').getByText('4', { exact: true }).waitFor()
    await tile(page, 'مواعيد اليوم').getByText('1 تمّت · 3 متبقية').waitFor()
    await tile(page, 'في الانتظار الآن').getByText('1 مع الطبيب').waitFor()
    await tile(page, 'تنبيهات مفتوحة').getByText('14', { exact: true }).waitFor()
    await tile(page, 'تنبيهات مفتوحة').getByText('1 حرِجة · 3 غير مقروءة').waitFor()
    assert.equal(calls.requests.find((r) => r.name === 'patients').url.searchParams.get('per_page'), '1')

    // الجدول: التسميات من /lookups، وEDSS مع اتجاه التغيّر نصاً لا لوناً فقط
    const table = page.getByRole('table', { name: 'جدول مواعيد اليوم' })
    assert.equal(await table.getByRole('row').count(), 5)
    const second = table.getByRole('row', { name: /مريض تجريبي ثانٍ/ })
    await second.getByText('في الانتظار').waitFor()
    await second.getByText('طارئة').waitFor()
    await second.getByText('SPMS', { exact: true }).waitFor()
    assert.match(await second.innerText(), /3\.5/)
    assert.equal(await second.getByText('ارتفاع عن التقييم السابق بمقدار').count(), 1)
    await table.getByRole('row', { name: /مريض تجريبي ثالث/ }).getByText('NMOSD').waitFor()
    await table.getByRole('row', { name: /مريض تجريبي ثالث/ }).getByText('انخفاض عن التقييم السابق بمقدار').waitFor()

    // التنبيهات: الأشد أولاً، وكل قاعدة تفتح قائمتها
    const rules = page.getByRole('region', { name: 'تنبيهات السلامة والمتابعة' }).getByRole('link')
    assert.deepEqual(
      (await rules.allInnerTexts()).map((t) => t.split('\n')[0]),
      ['موعد تسريب رغم قرار الإيقاف', 'MRI متأخر', 'انتكاسة بانتظار التقييم'],
    )
    assert.equal(await rules.first().getAttribute('href'), '/alerts?rule=infusion_stopped')
    assert.equal(await page.getByRole('link', { name: 'التنبيهات: 3 غير مقروءة' }).count(), 1)
    assert.equal(calls.alertsSummary, 1, 'summary is shared between the bell and the panel')

    await page.screenshot({ path: 'test-results/dashboard-desktop-1440.png', fullPage: true })

    await nav(page).getByRole('link', { name: 'التقارير' }).click()
    await page.waitForURL(`${base}/reports`)
    await page.getByRole('heading', { name: 'التقارير', level: 1 }).waitFor()
    await page.getByText('هذه الصفحة قيد البناء').waitFor()
    assert.equal(await page.title(), 'التقارير | عيادة التصلب المتعدد')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('researcher: no clinical requests, quick links only, and clinical pages are blocked', async () => {
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: { user: signedIn(['research.view'], { code: 'researcher', name_ar: 'باحث', name_en: 'Researcher' }) },
  })
  try {
    await page.goto(`${base}/dashboard`)
    await page.getByRole('heading', { name: 'مرحباً، مستخدم الاختبار' }).waitFor()
    assert.deepEqual(await navLabels(page), ['لوحة التحكم', 'البحث العلمي'])
    await page.getByRole('main').getByRole('link', { name: /البحث العلمي/ }).waitFor()
    assert.equal(await page.getByRole('link', { name: /^التنبيهات/ }).count(), 0)
    assert.equal(calls.appointments + calls.alertsSummary + calls.patients, 0)

    await page.goto(`${base}/patients`)
    await page.getByRole('heading', { name: 'لا تملك صلاحية الوصول إلى هذه الصفحة' }).waitFor()
    assert.equal(calls.appointments + calls.alertsSummary + calls.patients, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('loading, error with retry, empty states and an unreadable response', async () => {
  let releaseAppointments
  const appointmentsPending = new Promise((resolve) => {
    releaseAppointments = resolve
  })
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: signedIn(),
      // أول طلب + إعادتان تلقائيتان (queryClient) تفشل كلها، ثم زر «إعادة المحاولة» ينجح
      appointments: async (_route, count) => {
        if (count === 1) await appointmentsPending
        if (count <= 3) return { status: 500, json: { message: 'Server Error', exception: 'PDOException', trace: ['secret-stack-frame'] } }
        return { status: 200, json: { data: [] } }
      },
      alertsSummary: () => ({ status: 200, json: { data: { open: 0, unread: 0, levels: { critical: 0, warning: 0, info: 0 }, rules: [] } } }),
      patients: () => ({ status: 200, json: { unexpected: true } }),
    },
  })
  try {
    await page.goto(`${base}/dashboard`)
    await page.getByRole('status', { name: 'جارٍ تحميل مواعيد اليوم' }).waitFor()
    releaseAppointments()

    const today = page.getByRole('region', { name: 'جدول اليوم' })
    await today.getByRole('alert').filter({ hasText: 'حدث خطأ في الخادم، يرجى المحاولة لاحقاً.' }).waitFor({ timeout: 10_000 })
    assert.equal(calls.appointments, 3)
    await tile(page, 'مواعيد اليوم').getByText('تعذّر التحميل').waitFor()
    await page.screenshot({ path: 'test-results/dashboard-error-states.png', fullPage: true })
    await today.getByRole('button', { name: 'إعادة المحاولة' }).click()
    await today.getByText('لا مواعيد مسجّلة لليوم.').waitFor()
    assert.equal(calls.appointments, 4)
    await page.getByText('لا تنبيهات مفتوحة حالياً.').waitFor()
    assert.equal(await page.getByRole('link', { name: 'التنبيهات', exact: true }).count(), 1)
    await tile(page, 'المرضى المسجّلون').getByText('تعذّر التحميل').waitFor({ timeout: 10_000 })
    assert.doesNotMatch(await page.locator('body').innerText(), /secret-stack-frame|PDOException|Server Error/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('an expired session during dashboard requests returns to /login', async () => {
  let expired = false
  const { context, page } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: (route, count) => (count === 1 ? signedIn()(route) : { status: 401, json: { message: 'Unauthenticated.' } }),
      appointments: () => {
        expired = true
        return { status: 401, json: { message: 'Unauthenticated.' } }
      },
    },
  })
  try {
    await page.goto(`${base}/dashboard`)
    await page.waitForURL(`${base}/login`)
    assert.equal(expired, true)
    await page.getByRole('button', { name: 'دخول', exact: true }).waitFor()
  } finally {
    await context.close()
  }
})

test('mobile: sidebar becomes a modal drawer; no horizontal overflow at any size', async () => {
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [360, 800],
  ]) {
    const { context, page, errors } = await pageFor({ viewport: { width, height }, reducedMotion: 'reduce', api: { user: signedIn() } })
    try {
      await page.goto(`${base}/dashboard`)
      await tile(page, 'مواعيد اليوم').getByText('4', { exact: true }).waitFor()
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      assert.ok(scrollWidth <= width, `${width}x${height} overflow ${scrollWidth}`)
      const menu = page.getByRole('button', { name: 'فتح القائمة' })
      assert.equal(await menu.isVisible(), width < 1024, `${width}: menu button visibility`)
      assert.equal(await nav(page).count(), width >= 1024 ? 1 : 0, `${width}: sidebar visibility`)

      if (width < 1024) {
        await page.screenshot({ path: `test-results/dashboard-${width}x${height}.png` })
        await menu.click()
        const drawer = page.getByRole('dialog', { name: 'القائمة الرئيسية' })
        await drawer.waitFor()
        const box = await drawer.boundingBox()
        assert.ok(Math.abs(box.x + box.width - width) <= 1, 'drawer opens from the right (RTL start)')
        await page.screenshot({ path: `test-results/dashboard-${width}x${height}-menu.png` })
        await page.keyboard.press('Escape')
        await drawer.waitFor({ state: 'hidden' })
        assert.equal(await menu.evaluate((el) => document.activeElement === el), true, 'focus returns to the menu button')

        await menu.click()
        await drawer.getByRole('link', { name: 'المرضى', exact: true }).click()
        await page.waitForURL(`${base}/patients`)
        await drawer.waitFor({ state: 'hidden' })
        await page.getByRole('heading', { name: 'المرضى', level: 1 }).waitFor()
      } else {
        await page.screenshot({ path: `test-results/dashboard-${width}x${height}.png` })
      }
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})
