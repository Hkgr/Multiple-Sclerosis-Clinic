// منطق جلسات تسريب Rituximab (5B) بلا متصفح ولا خادم: الاستجابة ↔ النموذج ↔ POST/PUT، والقيم التابعة المخفية،
// والتحقق كما في InfusionRequest، ووحدات الدمج عند التعارض، وتصفية السجل وملخصه. npm run test:logic. بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  emptyInfusionForm,
  filterInfusions,
  formFromUnits,
  formPathForServerKey,
  hiddenLosses,
  infusionSummary,
  infusionToForm,
  infusionUnits,
  nextInfusionAppointment,
  NO_LIST_FILTERS,
  toInfusionPayload,
  validateInfusion,
} from '../src/features/infusions/infusionValues.ts'
import { applyMerge, planMerge } from '../src/features/visits/visitMerge.ts'

const TODAY = '2026-06-15'
const REV = 'a'.repeat(64)
const LABS = [
  { code: 'WBC', unit: '×10³/µL', max: 1000 },
  { code: 'ALC', unit: '×10³/µL', max: 1000 },
  { code: 'ANC', unit: '×10³/µL', max: 1000 },
]
const CONTEXT = { today: TODAY, treatmentStart: '2026-01-01', labs: LABS }

/** جلسة كاملة كما يعيدها InfusionResource */
function record(overrides = {}) {
  return {
    id: 9, treatment_id: 40, infusion_date: '2026-06-15', cycle_number: 4, dose_mg: 1000, timing: 'late', delay_days: 12,
    clinical_response: 'stable', disease_activity_since_last: false, relapse_since_last: false, new_mri_activity: 'no', infection_screen: 'repeated', recent_infection: false,
    dose_completed: true, incomplete_reason: null, had_reaction: true, reaction_severity: 'mild', was_stopped: true, was_resumed: true,
    post_infusion_effects: true, post_infusion_effects_details: 'صداع خفيف اصطناعي', next_dose_decision: 'give', postpone_stop_reason: null, notes: 'ملاحظة اصطناعية',
    premedications: [{ premedication: 'steroid', details: '100 mg' }, { premedication: 'antihistamine', details: null }],
    reactions: [{ reaction: 'rash', details: 'ذراع' }, { reaction: 'other', details: 'وصف آخر' }],
    actions: [{ action: 'slow_rate' }],
    assessment: { id: 3, edss: 3.5, fs_pyramidal: 2, t25fw_unable: false, notes: null, assessment_date: '2026-06-15', context: 'infusion' },
    next_appointment: { id: 77, appointment_date: '2026-12-15', appointment_time: '09:30:00', status: 'scheduled' },
    lab_results: [{ code: 'WBC', value: 5.2 }, { code: 'ANC', value: 3 }, { code: 'ALC', value: 0 }],
    revision: REV,
    ...overrides,
  }
}

test('response → form → PUT keeps every value: zero stays zero, null stays null, false stays false, keyed lists sorted', () => {
  const values = infusionToForm(record())
  assert.equal(values.labs.ALC, '0', 'a recorded zero is not empty')
  assert.equal(values.disease_activity_since_last, 'false')
  assert.equal(values.edss, '3.5')
  assert.equal(values.next_time, '09:30')
  assert.deepEqual(values.premedications, ['antihistamine', 'steroid'])
  assert.equal(values.premedication_details.antihistamine, '')
  const body = toInfusionPayload(values, { revision: REV, assessmentBase: record().assessment })
  assert.equal(body.revision, REV)
  assert.equal('appointment_id' in body, false, 'PUT never links an appointment')
  assert.equal(body.disease_activity_since_last, false)
  assert.equal(body.incomplete_reason, null)
  assert.equal(body.delay_days, 12)
  assert.deepEqual(body.lab_results, [{ code: 'WBC', value: 5.2 }, { code: 'ALC', value: 0 }, { code: 'ANC', value: 3 }])
  assert.deepEqual(body.premedications, [{ premedication: 'antihistamine', details: null }, { premedication: 'steroid', details: '100 mg' }])
  assert.deepEqual(body.reactions, [{ reaction: 'other', details: 'وصف آخر' }, { reaction: 'rash', details: 'ذراع' }])
  assert.deepEqual(body.next_appointment, { appointment_date: '2026-12-15', appointment_time: '09:30' })
  // التقييم: EDSS من النموذج وبقية حقوله المحفوظة كما هي، وكل المفاتيح حاضرة (التعديل الكامل)
  assert.equal(body.assessment.edss, 3.5)
  assert.equal(body.assessment.fs_pyramidal, 2)
  assert.equal(body.assessment.walking_aid, null)
  assert.equal(Object.keys(body.assessment).length, 26)
})

test('a notes-only edit sends everything else exactly as it was saved', () => {
  const saved = record()
  const before = toInfusionPayload(infusionToForm(saved), { revision: REV, assessmentBase: saved.assessment })
  const after = toInfusionPayload({ ...infusionToForm(saved), notes: 'ملاحظة جديدة' }, { revision: REV, assessmentBase: saved.assessment })
  assert.deepEqual({ ...after, notes: null }, { ...before, notes: null })
  assert.equal(after.notes, 'ملاحظة جديدة')
})

test('POST names its appointment explicitly: chosen (id + revision), standalone (null), and an empty form sends nulls and empty lists', () => {
  const values = emptyInfusionForm({ treatment_id: '40', infusion_date: TODAY })
  const linked = toInfusionPayload(values, { appointment: { id: 5, revision: REV } })
  assert.equal(linked.appointment_id, 5)
  assert.equal(linked.appointment_revision, REV)
  const standalone = toInfusionPayload(values, { appointment: null })
  assert.equal(standalone.appointment_id, null)
  assert.equal('revision' in standalone, false)
  for (const key of ['cycle_number', 'dose_mg', 'timing', 'delay_days', 'had_reaction', 'was_stopped', 'next_dose_decision', 'assessment', 'next_appointment', 'notes']) assert.equal(standalone[key], null, key)
  for (const key of ['premedications', 'reactions', 'actions', 'lab_results']) assert.deepEqual(standalone[key], [], key)
  assert.equal(standalone.treatment_id, 40)
})

test('hidden dependent values are sent as null or [] and listed before saving', () => {
  const values = { ...infusionToForm(record()), timing: 'on_time', had_reaction: 'false', post_infusion_effects: 'false', next_dose_decision: 'stop', postpone_stop_reason: '' }
  const body = toInfusionPayload(values, { appointment: null })
  assert.equal(body.delay_days, null)
  assert.equal(body.reaction_severity, null)
  assert.equal(body.was_stopped, null)
  assert.equal(body.was_resumed, null)
  assert.deepEqual(body.reactions, [])
  assert.deepEqual(body.actions, [])
  assert.equal(body.post_infusion_effects_details, null)
  assert.equal(body.next_appointment, null, 'no next appointment with a stop decision')
  assert.deepEqual(hiddenLosses(values).sort(), ['actions', 'delay_days', 'next_date', 'post_infusion_effects_details', 'reaction_severity', 'reactions', 'was_resumed', 'was_stopped'].sort())
  assert.deepEqual(hiddenLosses(infusionToForm(record())), [], 'nothing is lost when every answer still applies')
  // الإيقاف دون استئناف: الاستئناف وحده يُحذف
  assert.deepEqual(hiddenLosses({ ...infusionToForm(record()), was_stopped: 'false' }), ['was_resumed'])
})

test('validation mirrors InfusionRequest: dose 500/1000, cycle 1–200, delay only when late, lab units, ANC/ALC ≤ WBC, lengths, next after the session', () => {
  const ok = emptyInfusionForm({ treatment_id: '40', infusion_date: TODAY })
  assert.deepEqual(validateInfusion(ok, CONTEXT), {})
  const errors = validateInfusion(
    {
      ...ok,
      cycle_number: '201',
      dose_mg: '750',
      timing: 'late',
      delay_days: '0',
      labs: { WBC: '4', ALC: '5', ANC: '' },
      premedications: ['steroid'],
      premedication_details: { steroid: 'x'.repeat(256) },
      notes: 'x'.repeat(5001),
      next_date: TODAY,
    },
    CONTEXT,
  )
  assert.deepEqual(Object.keys(errors).sort(), ['cycle_number', 'delay_days', 'dose_mg', 'labs.ALC', 'next_date', 'notes', 'premedication_details.steroid'].sort())
  assert.equal(validateInfusion({ ...ok, labs: { WBC: '4500', ALC: '', ANC: '' } }, CONTEXT)['labs.WBC'], 'قيمة WBC كبيرة جداً. تأكد أنها بوحدة ×10³/µL.')
  assert.ok(validateInfusion({ ...ok, infusion_date: '2025-12-31' }, CONTEXT).infusion_date, 'before the treatment start')
  assert.ok(validateInfusion({ ...ok, infusion_date: '2026-06-16' }, CONTEXT).infusion_date, 'not in the future')
  assert.ok(validateInfusion({ ...ok, treatment_id: '' }, CONTEXT).treatment_id)
  assert.deepEqual(validateInfusion({ ...ok, labs: { WBC: '٤٫٥', ALC: '0', ANC: '0' }, cycle_number: '٣' }, CONTEXT), {}, 'Arabic digits and zero values are valid')
  assert.deepEqual(validateInfusion({ ...ok, timing: 'on_time', delay_days: '0' }, CONTEXT), {}, 'a hidden delay is not validated')
})

test('server error keys map to the field that was sent (lab row, list details, next appointment)', () => {
  const body = toInfusionPayload({ ...emptyInfusionForm({ treatment_id: '40', infusion_date: TODAY }), labs: { WBC: '', ALC: '1', ANC: '2' }, premedications: ['steroid'] }, { appointment: null })
  assert.equal(formPathForServerKey('lab_results.1.value', body), 'labs.ANC')
  assert.equal(formPathForServerKey('premedications.0.details', body), 'premedication_details.steroid')
  assert.equal(formPathForServerKey('next_appointment.appointment_date', body), 'next_date')
  assert.equal(formPathForServerKey('assessment.edss', body), 'edss')
  assert.equal(formPathForServerKey('appointment_id', body), null)
})

test('conflict units: dose group, reaction group, stop/resume, decision with reason and date; untouched units come from the latest', () => {
  const base = infusionToForm(record())
  const mine = { ...base, dose_mg: '500', notes: 'تعديلي' }
  const theirs = { ...base, dose_mg: '1000', cycle_number: '5', reactions: ['rash'], reaction_details: { rash: 'ذراع' }, next_date: '2026-12-20' }
  const plan = planMerge(infusionUnits(base), infusionUnits(mine), infusionUnits(theirs))
  assert.deepEqual(plan.conflicts, ['dose'], 'cycle and dose are one unit')
  assert.deepEqual(plan.fromMine, ['notes'])
  assert.deepEqual(plan.fromTheirs.sort(), ['decision', 'reaction'])
  assert.equal(applyMerge(infusionUnits(mine), infusionUnits(theirs), plan, {}), null, 'no implicit resolution')
  const merged = formFromUnits(applyMerge(infusionUnits(mine), infusionUnits(theirs), plan, { dose: 'mine' }))
  assert.equal(merged.dose_mg, '500')
  assert.equal(merged.cycle_number, '4')
  assert.equal(merged.notes, 'تعديلي')
  assert.deepEqual(merged.reactions, ['rash'])
  assert.equal(merged.next_date, '2026-12-20')
  // قائمة بمفتاحها لا بترتيبها: الترتيب المختلف ليس تغييراً
  assert.deepEqual(planMerge(infusionUnits(base), infusionUnits({ ...base, premedications: ['steroid', 'antihistamine'] }), infusionUnits(base)), { fromTheirs: [], fromMine: [], conflicts: [] })
})

test('list filters (period, treatment, dose, completed, reaction, decision incl. not recorded) and summary from the list only', () => {
  const rows = [
    { id: 3, treatment_id: 40, infusion_date: '2026-06-01', cycle_number: 3, dose_mg: 1000, dose_completed: true, had_reaction: false, next_dose_decision: 'give' },
    { id: 2, treatment_id: 40, infusion_date: '2025-12-01', cycle_number: 2, dose_mg: 500, dose_completed: false, had_reaction: true, next_dose_decision: null },
    { id: 1, treatment_id: 41, infusion_date: '2025-06-01', cycle_number: null, dose_mg: null, dose_completed: null, had_reaction: null, next_dose_decision: 'stop' },
  ]
  const ids = (filters) => filterInfusions(rows, { ...NO_LIST_FILTERS, ...filters }).map((row) => row.id)
  assert.deepEqual(ids({}), [3, 2, 1])
  assert.deepEqual(ids({ from: '2025-07-01' }), [3, 2])
  assert.deepEqual(ids({ treatment: '41' }), [1])
  assert.deepEqual(ids({ dose: '500' }), [2])
  assert.deepEqual(ids({ dose: 'none' }), [1])
  assert.deepEqual(ids({ completed: 'false' }), [2])
  assert.deepEqual(ids({ reaction: 'none' }), [1])
  assert.deepEqual(ids({ decision: 'none' }), [2])
  assert.deepEqual(infusionSummary(rows), { count: 3, last: rows[0] })
  const appointments = [
    { appointment_type: 'infusion', status: 'cancelled', appointment_date: '2026-07-01' },
    { appointment_type: 'follow_up', status: 'scheduled', appointment_date: '2026-06-20' },
    { appointment_type: 'infusion', status: 'scheduled', appointment_date: '2026-12-01', appointment_time: null },
    { appointment_type: 'infusion', status: 'scheduled', appointment_date: '2026-06-10' },
  ]
  assert.equal(nextInfusionAppointment(appointments, TODAY).appointment_date, '2026-12-01', 'a booked active infusion appointment, never a computed date')
})
