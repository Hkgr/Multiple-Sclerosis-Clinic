// منطق اللقاحات (5D) بلا متصفح ولا خادم: قرار تغيير اسم «أخرى» وإبطاله، والدمج الثلاثي بعد 409 ومعاينته
// كما سيحفظها الخادم (VaccineController::keepDetails). بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  choicesFrom,
  decideOther,
  decisionPending,
  mergeChoices,
  outcome,
  renameOther,
  resolveMerge,
  toBody,
  toggle,
} from '../src/features/vaccinations/vaccineValues.ts'

const ORDER = ['influenza', 'covid19', 'hepatitis_b', 'pneumococcal', 'vzv', 'other']
const row = (vaccine, overrides = {}) => ({ vaccine, vaccine_other: null, last_dose_date: null, dose_number: null, reaction_notes: null, ...overrides })
const list = (rows, revision = 'r'.repeat(64)) => ({ data: rows, revision })
const otherA = row('other', { vaccine_other: 'لقاح أ', dose_number: 2, reaction_notes: 'ملاحظة اصطناعية' })
const BASE = list([otherA], 'a'.repeat(64))
const brief = (rows) => rows.map((item) => [item.code, item.name, item.details.dose_number, item.pending])

/** النموذج مفتوحاً على base، و«أخرى» صارت «لقاح ب» بقرار */
const renamedTo = (change, name = 'لقاح ب') => decideOther(renameOther(choicesFrom(BASE), name), change)

test('a decision on the old name is cleared when the name really changes, after rename or replace; spaces alone keep it', () => {
  for (const change of ['rename', 'replace']) {
    const decided = renamedTo(change)
    assert.equal(decisionPending(BASE, decided), false)
    const again = renameOther(decided, 'لقاح ج')
    assert.equal(again.otherChange, null, `${change} is cleared by a new name`)
    assert.equal(decisionPending(BASE, again), true, 'the decision is asked again, and nothing is sent before it')
    assert.equal(renameOther(decided, '  لقاح   ب ').otherChange, change, 'only spaces: the same name')
  }
})

test('unchecking and checking «أخرى» again clears the decision and keeps the typed name', () => {
  const decided = renamedTo('replace')
  const back = toggle(toggle(decided, 'other', false), 'other', true)
  assert.equal(back.otherName, 'لقاح ب')
  assert.equal(back.otherChange, null)
  assert.equal(decisionPending(BASE, back), true)
})

test('the frozen request body does not follow later edits', () => {
  const choices = renamedTo('rename')
  const body = toBody(choices, BASE, ORDER)
  const frozen = JSON.stringify(body)
  renameOther(toggle(choices, 'vzv', true), 'لقاح د')
  assert.equal(JSON.stringify(body), frozen)
  assert.deepEqual(body.vaccines, [{ vaccine: 'other', vaccine_other: 'لقاح ب', other_change: 'rename' }])
})

test('two doctors, the same new name with different decisions, in both orders: a real conflict; each choice previews what the server saves', () => {
  const cases = [
    // [الأول حفظ، الثاني على base]
    { saved: row('other', { vaccine_other: 'لقاح ب', dose_number: 2, reaction_notes: 'ملاحظة اصطناعية' }), mine: 'replace', mineDose: null, theirsDose: 2 },
    { saved: row('other', { vaccine_other: 'لقاح ب' }), mine: 'rename', mineDose: 2, theirsDose: null },
  ]
  for (const { saved, mine, mineDose, theirsDose } of cases) {
    const latest = list([saved], 'b'.repeat(64))
    const local = renamedTo(mine)
    const merge = mergeChoices(BASE, local, latest, ORDER)
    assert.deepEqual(merge.conflicts.map((conflict) => conflict.code), ['other'], `${mine} after the other decision`)

    const theirs = resolveMerge(merge, local, { other: 'theirs' })
    assert.deepEqual(brief(outcome(theirs, latest, ORDER)), [['other', 'لقاح ب', theirsDose, false]])
    assert.deepEqual(toBody(theirs, latest, ORDER).vaccines, [{ vaccine: 'other', vaccine_other: 'لقاح ب' }])

    // «اختياري»: التفاصيل كما عُرضت في التعارض تُرسل صراحة، والقرار القديم لا يُرسل
    const kept = resolveMerge(merge, local, { other: 'mine' })
    assert.equal(kept.otherChange, null)
    assert.deepEqual(brief(outcome(kept, latest, ORDER)), [['other', 'لقاح ب', mineDose, false]])
    assert.deepEqual(toBody(kept, latest, ORDER).vaccines, [
      { vaccine: 'other', vaccine_other: 'لقاح ب', last_dose_date: null, dose_number: mineDose, reaction_notes: mineDose ? 'ملاحظة اصطناعية' : null },
    ])
  }
})

test('the same new name with the same decision is not a conflict', () => {
  for (const [change, saved] of [['rename', row('other', { vaccine_other: 'لقاح ب', dose_number: 2, reaction_notes: 'ملاحظة اصطناعية' })], ['replace', row('other', { vaccine_other: 'لقاح ب' })]]) {
    const latest = list([saved], 'b'.repeat(64))
    const merge = mergeChoices(BASE, renamedTo(change), latest, ORDER)
    assert.equal(merge.conflicts.length, 0, change)
    assert.deepEqual(toBody(merge.choices, latest, ORDER).vaccines, [{ vaccine: 'other', vaccine_other: 'لقاح ب' }])
  }
})

test('«أخرى» details changed by the other doctor during the conflict: the old decision is not used, and is asked again on the latest', () => {
  const latest = list([{ ...otherA, dose_number: 3 }], 'b'.repeat(64))
  const local = renamedTo('rename')
  const merge = mergeChoices(BASE, local, latest, ORDER)
  assert.deepEqual(merge.conflicts.map((conflict) => conflict.code), ['other'])
  assert.equal(merge.conflicts[0].mine.details, 'any', 'my side carries no stale details')

  const mine = resolveMerge(merge, local, { other: 'mine' })
  assert.deepEqual([mine.otherName, mine.otherChange, mine.otherDetails], ['لقاح ب', null, null])
  assert.equal(decisionPending(latest, mine), true, 'renaming over dose 3 needs a new decision')
  assert.deepEqual(brief(outcome(mine, latest, ORDER)), [['other', 'لقاح ب', 3, true]])
  assert.deepEqual(brief(outcome(decideOther(mine, 'replace'), latest, ORDER)), [['other', 'لقاح ب', null, false]])
})

test('a decision on an unchanged «أخرى» survives the merge of other vaccines', () => {
  const latest = list([otherA, row('vzv')], 'b'.repeat(64))
  const merge = mergeChoices(BASE, renamedTo('replace'), latest, ORDER)
  assert.equal(merge.conflicts.length, 0)
  assert.equal(merge.choices.otherChange, 'replace')
  assert.deepEqual(brief(outcome(merge.choices, latest, ORDER)), [['vzv', null, null, false], ['other', 'لقاح ب', null, false]])
})

test('independent changes of two doctors still merge: the hospital example keeps COVID-19 dose 3', () => {
  const base = list([row('influenza')], 'a'.repeat(64))
  const latest = list([row('influenza'), row('covid19', { dose_number: 3 })], 'b'.repeat(64))
  const local = toggle(choicesFrom(base), 'pneumococcal', true)
  const merge = mergeChoices(base, local, latest, ORDER)
  assert.equal(merge.conflicts.length, 0)
  assert.deepEqual(brief(outcome(merge.choices, latest, ORDER)), [['influenza', null, null, false], ['covid19', null, 3, false], ['pneumococcal', null, null, false]])
  assert.deepEqual(toBody(merge.choices, latest, ORDER).vaccines, [{ vaccine: 'influenza' }, { vaccine: 'covid19' }, { vaccine: 'pneumococcal' }])
})
