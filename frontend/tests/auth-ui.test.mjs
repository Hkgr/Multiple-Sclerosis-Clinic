// اختبارات واجهة صفحة الدخول (Playwright + node:test).
// تتطلب خادم Vite محلياً: npm run dev ، ثم: npm run test:ui
// طلبات /api مُحاكاة داخل المتصفح، فلا تحتاج Laravel أو قاعدة بيانات.
// الاختبار الحقيقي اختياري: AUTH_LIVE_TEST=1 مع TEST_EMAIL وTEST_PASSWORD لحساب تطوير محلي.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const base = process.env.TEST_BASE_URL || 'http://localhost:5173'
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) {
  throw new Error('UI tests must target a local server; remote/production targets are forbidden.')
}

const user = {
  id: 7,
  name: 'مستخدم الاختبار',
  email: 'tester@example.test',
  phone: null,
  is_active: true,
  role: { code: 'doctor', name_ar: 'طبيب', name_en: 'Doctor' },
  permissions: ['patients.view', 'clinical.manage'],
}

let browser
before(async () => {
  await mkdir('test-results', { recursive: true })
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
})
after(async () => {
  await browser?.close()
})

/**
 * صفحة معزولة: تمنع أي اتصال خارجي، وتحاكي /api حسب handlers.
 * كل handler يستقبل route ويعيد { status, json, headers } أو 'abort'.
 */
async function pageFor({ api = {}, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })
  const page = await context.newPage()
  const calls = { csrf: 0, login: 0, user: 0, logout: 0, requests: [] }
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text())
  })

  const handlers = {
    csrf: () => ({ status: 204, headers: { 'set-cookie': 'XSRF-TOKEN=test-xsrf; Path=/' } }),
    user: () => ({ status: 401, json: { message: 'Unauthenticated.' } }),
    login: () => ({ status: 200, json: { data: user } }),
    logout: () => ({ status: 204 }),
    ...api,
  }

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()

    const name = { '/api/sanctum/csrf-cookie': 'csrf', '/api/login': 'login', '/api/user': 'user', '/api/logout': 'logout' }[url.pathname]
    if (!name) return route.fulfill({ status: 404, json: {} })
    calls[name]++
    calls.requests.push({ name, method: route.request().method(), headers: route.request().headers(), body: route.request().postData() })
    const result = await handlers[name](route, calls[name])
    if (result === 'abort') return route.abort('failed')
    const { status, json, headers = {} } = result
    return route.fulfill({ status, headers, ...(json === undefined ? { body: '' } : { json }) })
  })
  return { context, page, calls, errors }
}

const emailField = (page) => page.getByLabel('البريد الإلكتروني', { exact: true })
const passwordField = (page) => page.getByLabel('كلمة المرور', { exact: true })
const submitButton = (page) => page.getByRole('button', { name: 'دخول', exact: true })

async function fill(page, email = 'tester@example.test', password = 'example-password') {
  await emailField(page).fill(email)
  await passwordField(page).fill(password)
}

const card = (page) => page.locator('section[aria-labelledby="login-heading"]')

test('desktop geometry, brand, local fonts, validation and keyboard password toggle', async () => {
  const { context, page, errors } = await pageFor({ reducedMotion: 'reduce' })
  try {
    const fontRequests = []
    page.on('request', (request) => {
      if (request.resourceType() === 'font') fontRequests.push(request.url())
    })
    await page.goto(`${base}/login`)
    await card(page).waitFor()
    await page.evaluate(() => document.fonts.ready)

    const geometry = await card(page).evaluate((el) => ({ width: el.getBoundingClientRect().width, radius: getComputedStyle(el).borderRadius }))
    assert.deepEqual(geometry, { width: 440, radius: '26px' })
    assert.equal(await page.locator('svg[aria-label="شعار عيادة التصلب المتعدد"]').count(), 1)
    assert.equal(await page.getByText('عيادة التصلب المتعدد', { exact: true }).count(), 1)
    assert.equal(await page.getByText('نظام إدارة العيادة الإلكتروني', { exact: true }).count(), 1)
    assert.equal(await page.locator('[data-flag="sy"]').count(), 1)
    assert.equal(await page.locator('[data-flag="ae"]').count(), 0)
    assert.equal(await page.locator('[data-flag="sy"]').evaluate((el) => getComputedStyle(el).right), '0px')
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
    assert.equal(await emailField(page).evaluate((el) => getComputedStyle(el).direction), 'ltr')
    assert.equal(await page.evaluate(() => document.fonts.check('14px "IBM Plex Sans Arabic"', 'دخول')), true)
    assert.ok(fontRequests.length > 0 && fontRequests.every((url) => new URL(url).origin === new URL(base).origin))
    assert.match(await page.getByText(`© ${new Date().getFullYear()}`).innerText(), /\d{4}/)
    assert.equal(await page.locator('a, input[type="checkbox"], select').count(), 0)
    await page.screenshot({ path: 'test-results/login-desktop-1440.png' })

    await submitButton(page).click()
    assert.equal(await page.locator('form').getByRole('alert').count(), 2)
    assert.equal(await emailField(page).evaluate((el) => document.activeElement === el), true)
    await emailField(page).fill('not-an-email')
    await page.getByText('صيغة البريد الإلكتروني غير صحيحة.').waitFor()

    await fill(page)
    const toggle = page.getByRole('button', { name: 'إظهار كلمة المرور', exact: true })
    await toggle.focus()
    await toggle.press('Enter')
    assert.equal(await passwordField(page).getAttribute('type'), 'text')
    await page.getByRole('button', { name: 'إخفاء كلمة المرور', exact: true }).press('Space')
    assert.equal(await passwordField(page).getAttribute('type'), 'password')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('Arabic error messages for 400, 401, 403, 422, 429, 500, bad response and network failure', async () => {
  const cases = [
    [400, { message: 'Login is not allowed from this domain.' }, 'خطأ في إعدادات الاتصال بالجلسة.'],
    [401, { message: 'Unauthenticated.' }, 'انتهت الجلسة أو المستخدم غير مسجل الدخول.'],
    [403, { message: 'This action is unauthorized.' }, 'المستخدم لا يمتلك الصلاحية المطلوبة.'],
    [422, { message: 'x', errors: { email: ['These credentials do not match our records.'] } }, 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'],
    [422, { message: 'x', errors: { email: ['حقل البريد غير صالح.'], password: ['كلمة المرور مطلوبة.'] } }, 'تحقق من البيانات المدخلة ثم حاول مجدداً.'],
    [429, { message: 'Too Many Attempts.' }, 'تم تجاوز عدد محاولات تسجيل الدخول، يرجى المحاولة لاحقاً.'],
    [500, { message: 'Server Error', exception: 'PDOException', trace: ['secret-stack-frame'] }, 'حدث خطأ في الخادم، يرجى المحاولة لاحقاً.'],
    [200, { unexpected: true }, 'تعذّرت قراءة استجابة الخادم، يرجى المحاولة لاحقاً.'],
    [0, null, 'تعذر الاتصال بالخادم، تحقق من اتصالك بالشبكة.'],
  ]
  for (const [status, json, message] of cases) {
    const { context, page, errors } = await pageFor({
      reducedMotion: 'reduce',
      api: { login: () => (status ? { status, json } : 'abort') },
    })
    try {
      await page.goto(`${base}/login`)
      await fill(page)
      await passwordField(page).press('Enter')
      await page.getByRole('alert').filter({ hasText: message }).waitFor()
      assert.doesNotMatch(await page.locator('body').innerText(), /secret-stack-frame|PDOException|Server Error/)
      if (status === 422 && json.errors.password) {
        await page.getByText('حقل البريد غير صالح.').waitFor()
        await page.getByText('كلمة المرور مطلوبة.').waitFor()
      }
      if (status === 422 && !json.errors.password) {
        assert.equal(await page.locator('[aria-invalid="true"]').count(), 2)
        assert.equal(await passwordField(page).inputValue(), '')
      }
      assert.equal(await submitButton(page).isEnabled(), true)
      assert.equal(page.url(), `${base}/login`)
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
})

test('419 refreshes the CSRF cookie and retries the login once only', async () => {
  const success = await pageFor({
    reducedMotion: 'reduce',
    api: { login: (_route, count) => (count === 1 ? { status: 419, json: { message: 'CSRF token mismatch.' } } : { status: 200, json: { data: user } }) },
  })
  try {
    await success.page.goto(`${base}/login`)
    await fill(success.page)
    await submitButton(success.page).click()
    await success.page.waitForURL(`${base}/dashboard`)
    assert.equal(success.calls.login, 2)
    assert.equal(success.calls.csrf, 2)
  } finally {
    await success.context.close()
  }

  const failing = await pageFor({ reducedMotion: 'reduce', api: { login: () => ({ status: 419, json: { message: 'CSRF token mismatch.' } }) } })
  try {
    await failing.page.goto(`${base}/login`)
    await fill(failing.page)
    await submitButton(failing.page).click()
    await failing.page.getByRole('alert').filter({ hasText: 'انتهت صلاحية رمز الحماية' }).waitFor()
    assert.equal(failing.calls.login, 2)
  } finally {
    await failing.context.close()
  }
})

test('Sanctum login contract, single submit while loading, session restore and logout', async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  let loggedIn = false
  const { context, page, calls, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      login: async () => {
        await pending
        loggedIn = true
        return { status: 200, json: { data: user } }
      },
      user: () => (loggedIn ? { status: 200, json: { data: user } } : { status: 401, json: { message: 'Unauthenticated.' } }),
      logout: () => {
        loggedIn = false
        return { status: 204 }
      },
    },
  })
  try {
    await page.goto(`${base}/login`)
    await fill(page, '  tester@example.test ', 'example-password')
    await passwordField(page).press('Enter')
    const loading = page.getByRole('button', { name: 'جارٍ تسجيل الدخول...', exact: true })
    await loading.waitFor()
    assert.equal(await loading.isDisabled(), true)
    await passwordField(page).press('Enter')
    await loading.click({ force: true })
    await page.screenshot({ path: 'test-results/login-loading.png' })
    assert.equal(calls.login, 1)

    const login = calls.requests.find((request) => request.name === 'login')
    assert.deepEqual(JSON.parse(login.body), { email: 'tester@example.test', password: 'example-password' })
    assert.equal(login.headers.authorization, undefined)
    assert.equal(login.headers['x-xsrf-token'], 'test-xsrf')
    assert.equal(login.headers.accept, 'application/json')
    assert.ok(calls.requests.findIndex((r) => r.name === 'csrf') < calls.requests.findIndex((r) => r.name === 'login'))

    release()
    await page.waitForURL(`${base}/dashboard`)
    await page.getByRole('heading', { name: `مرحباً، ${user.name}` }).waitFor()
    await page.getByText('طبيب', { exact: true }).waitFor()
    // لا بيانات مصادقة في التخزين المحلي (مفاتيح devframes-* تخص أدوات Vite في التطوير فقط)
    const stored = await page.evaluate(() =>
      [localStorage, sessionStorage].flatMap((store) => Object.keys(store).filter((key) => !key.startsWith('devframes-')).map((key) => `${key}=${store.getItem(key)}`)),
    )
    assert.deepEqual(stored, [])
    assert.doesNotMatch(await page.locator('body').innerText(), /example-password/)

    await page.reload()
    await page.getByRole('heading', { name: `مرحباً، ${user.name}` }).waitFor()

    await page.goto(`${base}/login`)
    await page.waitForURL(`${base}/dashboard`)

    await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).click()
    await page.waitForURL(`${base}/login`)
    assert.equal(calls.logout, 1)
    await page.goto(`${base}/dashboard`)
    await page.waitForURL(`${base}/login`)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('guards: guest is sent to /login without an error, and the form never flashes during session restore', async () => {
  let releaseUser
  const userPending = new Promise((resolve) => {
    releaseUser = resolve
  })
  const { context, page, errors } = await pageFor({
    reducedMotion: 'reduce',
    api: {
      user: async () => {
        await userPending
        return { status: 401, json: { message: 'Unauthenticated.' } }
      },
    },
  })
  try {
    await page.goto(`${base}/dashboard`)
    await page.getByText('جارٍ التحقق من الجلسة…').waitFor()
    assert.equal(await page.locator('form').count(), 0)
    releaseUser()
    await page.waitForURL(`${base}/login`)
    await card(page).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('responsive sizes: centred card, no horizontal overflow, reachable submit', async () => {
  const sizes = [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [360, 800],
  ]
  // صفحة جديدة لكل مقاس: وحدات svh لا تُحدَّث عند تغيير المقاس داخل الصفحة نفسها في المتصفح الآلي
  for (const [width, height] of sizes) {
    const { context, page } = await pageFor({ viewport: { width, height }, reducedMotion: 'reduce' })
    try {
      await page.goto(`${base}/login`)
      await card(page).waitFor()
      await page.evaluate(() => document.fonts.ready)
      const metrics = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight }))
      assert.ok(metrics.scrollWidth <= width, `${width}x${height} overflow ${metrics.scrollWidth}`)
      const box = await card(page).boundingBox()
      assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1, `${width}x${height} not centred horizontally`)
      if (box.height + 48 <= height) {
        assert.ok(Math.abs(box.y + box.height / 2 - height / 2) <= 2, `${width}x${height} not centred vertically: ${JSON.stringify(box)}`)
      } else {
        assert.ok(metrics.scrollHeight > height, `${width}x${height} should scroll`)
      }
      await page.screenshot({ path: `test-results/login-${width}x${height}.png`, fullPage: true })
      await submitButton(page).scrollIntoViewIfNeeded()
      const button = await submitButton(page).boundingBox()
      assert.ok(button.y >= 0 && button.y + button.height <= height)
    } finally {
      await context.close()
    }
  }
})

test('reduced motion stops all animation; touch disables tilt and parallax', async () => {
  const reduced = await pageFor({ reducedMotion: 'reduce' })
  try {
    await reduced.page.goto(`${base}/login`)
    await card(reduced.page).waitFor()
    await reduced.page.waitForTimeout(300)
    const running = await reduced.page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)
    assert.equal(running, 0)
  } finally {
    await reduced.context.close()
  }

  const touch = await pageFor({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference' })
  try {
    await touch.page.goto(`${base}/login`)
    await card(touch.page).waitFor()
    assert.equal(await touch.page.evaluate(() => matchMedia('(pointer: coarse)').matches), true)
    await touch.page.mouse.move(200, 300)
    await touch.page.waitForTimeout(400)
    assert.equal(await card(touch.page).evaluate((el) => getComputedStyle(el.parentElement).transform), 'none')
    await touch.page.screenshot({ path: 'test-results/login-mobile-touch.png' })
  } finally {
    await touch.context.close()
  }
})

test('desktop pointer tilts the card (3D) while the page still animates', async () => {
  const { context, page } = await pageFor({ reducedMotion: 'no-preference' })
  try {
    await page.goto(`${base}/login`)
    await card(page).waitFor()
    await page.waitForTimeout(1000) // دخول البطاقة .9s
    const box = await card(page).boundingBox()
    await page.mouse.move(box.x + box.width - 45, box.y + 100)
    await page.waitForFunction(() => getComputedStyle(document.querySelector('section[aria-labelledby="login-heading"]').parentElement).transform.startsWith('matrix3d'))
    assert.ok(await page.evaluate(() => document.getAnimations().some((a) => a.playState === 'running')))
    await page.screenshot({ path: 'test-results/login-desktop-tilt.png' })
  } finally {
    await context.close()
  }
})

test('launch and brand pages are unchanged and make no API calls', async () => {
  const { context, page, calls, errors } = await pageFor({ reducedMotion: 'reduce' })
  try {
    await page.goto(`${base}/`)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.goto(`${base}/brand`)
    await page.getByRole('heading', { name: 'الهوية البصرية للعيادة' }).waitFor()
    assert.equal(calls.requests.length, 0)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
})

test('live local Laravel login, session restore and logout', { skip: process.env.AUTH_LIVE_TEST !== '1' }, async () => {
  const email = process.env.TEST_EMAIL
  const password = process.env.TEST_PASSWORD
  assert.ok(email && password, 'Set TEST_EMAIL and TEST_PASSWORD for a local development account')
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  try {
    await page.goto(`${base}/login`)
    await fill(page, 'wrong@example.test', 'wrong-password-1')
    await submitButton(page).click()
    await page.getByRole('alert').filter({ hasText: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' }).waitFor()

    await fill(page, email, password)
    const loginResponse = page.waitForResponse((response) => response.url().endsWith('/api/login'))
    await submitButton(page).click()
    assert.equal((await loginResponse).status(), 200)
    await page.waitForURL(`${base}/dashboard`)
    await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).waitFor()
    await page.screenshot({ path: 'test-results/dashboard-live.png' })

    const logoutResponse = page.waitForResponse((response) => response.url().endsWith('/api/logout'))
    await page.getByRole('button', { name: 'تسجيل الخروج', exact: true }).click()
    assert.equal((await logoutResponse).status(), 204)
    await page.waitForURL(`${base}/login`)
    const after = await context.request.get(`${base}/api/user`, { headers: { Accept: 'application/json' } })
    assert.equal(after.status(), 401)
  } finally {
    await context.close()
  }
})
