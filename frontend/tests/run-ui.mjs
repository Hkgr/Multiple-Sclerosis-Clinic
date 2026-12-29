// مشغّل اختبارات الواجهة (node:test + Playwright كما هي): الملفات نفسها، مقسومة بالاسم إلى مرحلتين.
//   mock   الاختبارات بخادم مُحاكى: ملف واحد افتراضياً، وUI_TEST_CONCURRENCY=2 لملفين معاً. كل اختبار بسياق متصفح ومعالجات شبكة خاصة به.
//          القياس بملفين (ذاكرة حرة نحو 1 GB من 16): 1256 ث للمرحلة المُحاكاة وحدها مقابل 1210 ث لكل الاختبارات متتابعة سابقاً،
//          واختباران انتهت مهلتهما في انتظار تحميل الصفحة. فلا يُرفع الافتراضي قبل قياس يثبت الفائدة والاستقرار.
//   live   اختبارات «live …» على Laravel وMariaDB المحليين: واحداً بعد الآخر، لأنها تتشارك الخادم وقاعدة البيانات.
//   all    mock ثم live. كل اختبار يجري مرة واحدة: الاسم إما يطابق ^live أو لا.
//   visits ملف الزيارات وحده (الحي منه بشرط متغيراته كالعادة).
//   visit-history  اختبارات المنطق السريعة (بلا متصفح) ثم ملف سجل الزيارات وتعديلها وحذفها (4C).
//   treatments     منطق العلاجات (بلا متصفح) ثم ملف العلاجات الدوائية وملف Rituximab (5A).
//   infusions      منطق جلسات التسريب (بلا متصفح) ثم ملف جلسات تسريب Rituximab (5B).
//   labs           منطق التحاليل (بلا متصفح) ثم ملف التحاليل المخبرية (5C).
// بلا صيغة متغيرات بيئة خاصة بصدفة معينة: يعمل كما هو على Windows وLinux.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FILES = [
  'tests/auth-ui.test.mjs',
  'tests/dashboard-ui.test.mjs',
  'tests/patient-registration.test.mjs',
  'tests/patients-ui.test.mjs',
  'tests/patients-actions.test.mjs',
  'tests/patient-workspace.test.mjs',
  'tests/appointments.test.mjs',
  'tests/visits.test.mjs',
  'tests/visit-history.test.mjs',
  'tests/treatments.test.mjs',
  'tests/infusions.test.mjs',
  'tests/labs.test.mjs',
]
const LIVE = '^live '
const LIVE_FLAGS = ['AUTH_LIVE_TEST', 'PATIENT_LIVE_TEST']

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const mode = process.argv[2] ?? 'all'
const concurrency = Number(process.env.UI_TEST_CONCURRENCY ?? 1)
if (!Number.isInteger(concurrency) || concurrency < 1) {
  console.error(`UI_TEST_CONCURRENCY must be a positive integer, got "${process.env.UI_TEST_CONCURRENCY}".`)
  process.exit(2)
}
// Chrome المثبت افتراضياً. PLAYWRIGHT_CHANNEL فارغاً = Chromium المرفق مع Playwright
const env = { ...process.env, PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' }

/**
 * التقسيم بالاسم يصح فقط إن كان كل اختبار حي (مشروط بـ *_LIVE_TEST) يبدأ اسمه بـ «live »، والعكس.
 * اختبار حي يجري خطأً مع المُحاكى سيجري بالتوازي على الخادم الحقيقي، فيُرفض التشغيل كله بدل ذلك.
 */
function checkNames() {
  const wrong = []
  for (const file of FILES) {
    readFileSync(path.join(root, file), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (!/^test\(/.test(line)) return
        const named = /^test\(['"`]live /.test(line)
        const gated = /process\.env\.\w*_LIVE_TEST\b/.test(line)
        if (named !== gated) wrong.push(`${file}:${index + 1} ${named ? 'is named live but not gated by *_LIVE_TEST' : 'is gated by *_LIVE_TEST but not named "live …"'}`)
      })
  }
  if (wrong.length > 0) {
    console.error(`Live and mocked tests are split by name; fix these declarations:\n${wrong.join('\n')}`)
    process.exit(2)
  }
}

function run(label, args) {
  const started = Date.now()
  const result = spawnSync(process.execPath, ['--test', ...args], { cwd: root, env, stdio: 'inherit' })
  console.log(`\n[test:ui] ${label}: ${Math.round((Date.now() - started) / 1000)} s, exit ${result.status ?? result.signal}`)
  return result.status ?? 1
}

const phases = {
  mock: () => run(`mock (${concurrency} files at a time)`, [`--test-concurrency=${concurrency}`, `--test-skip-pattern=${LIVE}`, ...FILES]),
  live: () => {
    const missing = LIVE_FLAGS.filter((flag) => process.env[flag] !== '1')
    if (missing.length > 0) console.warn(`[test:ui] ${missing.join(' and ')} not set to 1: the live tests they gate are reported as skipped.`)
    return run('live (sequential)', ['--test-concurrency=1', `--test-name-pattern=${LIVE}`, ...FILES])
  },
}

checkNames()
let status
if (mode === 'all') {
  // المرحلتان تجريان دائماً ليظهر كل فشل، والنتيجة فشل إن فشلت أي منهما
  const mock = phases.mock()
  const live = phases.live()
  status = mock || live
} else if (mode === 'visits') {
  status = run('visits', ['--test-concurrency=1', 'tests/visits.test.mjs'])
} else if (mode === 'visit-history') {
  status = run('visit logic', ['--test-concurrency=1', 'tests/visit-logic.test.mjs']) || run('visit-history', ['--test-concurrency=1', 'tests/visit-history.test.mjs'])
} else if (mode === 'treatments') {
  status = run('treatment logic', ['--test-concurrency=1', 'tests/treatment-logic.test.mjs']) || run('treatments', ['--test-concurrency=1', 'tests/treatments.test.mjs'])
} else if (mode === 'infusions') {
  status = run('infusion logic', ['--test-concurrency=1', 'tests/infusion-logic.test.mjs']) || run('infusions', ['--test-concurrency=1', 'tests/infusions.test.mjs'])
} else if (mode === 'labs') {
  status = run('lab logic', ['--test-concurrency=1', 'tests/lab-logic.test.mjs']) || run('labs', ['--test-concurrency=1', 'tests/labs.test.mjs'])
} else if (phases[mode]) {
  status = phases[mode]()
} else {
  console.error(`Unknown mode "${mode}": use all, mock, live, visits, visit-history, treatments, infusions or labs.`)
  status = 2
}
process.exit(status)
