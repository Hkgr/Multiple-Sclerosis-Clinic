// منطق العلاجات الدوائية (5A) بلا متصفح ولا خادم: تحويل الاستجابة ↔ النموذج ↔ POST/PUT، والتحقق، والإيقاف، ووحدات الدمج، وتصفية السجل.
// npm run test:logic. بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  currentDuplicate,
  emptyTreatmentForm,
  filterHistory,
  formFromUnits,
  isRituximab,
  NO_HISTORY_FILTERS,
  stopPayload,
  toTreatmentPayload,
  treatmentSummary,
  treatmentToForm,
  treatmentUnits,
  validateStop,
  validateTreatment,
} from '../src/features/treatments/treatmentValues.ts'
import { applyMerge, planMerge } from '../src/features/visits/visitMerge.ts'

const MEDS = [
  { id: 11, name_en: 'Dimethyl fumarate' },
  { id: 12, name_en: 'Fingolimod' },
  { id: 15, name_en: 'Rituximab' },
  { id: 16, name_en: 'Other' },
]
const TODAY = '2026-06-15'
const REV = 'a'.repeat(64)

/** سجل Rituximab كامل كما يعيده الخادم */
const rituximab = {
  id: 40,
  medication_id: 15,
  medication_name: 'Rituximab',
  medication_other: null,
  is_current: true,
  line_number: 2,
  dose_regimen: '1000 mg',
  start_date: '2025-02-01',
  drug_source: 'hospital',
  start_reason: 'disease_activity',
  relapses_1y_before: 0,
  relapses_2y_before: 1,
  edss_at_start: 0,
  gd_lesions_before: 'yes',
  adherence: 'good',
  effectiveness: 'effective',
  main_side_effect: 'none',
  stop_date: null,
  stop_reason: null,
  switch_type: 'escalation',
  notes: 'ملاحظة اصطناعية',
  infusions_count: 3,
  medication_locked: true,
  revision: REV,
  rituximab: {
    target_disease: 'ms',
    previous_treatment_id: 39,
    previous_treatment_name: 'Fingolimod',
    weight_at_start_kg: 70.5,
    start_reason: 'escalation',
    initial_regimen: 'other',
    initial_regimen_other: 'نظام اصطناعي',
    hbv_prophylaxis: 'na',
  },
}

const valid = (overrides = {}) => emptyTreatmentForm({ medication_id: '12', is_current: 'true', start_date: '2026-01-01', ...overrides })

test('a full Rituximab record survives response → form → PUT unchanged, with zero kept apart from empty', () => {
  const form = treatmentToForm(rituximab)
  assert.equal(form.relapses_1y_before, '0')
  assert.equal(form.edss_at_start, '0')
  assert.equal(form.rituximab.previous_treatment_id, '39')
  const body = toTreatmentPayload(form, MEDS, rituximab.revision)
  assert.equal(body.relapses_1y_before, 0)
  assert.equal(body.edss_at_start, 0)
  assert.equal(body.revision, REV)
  assert.equal(body.medication_other, null)
  assert.deepEqual(body.rituximab, {
    target_disease: 'ms',
    previous_treatment_id: 39,
    weight_at_start_kg: 70.5,
    start_reason: 'escalation',
    initial_regimen: 'other',
    initial_regimen_other: 'نظام اصطناعي',
    hbv_prophylaxis: 'na',
  })
  // تعديل الملاحظات وحدها لا يغيّر غيرها
  const edited = toTreatmentPayload({ ...form, notes: 'ملاحظة أخرى' }, MEDS, rituximab.revision)
  assert.deepEqual({ ...edited, notes: null }, { ...body, notes: null })
  assert.equal(edited.notes, 'ملاحظة أخرى')
})

test('empty fields are sent as null, never as zero, and the create body has no revision', () => {
  const body = toTreatmentPayload(valid(), MEDS)
  assert.equal(body.relapses_1y_before, null)
  assert.equal(body.edss_at_start, null)
  assert.equal(body.line_number, null)
  assert.equal(body.notes, null)
  assert.equal('revision' in body, false)
  assert.equal(body.is_current, true)
})

test('Other sends its name, a known drug never does, and the Rituximab profile goes only with Rituximab', () => {
  const other = toTreatmentPayload(valid({ medication_id: '16', medication_other: '  Drug X  ' }), MEDS)
  assert.equal(other.medication_other, 'Drug X')
  assert.equal(other.rituximab, null)
  const known = toTreatmentPayload({ ...treatmentToForm(rituximab), medication_id: '12', medication_other: 'stale' }, MEDS)
  assert.equal(known.medication_other, null)
  assert.equal(known.rituximab, null)
  const regimen = toTreatmentPayload({ ...treatmentToForm(rituximab), rituximab: { ...treatmentToForm(rituximab).rituximab, initial_regimen: 'standard' } }, MEDS)
  assert.equal(regimen.rituximab.initial_regimen_other, null)
})

test('a current treatment sends no stop date or reason; a past one keeps them; switch type stays as entered', () => {
  const current = toTreatmentPayload(valid({ stop_date: '2026-02-01', stop_reason: 'side_effects', switch_type: 'lateral' }), MEDS)
  assert.equal(current.stop_date, null)
  assert.equal(current.stop_reason, null)
  assert.equal(current.switch_type, 'lateral')
  const past = toTreatmentPayload(valid({ is_current: 'false', stop_date: '2026-02-01', stop_reason: 'side_effects' }), MEDS)
  assert.equal(past.stop_date, '2026-02-01')
  assert.equal(past.stop_reason, 'side_effects')
})

test('a historical record may have no stop information', () => {
  assert.deepEqual(validateTreatment(valid({ is_current: 'false' }), { today: TODAY, medications: MEDS }), {})
})

test('validation mirrors TreatmentRequest', () => {
  const errors = (overrides) => Object.keys(validateTreatment(valid(overrides), { today: TODAY, medications: MEDS }))
  assert.deepEqual(errors({ medication_id: '' }), ['medication_id'])
  assert.deepEqual(errors({ medication_id: '16' }), ['medication_other'])
  assert.deepEqual(errors({ medication_id: '16', medication_other: 'x'.repeat(151) }), ['medication_other'])
  assert.deepEqual(errors({ line_number: '0' }), ['line_number'])
  assert.deepEqual(errors({ line_number: '21' }), ['line_number'])
  assert.deepEqual(errors({ line_number: '٣' }), [])
  assert.deepEqual(errors({ dose_regimen: 'x'.repeat(151) }), ['dose_regimen'])
  assert.deepEqual(errors({ relapses_1y_before: '3', relapses_2y_before: '2' }), ['relapses_1y_before'])
  assert.deepEqual(errors({ relapses_2y_before: '101' }), ['relapses_2y_before'])
  assert.deepEqual(errors({ edss_at_start: '0.5' }), ['edss_at_start'])
  assert.deepEqual(errors({ edss_at_start: '1.25' }), ['edss_at_start'])
  assert.deepEqual(errors({ edss_at_start: '0' }), [])
  assert.deepEqual(errors({ edss_at_start: '6.5' }), [])
  assert.deepEqual(errors({ start_date: '2026-06-16' }), ['start_date'])
  assert.deepEqual(errors({ is_current: 'false', stop_date: '2025-12-31' }), ['stop_date'])
  assert.deepEqual(errors({ notes: 'x'.repeat(5001) }), ['notes'])
  assert.deepEqual(errors({ is_current: '' }), ['is_current'])
})

test('the Rituximab profile is validated only with Rituximab', () => {
  const context = { today: TODAY, medications: MEDS, selfId: 40 }
  const base = treatmentToForm(rituximab)
  assert.deepEqual(validateTreatment(base, context), {})
  const broken = { ...base, rituximab: { ...base.rituximab, target_disease: '', weight_at_start_kg: '401', initial_regimen_other: '', previous_treatment_id: '40' } }
  assert.deepEqual(Object.keys(validateTreatment(broken, context)).sort(), [
    'rituximab.initial_regimen_other',
    'rituximab.previous_treatment_id',
    'rituximab.target_disease',
    'rituximab.weight_at_start_kg',
  ])
  assert.deepEqual(validateTreatment({ ...broken, medication_id: '12' }, context), {})
})

test('stopping keeps the same record whole and changes only the stop fields', () => {
  const values = { stop_date: '2026-05-01', stop_reason: 'side_effects', switch_type: '', notes: 'ملاحظة اصطناعية' }
  const body = stopPayload(rituximab, values, MEDS)
  const before = toTreatmentPayload(treatmentToForm(rituximab), MEDS, REV)
  assert.deepEqual({ ...body, is_current: null, stop_date: null, stop_reason: null, switch_type: null }, { ...before, is_current: null, stop_date: null, stop_reason: null, switch_type: null })
  assert.equal(body.is_current, false)
  assert.equal(body.stop_date, '2026-05-01')
  assert.equal(body.stop_reason, 'side_effects')
  assert.equal(body.switch_type, null)
  assert.equal(body.revision, REV)
})

test('stop validation requires an explicit date and reason within the treatment period', () => {
  const ok = { stop_date: '2026-05-01', stop_reason: 'other', switch_type: '', notes: '' }
  assert.deepEqual(validateStop(ok, '2025-02-01', TODAY), {})
  assert.deepEqual(Object.keys(validateStop({ ...ok, stop_date: '', stop_reason: '' }, null, TODAY)).sort(), ['stop_date', 'stop_reason'])
  assert.ok(validateStop({ ...ok, stop_date: '2026-06-16' }, null, TODAY).stop_date)
  assert.ok(validateStop({ ...ok, stop_date: '2025-01-31' }, '2025-02-01', TODAY).stop_date)
})

test('switch duplicate check mirrors the server: same drug, same Other name (case and outer spaces ignored), current only, the stopped one excluded', () => {
  const rows = [
    { id: 1, medication_id: 11, medication_other: null, medication_name: 'Dimethyl fumarate', is_current: true },
    { id: 2, medication_id: 16, medication_other: 'Ocrelizumab test', medication_name: 'Ocrelizumab test', is_current: true },
    { id: 3, medication_id: 12, medication_other: null, medication_name: 'Fingolimod', is_current: false },
  ]
  const body = (medication_id, medication_other = null, is_current = true) => ({ medication_id, medication_other, is_current })
  assert.equal(currentDuplicate(rows, body(11), null)?.id, 1)
  assert.equal(currentDuplicate(rows, body(11), 1), null, 'the treatment being stopped is not a duplicate')
  assert.equal(currentDuplicate(rows, body(12), null), null, 'a past treatment is not a duplicate')
  assert.equal(currentDuplicate(rows, body(16, '  OCRELIZUMAB TEST '), null)?.id, 2)
  assert.equal(currentDuplicate(rows, body(16, 'Ocrelizumab other'), null), null, 'another Other name is a different drug')
  assert.equal(currentDuplicate(rows, body(15), null), null, 'different current drugs are allowed')
  assert.equal(currentDuplicate(rows, body(11, null, false), null), null, 'a past record is never a duplicate')
})

test('conflict units keep the medication with its profile and the status with its stop fields', () => {
  const base = treatmentToForm(rituximab)
  const mine = { ...base, notes: 'ملاحظتي', is_current: 'false', stop_date: '2026-05-01', stop_reason: 'other' }
  const theirs = { ...base, medication_id: '12', rituximab: emptyTreatmentForm().rituximab, adherence: 'poor' }
  const plan = planMerge(treatmentUnits(base), treatmentUnits(mine), treatmentUnits(theirs))
  assert.deepEqual(plan.conflicts, [])
  const merged = formFromUnits(applyMerge(treatmentUnits(mine), treatmentUnits(theirs), plan, {}))
  assert.equal(merged.medication_id, '12')
  assert.equal(merged.rituximab.target_disease, '')
  assert.equal(merged.is_current, 'false')
  assert.equal(merged.stop_date, '2026-05-01')
  assert.equal(merged.notes, 'ملاحظتي')
  assert.equal(merged.adherence, 'poor')
  // كلاهما غيّر الحالة: تعارض واحد على الوحدة كلها، لا خليط
  const clash = planMerge(treatmentUnits(base), treatmentUnits(mine), treatmentUnits({ ...base, is_current: 'false', stop_date: '2026-04-01', stop_reason: 'side_effects' }))
  assert.deepEqual(clash.conflicts, ['status'])
})

test('history filters and summary use only the full list', () => {
  const rows = [
    { id: 1, medication_name: 'Rituximab', is_current: true, start_date: '2025-02-01', stop_date: null, stop_reason: null },
    { id: 2, medication_name: 'Fingolimod', is_current: false, start_date: '2023-01-10', stop_date: '2025-01-20', stop_reason: 'side_effects' },
    { id: 3, medication_name: 'Fingolimod', is_current: false, start_date: null, stop_date: null, stop_reason: null },
    { id: 4, medication_name: 'Teriflunomide', is_current: true, start_date: null, stop_date: null, stop_reason: null },
  ]
  const ids = (filters) => filterHistory(rows, { ...NO_HISTORY_FILTERS, ...filters }).map((row) => row.id)
  assert.deepEqual(ids({}), [1, 2, 3, 4])
  assert.deepEqual(ids({ medication: 'Fingolimod' }), [2, 3])
  assert.deepEqual(ids({ status: 'past' }), [2, 3])
  assert.deepEqual(ids({ stopReason: 'none', status: 'past' }), [3])
  assert.deepEqual(ids({ stopReason: 'side_effects' }), [2])
  assert.deepEqual(ids({ from: '2024-01-01' }), [1])
  assert.deepEqual(ids({ to: '2024-01-01' }), [2])
  assert.deepEqual(treatmentSummary(rows), { current: 2, past: 2, latestCurrentStart: '2025-02-01' })
  assert.equal(isRituximab(rows[0]), true)
  assert.equal(isRituximab({ medication_name: 'Other', medication_other: 'Rituximab biosimilar', rituximab: null }), false)
})
