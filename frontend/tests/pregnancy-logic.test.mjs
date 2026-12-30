// منطق الحمل (5E) بلا متصفح ولا خادم: الأثلاث و«لا يوجد تعرض»، والفرق بين لا وغير مسجّل، وقواعد الإدخال،
// وطلب مراجعة الحالة الإنجابية، والعلاج التاريخي، والدمج الثلاثي بعد 409. بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearPostpartum,
  emptyForm,
  exposureText,
  formFromRecord,
  formFromUnits,
  isEmptyForm,
  needsStatusReview,
  NO_EXPOSURE,
  otherOngoing,
  postpartumWhileOngoing,
  pregnancyUnits,
  statusAfterConflict,
  toBody,
  toggleNoExposure,
  toggleTrimester,
  treatmentOptions,
  UNRECORDED,
  validateForm,
} from '../src/features/pregnancy/pregnancyValues.ts'
import { applyMerge, planMerge } from '../src/features/visits/visitMerge.ts'

const TODAY = '2026-06-15'
const record = (values = {}) => ({
  id: 1,
  pregnancy_start_date: null,
  treatment_id: null,
  treatment_name: null,
  treatment_deleted: false,
  treatment_stop_date: null,
  exposure_trimester_1: null,
  exposure_trimester_2: null,
  exposure_trimester_3: null,
  outcome: null,
  relapse_12m_postpartum: null,
  treatment_resume_date: null,
  notes: null,
  revision: 'r'.repeat(64),
  ...values,
})

test('several trimesters together; «no exposure» clears them, and choosing a trimester clears «no exposure»', () => {
  let exposure = toggleTrimester(UNRECORDED, 0)
  exposure = toggleTrimester(exposure, 2)
  assert.deepEqual(exposure, [true, null, true])
  assert.deepEqual(toggleNoExposure(exposure), NO_EXPOSURE)
  // اختيار ثلث بعد «لا يوجد تعرض»: البقية غير مسجّلة، لا «لا»
  assert.deepEqual(toggleTrimester(NO_EXPOSURE, 1), [null, true, null])
  assert.deepEqual(toggleNoExposure(NO_EXPOSURE), UNRECORDED)
  // إلغاء ثلث يعيده غير مسجّل، و«لا» محفوظة لثلث آخر تبقى
  assert.deepEqual(toggleTrimester([true, false, null], 0), [null, false, null])
})

test('no exposure (false) and unrecorded (null) stay apart in the body and in the text', () => {
  const none = toBody({ ...emptyForm(), exposure: NO_EXPOSURE })
  assert.deepEqual([none.exposure_trimester_1, none.exposure_trimester_2, none.exposure_trimester_3], [false, false, false])
  const unrecorded = toBody(emptyForm())
  assert.deepEqual([unrecorded.exposure_trimester_1, unrecorded.exposure_trimester_2, unrecorded.exposure_trimester_3], [null, null, null])
  assert.equal(exposureText(NO_EXPOSURE), 'لا يوجد تعرض')
  assert.equal(exposureText(UNRECORDED), 'غير مسجّل')
  assert.equal(exposureText([true, false, null]), 'تعرض في الثلث الأول، لا تعرض في الثلث الثاني')
  // سجل «لا تعرض» وحده ليس فارغاً، والفارغ كله مرفوض
  assert.equal(isEmptyForm({ ...emptyForm(), exposure: NO_EXPOSURE }), false)
  assert.equal(validateForm(emptyForm(), TODAY, false).form, 'سجل الحمل فارغ. أدخل معلومة واحدة على الأقل.')
  // ما حُفظ يُقرأ كما هو
  assert.deepEqual(formFromRecord(record({ exposure_trimester_1: true, exposure_trimester_2: false })).exposure, [true, false, null])
})

test('existing date rules only, one ongoing pregnancy, and postpartum fields are never cleared silently', () => {
  const ongoing = { ...emptyForm(), outcome: 'ongoing', relapse_12m_postpartum: 'no', treatment_resume_date: '2026-01-01' }
  const errors = validateForm(ongoing, TODAY, true)
  assert.ok(errors.relapse_12m_postpartum && errors.treatment_resume_date && errors.outcome)
  assert.equal(postpartumWhileOngoing(ongoing), true)
  assert.deepEqual([clearPostpartum(ongoing).relapse_12m_postpartum, clearPostpartum(ongoing).treatment_resume_date], ['', ''])

  assert.equal(validateForm({ ...emptyForm(), pregnancy_start_date: '2026-07-01' }, TODAY, false).pregnancy_start_date, 'التاريخ في المستقبل.')
  assert.ok(validateForm({ ...emptyForm(), treatment_stop_date: '2026-02-01', treatment_resume_date: '2026-01-01' }, TODAY, false).treatment_resume_date)
  // حمل قبل التشخيص، وإيقاف بعد البدء أو قبله: مقبولان، ولا حقل إلزامي
  assert.deepEqual(validateForm({ ...emptyForm(), pregnancy_start_date: '1999-04-01', treatment_stop_date: '2000-01-01' }, TODAY, false), {})
  assert.deepEqual(validateForm({ ...emptyForm(), notes: 'ملاحظة' }, TODAY, false), {})

  const list = [record({ id: 1, outcome: 'ongoing' }), record({ id: 2, outcome: 'live_birth' })]
  assert.equal(otherOngoing(list, null)?.id, 1)
  assert.equal(otherOngoing(list, 1), null)
})

test('ending a pregnancy while the status is still «pregnant» asks for a review, never in other cases', () => {
  const ask = (before, after, status, ongoingLeft = false) => needsStatusReview({ before, after, status, ongoingLeft })
  assert.equal(ask('ongoing', 'live_birth', 'pregnant'), true)
  assert.equal(ask(null, 'miscarriage', 'pregnant'), true)
  assert.equal(ask('ongoing', 'ongoing', 'pregnant'), false)
  assert.equal(ask('ongoing', 'live_birth', 'breastfeeding'), false)
  assert.equal(ask('live_birth', 'stillbirth', 'pregnant'), false, 'تصحيح نتيجة منتهية ليس انتهاء حمل جديداً')
  assert.equal(ask('ongoing', 'live_birth', 'pregnant', true), false, 'حمل مستمر آخر ما زال قائماً')
})

test('the historical treatment link stays when the treatment is deleted or the list fails to load', () => {
  const treatments = [{ id: 7, medication_name: 'Fingolimod', start_date: '2024-01-01' }]
  assert.deepEqual(treatmentOptions(treatments, null).map((o) => o.id), [7])
  const deleted = treatmentOptions(treatments, { id: 3, name: 'Teriflunomide', deleted: true })
  assert.deepEqual([deleted[0].id, deleted[0].name, deleted[0].note], [3, 'Teriflunomide', 'محذوف من سجل العلاجات، والارتباط محفوظ'])
  const failed = treatmentOptions(undefined, { id: 7, name: 'Fingolimod', deleted: false })
  assert.deepEqual(failed.map((o) => o.id), [7])
  assert.equal(toBody(formFromRecord(record({ treatment_id: 3 }))).treatment_id, 3)
})

test('two doctors: independent edits are merged, a real conflict needs a choice, and the trimesters merge as one unit', () => {
  const base = formFromRecord(record({ outcome: 'ongoing', pregnancy_start_date: '2026-01-10' }))
  const mine = { ...base, notes: 'ملاحظتي', exposure: [true, null, null] }
  const theirs = { ...base, outcome: 'live_birth', exposure: [false, false, false] }
  const plan = planMerge(pregnancyUnits(base), pregnancyUnits(mine), pregnancyUnits(theirs))
  assert.deepEqual([plan.fromMine, plan.fromTheirs, plan.conflicts], [['notes'], ['outcome'], ['exposure']])
  assert.equal(applyMerge(pregnancyUnits(mine), pregnancyUnits(theirs), plan, {}), null, 'لا شيء يُحسم ضمناً')
  const merged = formFromUnits(applyMerge(pregnancyUnits(mine), pregnancyUnits(theirs), plan, { exposure: 'mine' }))
  assert.deepEqual([merged.notes, merged.outcome, merged.exposure], ['ملاحظتي', 'live_birth', [true, null, null]])
})

test('a status conflict whose latest value is my own choice is already saved; otherwise the user chooses again', () => {
  assert.equal(statusAfterConflict('planning', 'planning'), 'already-saved')
  assert.equal(statusAfterConflict(null, null), 'already-saved')
  assert.equal(statusAfterConflict('planning', 'pregnant'), 'choose')
})
