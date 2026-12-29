// منطق سجل الزيارات والدمج عند التعارض (4C)، بلا متصفح ولا خادم: Node يقرأ ملفات .ts الخالية من الاستيراد مباشرة.
// npm run test:logic
import assert from 'node:assert/strict'
import test from 'node:test'
import { difference, filterVisits, hasFilters, neighbours, newestFirst, NO_FILTERS, olderFirst, signed, visitEdssSummary } from '../src/features/visits/visitHistory.ts'
import { applyMerge, planMerge, sameValue } from '../src/features/visits/visitMerge.ts'

const rows = [
  { id: 1, visit_date: '2026-01-10', visit_type: 'routine', doctor_id: 7, disease_status: 'stable', edss: 3 },
  { id: 2, visit_date: '2026-03-02', visit_type: 'relapse', doctor_id: null, disease_status: null, edss: null },
  { id: 3, visit_date: '2026-03-02', visit_type: 'routine', doctor_id: 8, disease_status: 'active', edss: 0 },
  { id: 4, visit_date: '2026-06-20', visit_type: 'routine', doctor_id: 7, disease_status: 'stable', edss: 4 },
]

test('history is newest first, and the newer record first on the same day', () => {
  assert.deepEqual(
    newestFirst(rows).map((row) => row.id),
    [4, 3, 2, 1],
  )
})

test('filters are inclusive, combine, and treat "none" as an explicit missing value', () => {
  assert.equal(hasFilters(NO_FILTERS), false)
  assert.deepEqual(
    filterVisits(rows, { ...NO_FILTERS, from: '2026-03-02', to: '2026-03-02' }).map((row) => row.id),
    [2, 3],
  )
  assert.deepEqual(
    filterVisits(rows, { ...NO_FILTERS, doctor: 'none' }).map((row) => row.id),
    [2],
  )
  assert.deepEqual(
    filterVisits(rows, { ...NO_FILTERS, doctor: '7', type: 'routine', status: 'stable' }).map((row) => row.id),
    [1, 4],
  )
  assert.deepEqual(
    filterVisits(rows, { ...NO_FILTERS, status: 'none' }).map((row) => row.id),
    [2],
  )
  assert.deepEqual(filterVisits(rows, { ...NO_FILTERS, from: '2027-01-01' }), [])
})

test('a difference needs both values: missing is not zero, and zero is a value', () => {
  assert.equal(difference(3, 4), 1)
  assert.equal(difference(0, 1.5), 1.5)
  assert.equal(difference(4, 0), -4)
  assert.equal(difference(null, 4), null)
  assert.equal(difference(3, undefined), null)
  assert.equal(difference(Number.NaN, 3), null)
  assert.equal(signed(1), '+1.0')
  assert.equal(signed(-0.5), '−0.5')
  assert.equal(signed(0), '0.0')
  assert.equal(signed(2, 0), '+2')
})

test('the EDSS summary uses visits that recorded EDSS, including a zero', () => {
  const summary = visitEdssSummary(rows)
  assert.equal(summary.latest?.id, 4)
  assert.equal(summary.previous?.id, 3)
  assert.equal(summary.change, 4)
  assert.deepEqual(visitEdssSummary([rows[1]]), { latest: null, previous: null, change: null })
  assert.equal(visitEdssSummary([rows[0], rows[1]]).change, null)
})

test('previous and next follow the history order, also within one day', () => {
  assert.deepEqual(
    [neighbours(rows, 3).previous?.id, neighbours(rows, 3).next?.id],
    [2, 4],
  )
  assert.deepEqual(neighbours(rows, 1), { previous: null, next: rows[1] })
  assert.deepEqual(neighbours(rows, 99), { previous: null, next: null })
  assert.deepEqual(
    olderFirst(rows[3], rows[1]).map((row) => row.id),
    [2, 4],
  )
  assert.deepEqual(
    olderFirst(rows[2], rows[1]).map((row) => row.id),
    [2, 3],
  )
})

test('structural comparison ignores key order but not values', () => {
  assert.equal(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }), true)
  assert.equal(sameValue({ a: 0 }, { a: null }), false)
  assert.equal(sameValue([1, 2], [2, 1]), false)
  assert.equal(sameValue(undefined, null), true)
})

test('merge keeps untouched fields from the latest, my edits, and asks on real conflicts', () => {
  const base = { notes: 'a', weight: '70', 'answers.relapse': { answer: 'no', notes: '' }, assessment: { edss: 3 }, 'orders.mri': null }
  const mine = { ...base, notes: 'a + mine', assessment: { edss: 3.5 }, 'orders.mri': { details: '' } }
  const theirs = { ...base, weight: '72', 'answers.relapse': { answer: 'yes', notes: 'x' }, assessment: { edss: 4 }, 'orders.mri': { details: '' } }
  const plan = planMerge(base, mine, theirs)
  assert.deepEqual(plan.fromTheirs, ['answers.relapse', 'weight'])
  assert.deepEqual(plan.fromMine, ['notes'])
  // الطرفان أضافا الطلب نفسه بالقيمة نفسها: ليس تعارضاً. التقييم مجموعة واحدة: تعارض واحد لا حقل حقل
  assert.deepEqual(plan.conflicts, ['assessment'])

  assert.equal(applyMerge(mine, theirs, plan, {}), null, 'an unresolved conflict is never decided silently')
  const merged = applyMerge(mine, theirs, plan, { assessment: 'mine' })
  assert.deepEqual(merged, { notes: 'a + mine', weight: '72', 'answers.relapse': { answer: 'yes', notes: 'x' }, assessment: { edss: 3.5 }, 'orders.mri': { details: '' } })
  assert.deepEqual(applyMerge(mine, theirs, plan, { assessment: 'theirs' })?.assessment, { edss: 4 })
})

test('list items merge by their logical key, not by position', () => {
  const base = { 'symptoms.fatigue': '2', 'symptoms.pain': null }
  const mine = { 'symptoms.fatigue': '2', 'symptoms.pain': '1' }
  const theirs = { 'symptoms.fatigue': '0', 'symptoms.pain': null, 'symptoms.gait': '3' }
  const plan = planMerge(base, mine, theirs)
  assert.deepEqual(plan, { fromTheirs: ['symptoms.fatigue', 'symptoms.gait'], fromMine: ['symptoms.pain'], conflicts: [] })
  assert.deepEqual(applyMerge(mine, theirs, plan, {}), { 'symptoms.fatigue': '0', 'symptoms.pain': '1', 'symptoms.gait': '3' })
})
