// منطق التحاليل المخبرية (5C) بلا متصفح ولا خادم: الاستجابة ↔ النموذج ↔ POST/PUT، والتحقق كما في LabPanelRequest وLabValues،
// ومفاتيح أخطاء الخادم، ووحدات الدمج عند التعارض، والتصفية، وآخر النتائج، والمقارنة، والجدول الزمني، والمخطط.
// npm run test:logic. بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  asciiDigits,
  axisFor,
  chartSeries,
  compareLabs,
  emptyLabForm,
  filterLabs,
  formFromUnits,
  formPathForServerKey,
  hiddenLosses,
  labToForm,
  labUnits,
  latestByTest,
  NO_LIST_FILTERS,
  sameDayIndex,
  sectionOf,
  testsInUse,
  timeline,
  toLabPayload,
  validateLab,
} from '../src/features/labs/labValues.ts'
import { applyMerge, planMerge } from '../src/features/visits/visitMerge.ts'

const TODAY = '2026-06-15'
const REV = 'a'.repeat(64)
/** تعريفات كما تعيدها /lookups (lab_tests) */
const TESTS = [
  { code: 'WBC', name_ar: 'الكريات البيض', name_en: 'WBC', unit: '×10³/µL', result_type: 'numeric', sort_order: 1, max: 1000, group: 'blood' },
  { code: 'HB', name_ar: 'الهيموغلوبين', name_en: 'Hemoglobin', unit: 'g/dL', result_type: 'numeric', sort_order: 2, max: 30, group: 'blood' },
  { code: 'ANC', name_ar: 'العدلات', name_en: 'ANC', unit: '×10³/µL', result_type: 'numeric', sort_order: 4, max: 1000, group: 'blood' },
  { code: 'ALC', name_ar: 'اللمفاويات', name_en: 'ALC', unit: '×10³/µL', result_type: 'numeric', sort_order: 5, max: 1000, group: 'blood' },
  { code: 'TSH', name_ar: 'TSH', name_en: 'TSH', unit: 'mIU/L', result_type: 'numeric', sort_order: 15, max: null, group: 'organs' },
  { code: 'HIV', name_ar: 'HIV', name_en: 'HIV', unit: null, result_type: 'qualitative', sort_order: 19, max: null, group: 'infection' },
  { code: 'HBSAG', name_ar: 'HBsAg', name_en: 'HBsAg', unit: null, result_type: 'qualitative', sort_order: 16, max: null, group: 'infection' },
]
const CONTEXT = { today: TODAY, tests: TESTS, contexts: ['pre_treatment', 'infusion', 'routine', 'other'], existing: false }

/** تحليل كامل كما يعيده LabPanelResource، ومعه تحليل محفوظ لا تعرفه القوائم */
const record = (overrides = {}) => ({
  id: 7,
  panel_date: '2026-06-10',
  context: 'pre_treatment',
  treatment_id: 3,
  infusion_id: null,
  recent_infection: false,
  recent_infection_details: null,
  other_tests: 'IgA اصطناعي',
  interpretation: null,
  results: [
    { code: 'WBC', value: 4.125 },
    { code: 'HB', value: 0 },
    { code: 'HBSAG', value: 'negative' },
    { code: 'HIV', value: 'not_done' },
    { code: 'LEGACY', value: 12.5 },
  ],
  revision: REV,
  ...overrides,
})

test('a saved panel round-trips: zero, decimals, not_done, false infection and an unknown saved test are all kept', () => {
  const values = labToForm(record(), TESTS)
  assert.deepEqual(values.results, { WBC: '4.125', HB: '0', HBSAG: 'negative', HIV: 'not_done', LEGACY: '12.5' })
  assert.equal(values.recent_infection, 'false')
  const body = toLabPayload(values, TESTS, { revision: REV, saved: record().results })
  assert.deepEqual(body.results, [
    { code: 'WBC', value: 4.125 },
    { code: 'HB', value: 0 },
    { code: 'HBSAG', value: 'negative' },
    { code: 'HIV', value: 'not_done' },
    { code: 'LEGACY', value: 12.5 },
  ])
  assert.equal(body.recent_infection, false)
  assert.equal(body.treatment_id, 3)
  assert.equal(body.revision, REV)
  // تعديل التفسير وحده لا يغيّر شيئاً آخر في الجسم
  const edited = toLabPayload({ ...values, interpretation: 'تفسير' }, TESTS, { revision: REV, saved: record().results })
  assert.deepEqual({ ...edited, interpretation: null }, { ...body, interpretation: null })
  // كل الحقول حاضرة في PUT (FormRules::optional)
  assert.deepEqual(Object.keys(body).sort(), ['context', 'infusion_id', 'interpretation', 'other_tests', 'panel_date', 'recent_infection', 'recent_infection_details', 'results', 'revision', 'treatment_id'])
})

test('empty results are never sent and Arabic digits and comma decimals become numbers', () => {
  const values = emptyLabForm({ panel_date: TODAY, context: 'routine', results: { WBC: '٥٫٤', HB: '', ALC: '1,25', HIV: '' } })
  assert.deepEqual(toLabPayload(values, TESTS).results, [
    { code: 'WBC', value: 5.4 },
    { code: 'ALC', value: 1.25 },
  ])
  assert.equal(asciiDigits(' ۱۲٫۵ '), '12.5')
})

test('links are sent only in their context and hidden values are listed before they are dropped', () => {
  const values = { ...labToForm(record(), TESTS), context: 'routine', recent_infection: 'false', recent_infection_details: 'نص' }
  const body = toLabPayload(values, TESTS)
  assert.equal(body.treatment_id, null)
  assert.equal(body.recent_infection_details, null)
  assert.deepEqual(hiddenLosses(values), ['recent_infection_details', 'treatment_id'])
  const infusion = toLabPayload(emptyLabForm({ panel_date: TODAY, context: 'infusion', infusion_id: '9', treatment_id: '3', results: { WBC: '1' } }), TESTS)
  assert.deepEqual([infusion.infusion_id, infusion.treatment_id], [9, null])
})

test('validation mirrors the server: date, numbers, decimals, limits, qualitative values and ANC/ALC under WBC', () => {
  const check = (values, existing = false) => validateLab({ ...emptyLabForm({ panel_date: TODAY, context: 'routine' }), ...values }, { ...CONTEXT, existing })
  assert.deepEqual(check({ results: { WBC: '0' } }), {})
  assert.ok(check({ panel_date: '2026-06-16', results: { WBC: '1' } }).panel_date)
  assert.ok(check({ panel_date: '', results: { WBC: '1' } }).panel_date)
  assert.ok(check({ context: '', results: { WBC: '1' } }).context)
  for (const bad of ['-1', 'abc', '1e3', 'NaN', 'Infinity', '1.2.3']) assert.ok(check({ results: { WBC: bad } })['results.WBC'], bad)
  assert.match(check({ results: { WBC: '1.2345' } })['results.WBC'], /ثلاث منازل/)
  assert.match(check({ results: { HB: '120' } })['results.HB'], /g\/dL/)
  assert.deepEqual(check({ results: { TSH: '999999' } }), {}, 'no limit from lookups = no client limit')
  assert.ok(check({ results: { HIV: 'maybe' } })['results.HIV'])
  assert.ok(check({ results: { WBC: '2', ANC: '2.5' } })['results.ANC'])
  assert.deepEqual(check({ results: { WBC: '2', ANC: '2', ALC: '0' } }), {})
  assert.ok(check({ recent_infection: 'true', recent_infection_details: 'x'.repeat(256), results: { WBC: '1' } }).recent_infection_details)
  assert.ok(check({ other_tests: 'x'.repeat(5001) }).other_tests)
})

test('an empty panel is refused like the server: interpretation alone is enough only for an existing panel', () => {
  const base = emptyLabForm({ panel_date: TODAY, context: 'routine' })
  assert.ok(validateLab(base, CONTEXT).results)
  assert.ok(validateLab({ ...base, interpretation: 'تفسير' }, CONTEXT).results)
  assert.equal(validateLab({ ...base, interpretation: 'تفسير' }, { ...CONTEXT, existing: true }).results, undefined)
  assert.equal(validateLab({ ...base, recent_infection: 'false' }, CONTEXT).results, undefined, 'a recorded "no" counts')
  assert.equal(validateLab({ ...base, other_tests: 'نص' }, CONTEXT).results, undefined)
})

test('server keys map to the code actually sent at that position', () => {
  const body = toLabPayload(emptyLabForm({ panel_date: TODAY, context: 'routine', results: { HIV: 'negative', WBC: '5', ALC: '800' } }), TESTS)
  assert.deepEqual(body.results.map((row) => row.code), ['WBC', 'ALC', 'HIV'])
  assert.equal(formPathForServerKey('results.1.value', body), 'results.ALC')
  assert.equal(formPathForServerKey('results.2.code', body), 'results.HIV')
  assert.equal(formPathForServerKey('results', body), 'results')
  assert.equal(formPathForServerKey('infusion_id', body), 'infusion_id')
  assert.equal(formPathForServerKey('idempotency_key', body), null)
  assert.equal(sectionOf('results.TSH', TESTS), 'organs')
  assert.equal(sectionOf('results.LEGACY', TESTS), 'other')
})

test('merge units: each test by code, context with its links, infection with details; same-test edits conflict and emptying counts', () => {
  const base = labToForm(record(), TESTS)
  const mine = { ...base, results: { ...base.results, WBC: '5', HB: '' }, interpretation: 'تفسيري' }
  const theirs = { ...base, results: { ...base.results, WBC: '6', ALC: '1.1' }, context: 'routine', treatment_id: '' }
  const plan = planMerge(labUnits(base), labUnits(mine), labUnits(theirs))
  assert.deepEqual(plan.conflicts, ['result.WBC'])
  assert.deepEqual(plan.fromMine.sort(), ['interpretation', 'result.HB'])
  assert.deepEqual(plan.fromTheirs.sort(), ['link', 'result.ALC'])
  assert.equal(applyMerge(labUnits(mine), labUnits(theirs), plan, {}), null, 'nothing is decided silently')
  const merged = formFromUnits(applyMerge(labUnits(mine), labUnits(theirs), plan, { 'result.WBC': 'theirs' }))
  assert.deepEqual(merged.results, { WBC: '6', HBSAG: 'negative', HIV: 'not_done', LEGACY: '12.5', ALC: '1.1' })
  assert.deepEqual([merged.context, merged.treatment_id, merged.interpretation], ['routine', '', 'تفسيري'])
})

const panels = [
  { id: 1, panel_date: '2026-01-05', context: 'routine', treatment_id: null, infusion_id: null, results: [{ code: 'WBC', value: 5 }, { code: 'HIV', value: 'negative' }] },
  { id: 2, panel_date: '2026-03-01', context: 'infusion', treatment_id: null, infusion_id: 4, results: [{ code: 'WBC', value: 4.2 }] },
  { id: 3, panel_date: '2026-03-01', context: 'routine', treatment_id: null, infusion_id: null, results: [{ code: 'WBC', value: 'not_done' }, { code: 'HB', value: 12 }] },
  { id: 4, panel_date: '2026-05-20', context: 'pre_treatment', treatment_id: 3, infusion_id: null, results: [{ code: 'HIV', value: 'positive' }, { code: 'WBC', value: 0 }] },
]

test('latest cards: the last recorded number and the one before with their own dates; not_done and missing are skipped, zero is a value', () => {
  const [wbc, hb, alc] = latestByTest(panels, ['WBC', 'HB', 'ALC'])
  assert.deepEqual([wbc.latest, wbc.previous], [{ value: 0, date: '2026-05-20', panelId: 4 }, { value: 4.2, date: '2026-03-01', panelId: 2 }])
  assert.deepEqual([wbc.difference, wbc.direction], [-4.2, 'down'])
  assert.deepEqual([hb.latest?.value, hb.previous, hb.difference], [12, null, null])
  assert.deepEqual([alc.latest, alc.previous], [null, null])
})

test('list filters and same-day numbering keep several panels of one day separate', () => {
  assert.deepEqual(filterLabs(panels, { ...NO_LIST_FILTERS, test: 'HB' }).map((row) => row.id), [3])
  assert.deepEqual(filterLabs(panels, { ...NO_LIST_FILTERS, from: '2026-02-01', to: '2026-03-31' }).map((row) => row.id), [2, 3])
  assert.deepEqual(filterLabs(panels, { ...NO_LIST_FILTERS, infusion: '4' }).map((row) => row.id), [2])
  assert.deepEqual(filterLabs(panels, { ...NO_LIST_FILTERS, treatment: '3', context: 'pre_treatment' }).map((row) => row.id), [4])
  const days = sameDayIndex(panels)
  assert.deepEqual([days.get(2), days.get(3), days.get(1)], [{ index: 1, of: 2 }, { index: 2, of: 2 }, undefined])
})

test('timeline: oldest first, group filter, recorded-only, and a test unknown to the lookups still shows', () => {
  const extra = [...panels, { id: 5, panel_date: '2026-06-01', context: 'other', treatment_id: null, infusion_id: null, results: [{ code: 'LEGACY', value: 'نص' }] }]
  const all = timeline(extra, TESTS, { from: '', to: '', group: '', recordedOnly: true })
  assert.deepEqual(all.columns.map((panel) => panel.id), [1, 2, 3, 4, 5])
  assert.deepEqual(all.rows.map((row) => row.def.code), ['WBC', 'HB', 'HBSAG', 'HIV', 'LEGACY'].filter((code) => code !== 'HBSAG'))
  assert.deepEqual(all.rows[0].values, [5, 4.2, 'not_done', 0, undefined])
  const blood = timeline(extra, TESTS, { from: '', to: '', group: 'blood', recordedOnly: false })
  assert.deepEqual(blood.rows.map((row) => row.def.code), ['WBC', 'HB', 'ANC', 'ALC'])
})

test('compare: difference only for two numbers, qualitative change as text, absence is not not_done', () => {
  const rows = compareLabs(panels[0], panels[3], TESTS)
  const wbc = rows.find((row) => row.code === 'WBC')
  const hiv = rows.find((row) => row.code === 'HIV')
  assert.deepEqual([wbc.difference, wbc.changed], [-5, null])
  assert.deepEqual([hiv.difference, hiv.changed], [null, true])
  const partial = compareLabs(panels[2], panels[3], TESTS)
  assert.deepEqual(partial.find((row) => row.code === 'WBC').difference, null, 'not_done is not a number')
  assert.equal(partial.find((row) => row.code === 'HB').second, undefined, 'missing stays missing')
})

test('chart: only recorded numbers in range, real dates, same-day points marked, axis from the values', () => {
  const points = chartSeries(panels, 'WBC', { from: '', to: '' })
  assert.deepEqual(points.map((point) => [point.panelId, point.value]), [[1, 5], [2, 4.2], [4, 0]])
  assert.equal(points[1].sameDay, null, 'the other panel of that day has no WBC value')
  assert.deepEqual(chartSeries(panels, 'WBC', { from: '2026-02-01', to: '' }).map((point) => point.panelId), [2, 4])
  assert.deepEqual(chartSeries(panels, 'ALC', { from: '', to: '' }), [])
  const axis = axisFor([4.2, 5])
  assert.ok(axis.min <= 4.2 && axis.max >= 5 && axis.ticks.length >= 2)
  assert.deepEqual(axisFor([7]).ticks.includes(7) || axisFor([7]).min < 7, true)
})

/* ───────────── قرارات المشفى: إيقاف IgG الكلي، و«لم يُجرَ» لفيتامين D ───────────── */

const HOSPITAL = [
  ...TESTS,
  { code: 'IGG', name_ar: 'IgG الكلي', name_en: 'Immunoglobulin G', unit: 'g/L', result_type: 'numeric', sort_order: 6, max: 150, group: 'blood', retired: true },
  { code: 'VIT_D', name_ar: 'فيتامين D', name_en: 'Vitamin D 25-OH', unit: 'ng/mL', result_type: 'numeric', sort_order: 13, max: 100000, group: 'organs', allows_not_done: true },
  { code: 'VZV_IGG', name_ar: 'أضداد الحماق', name_en: 'VZV IgG', unit: null, result_type: 'qualitative', sort_order: 24, max: null, group: 'infection' },
]
const HCONTEXT = { ...CONTEXT, tests: HOSPITAL }

test('total IgG is retired: a new value is refused, a saved value is resent exactly and kept, it shows only where recorded, VZV_IGG stays open', () => {
  const fresh = emptyLabForm({ panel_date: TODAY, context: 'routine', results: { IGG: '9', VZV_IGG: 'positive' } })
  assert.match(validateLab(fresh, HCONTEXT)['results.IGG'], /أوقفت العيادة/)
  assert.equal(validateLab({ ...fresh, results: { VZV_IGG: 'positive' } }, HCONTEXT)['results.VZV_IGG'], undefined)

  const saved = record({ results: [{ code: 'WBC', value: 5 }, { code: 'IGG', value: 9.5 }] })
  const values = { ...labToForm(saved, HOSPITAL), interpretation: 'تفسير اصطناعي' }
  assert.deepEqual(validateLab(values, { ...HCONTEXT, existing: true, saved: saved.results }), {})
  assert.deepEqual(toLabPayload(values, HOSPITAL, { revision: REV, saved: saved.results }).results, saved.results, 'the historic value is resent unchanged')
  assert.match(validateLab({ ...values, results: { ...values.results, IGG: '10' } }, { ...HCONTEXT, existing: true, saved: saved.results })['results.IGG'], /أوقفت العيادة/)

  assert.deepEqual(testsInUse(HOSPITAL, [record()]).map((test) => test.code).includes('IGG'), false, 'not offered for new entry or filters')
  assert.equal(testsInUse(HOSPITAL, [saved]).some((test) => test.code === 'IGG'), true)
  assert.equal(sectionOf('results.IGG', HOSPITAL), 'blood', 'never moved to other results')
  const rows = (panels) => timeline(panels, HOSPITAL, { from: '', to: '', group: '', recordedOnly: false }).rows.map((row) => row.def.code)
  assert.equal(rows([record()]).includes('IGG'), false)
  assert.equal(rows([saved]).includes('IGG'), true)
})

test('vitamin D: a number, zero, not_done and not recorded stay distinct; not_done is never charted, a number difference or zero', () => {
  const form = (value) => emptyLabForm({ panel_date: TODAY, context: 'routine', results: { VIT_D: value } })
  assert.deepEqual(toLabPayload(form('31.5'), HOSPITAL).results, [{ code: 'VIT_D', value: 31.5 }])
  assert.deepEqual(toLabPayload(form('0'), HOSPITAL).results, [{ code: 'VIT_D', value: 0 }])
  assert.deepEqual(toLabPayload(form('not_done'), HOSPITAL).results, [{ code: 'VIT_D', value: 'not_done' }])
  assert.deepEqual(toLabPayload({ ...form(''), other_tests: 'نص' }, HOSPITAL).results, [], 'not recorded is never sent')
  for (const value of ['31.5', '0', 'not_done']) assert.deepEqual(validateLab(form(value), HCONTEXT), {}, value)
  assert.ok(validateLab({ ...form(''), results: { TSH: 'not_done' } }, HCONTEXT)['results.TSH'], 'only vitamin D takes not_done')

  const saved = record({ results: [{ code: 'VIT_D', value: 'not_done' }] })
  const edited = { ...labToForm(saved, HOSPITAL), interpretation: 'تفسير اصطناعي' }
  assert.deepEqual(toLabPayload(edited, HOSPITAL, { revision: REV, saved: saved.results }).results, [{ code: 'VIT_D', value: 'not_done' }], 'an interpretation-only edit keeps not_done')
  const moves = planMerge(labUnits(labToForm(saved, HOSPITAL)), labUnits({ ...edited, results: { ...edited.results, VIT_D: '20' } }), labUnits(labToForm(saved, HOSPITAL)))
  assert.deepEqual(formFromUnits(applyMerge(labUnits({ ...edited, results: { VIT_D: '20' } }), labUnits(labToForm(saved, HOSPITAL)), moves, {})).results.VIT_D, '20')

  const series = [
    { id: 1, panel_date: '2026-01-01', context: 'routine', treatment_id: null, infusion_id: null, results: [{ code: 'VIT_D', value: 20 }] },
    { id: 2, panel_date: '2026-02-01', context: 'routine', treatment_id: null, infusion_id: null, results: [{ code: 'VIT_D', value: 'not_done' }] },
    { id: 3, panel_date: '2026-03-01', context: 'routine', treatment_id: null, infusion_id: null, results: [{ code: 'VIT_D', value: 0 }] },
  ]
  assert.deepEqual(chartSeries(series, 'VIT_D', { from: '', to: '' }).map((point) => [point.panelId, point.value]), [[1, 20], [3, 0]])
  const compared = compareLabs(series[0], series[1], HOSPITAL).find((row) => row.code === 'VIT_D')
  assert.deepEqual([compared.difference, compared.changed], [null, true])
  assert.deepEqual(latestByTest(series, ['VIT_D'])[0].previous?.value, 20, 'not_done is skipped, zero is the latest')
})
