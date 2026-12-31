// منطق الانتكاسات (6A) بلا متصفح ولا خادم: جسم الطلب والقيم الاختيارية، والاختيار المتعدد و«لا يوجد» الحصري،
// والتفاصيل التاريخية، وقواعد الجرعة والمدة، وEDSS، والدمج الثلاثي بعد 409. بيانات اصطناعية فقط.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assessmentDateMove,
  doseApplies,
  doseText,
  edssText,
  emptyForm,
  exclusiveClashes,
  formFromRecord,
  formFromUnits,
  relapseUnits,
  removedWithDetails,
  sameForm,
  savedAsSent,
  showDetails,
  toBody,
  toggleChoice,
  treatmentOptions,
  updateRow,
  validateForm,
} from '../src/features/relapses/relapseValues.ts'
import { applyMerge, planMerge } from '../src/features/visits/visitMerge.ts'

const TODAY = '2026-06-15'
const record = (values = {}) => ({
  id: 1,
  onset_date: '2026-06-01',
  assessment_date: null,
  new_symptoms: null,
  objective_signs: null,
  lasted_24h: null,
  pseudo_relapse: null,
  severity: null,
  affected_daily_activities: null,
  hospitalized: null,
  treatment_id: null,
  treatment_name: null,
  treatment_start_date: null,
  treatment_stop_date: null,
  treatment_deleted: false,
  treatment_response: null,
  sequelae_3m: null,
  improvement_date: null,
  recovery_date: null,
  edss_before: null,
  edss_during: null,
  mri_done: null,
  notes: null,
  systems: [],
  triggers: [],
  therapies: [],
  assessment_id: null,
  assessment_has_other_findings: false,
  revision: 'r1',
  ...values,
})
const row = (code, values = {}) => ({ code, details: '', dose: '', duration: '', ...values })

test('the body keeps unrecorded values null, never false, and numbers as numbers', () => {
  const body = toBody({ ...emptyForm(), onset_date: '2026-06-01' })
  assert.equal(body.onset_date, '2026-06-01')
  for (const key of ['assessment_date', 'pseudo_relapse', 'affected_daily_activities', 'hospitalized', 'mri_done', 'treatment_id', 'edss_before', 'edss_during']) {
    assert.equal(body[key], null, key)
  }
  assert.deepEqual([body.systems, body.triggers, body.therapies], [[], [], []])
  const filled = toBody({ ...emptyForm(), onset_date: '2026-06-01', hospitalized: 'no', mri_done: 'yes', edss_during: '0', treatment_id: '7' })
  assert.equal(filled.hospitalized, false)
  assert.equal(filled.mri_done, true)
  assert.equal(filled.edss_during, 0)
  assert.equal(filled.treatment_id, 7)
})

test('a saved record round-trips without change, and EDSS 0 stays 0', () => {
  const saved = record({
    edss_before: 0,
    edss_during: 4.5,
    hospitalized: false,
    systems: [{ neuro_system: 'other', details: 'وصف' }],
    therapies: [{ therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: null }],
  })
  const form = formFromRecord(saved)
  assert.equal(form.edss_before, '0')
  assert.equal(form.edss_during, '4.5')
  assert.equal(form.hospitalized, 'no')
  assert.equal(edssText(10), '10.0')
  assert.ok(savedAsSent(saved, { ...toBody(form), revision: 'r0' }))
  assert.ok(sameForm(form, formFromRecord(saved)))
})

test('none is exclusive in triggers and therapies; choosing another removes none; systems have no none', () => {
  let rows = toggleChoice('triggers', [], 'vaccine')
  rows = toggleChoice('triggers', rows, 'infection_fever')
  assert.deepEqual(rows.map((r) => r.code), ['vaccine', 'infection_fever'])
  rows = toggleChoice('triggers', rows, 'none')
  assert.deepEqual(rows.map((r) => r.code), ['none'])
  rows = toggleChoice('triggers', rows, 'other')
  assert.deepEqual(rows.map((r) => r.code), ['other'])
  rows = toggleChoice('triggers', rows, 'other')
  assert.deepEqual(rows, [], 'nothing selected = unrecorded')
  assert.deepEqual(toggleChoice('therapies', [row('plex')], 'none').map((r) => r.code), ['none'])
  assert.deepEqual(toggleChoice('systems', [row('visual')], 'sensory').map((r) => r.code), ['visual', 'sensory'])
  assert.equal(toggleChoice('triggers', [row('vaccine')], 'vaccine').length, 0, 'no duplicates: a second click unselects')
})

test('details show for other, every therapy, and any saved details', () => {
  assert.equal(showDetails('systems', row('other')), true)
  assert.equal(showDetails('systems', row('visual')), false)
  assert.equal(showDetails('systems', row('visual', { details: 'محفوظ' })), true)
  assert.equal(showDetails('therapies', row('plex')), true)
  assert.equal(showDetails('therapies', row('none')), false)
})

test('dose rules: per therapy, no mg/day for PLEX or IVIG unless already saved, limits checked, nothing copied', () => {
  assert.equal(doseApplies('iv_methylprednisolone'), true)
  assert.equal(doseApplies('plex'), false)
  assert.equal(doseApplies('ivig'), false)
  const base = { ...emptyForm(), onset_date: '2026-06-01' }
  const ok = validateForm({ ...base, therapies: [row('iv_methylprednisolone', { dose: '1000', duration: '5' }), row('oral_steroid')] }, TODAY)
  assert.deepEqual(ok, {})
  const plex = validateForm({ ...base, therapies: [row('plex', { dose: '5' })] }, TODAY)
  assert.ok(plex['therapies.plex'])
  const kept = validateForm({ ...base, therapies: [row('ivig', { dose: '400' })] }, TODAY, { therapies: [row('ivig', { dose: '400' })], otherFindings: false })
  assert.deepEqual(kept, {}, 'a historical value is kept as it is')
  assert.ok(validateForm({ ...base, therapies: [row('oral_steroid', { dose: '12.25' })] }, TODAY)['therapies.oral_steroid'])
  assert.ok(validateForm({ ...base, therapies: [row('oral_steroid', { dose: '-1' })] }, TODAY)['therapies.oral_steroid'])
  assert.ok(validateForm({ ...base, therapies: [row('oral_steroid', { duration: '70000' })] }, TODAY)['therapies.oral_steroid'])
  assert.ok(validateForm({ ...base, therapies: [row('oral_steroid', { duration: '2.5' })] }, TODAY)['therapies.oral_steroid'])
  const body = toBody({ ...base, therapies: [row('iv_methylprednisolone', { dose: '1000' }), row('oral_steroid')] })
  assert.deepEqual(body.therapies.map((t) => [t.therapy, t.dose_mg_per_day, t.duration_days]), [
    ['iv_methylprednisolone', 1000, null],
    ['oral_steroid', null, null],
  ])
})

test('editing one therapy keeps the others with their values', () => {
  const rows = [row('iv_methylprednisolone', { dose: '1000', duration: '3', details: 'أ' }), row('oral_steroid', { duration: '10' })]
  const next = updateRow(rows, 'oral_steroid', { details: 'ب' })
  assert.deepEqual(next[0], rows[0])
  assert.deepEqual(next[1], row('oral_steroid', { duration: '10', details: 'ب' }))
})

test('EDSS: 0 and 1.0 to 10.0 by 0.5; during needs the assessment date; other findings need it too', () => {
  const base = { ...emptyForm(), onset_date: '2026-06-01' }
  assert.deepEqual(validateForm({ ...base, edss_before: '0' }, TODAY), {})
  assert.ok(validateForm({ ...base, edss_before: '0.5' }, TODAY).edss_before)
  assert.ok(validateForm({ ...base, edss_before: '10.5' }, TODAY).edss_before)
  assert.ok(validateForm({ ...base, edss_during: '3.0' }, TODAY).assessment_date)
  assert.deepEqual(validateForm({ ...base, edss_during: '3.0', assessment_date: '2026-06-03' }, TODAY), {})
  assert.deepEqual(validateForm({ ...base, assessment_date: '2026-06-03' }, TODAY), {}, 'a date without EDSS is fine')
  assert.ok(validateForm(base, TODAY, { therapies: [], otherFindings: true }).assessment_date)
})

test('dates: onset required, nothing in the future, improvement and recovery not before onset', () => {
  assert.ok(validateForm(emptyForm(), TODAY).onset_date)
  const base = { ...emptyForm(), onset_date: '2026-06-10' }
  assert.ok(validateForm({ ...base, onset_date: '2026-07-01' }, TODAY).onset_date)
  assert.ok(validateForm({ ...base, improvement_date: '2026-06-09' }, TODAY).improvement_date)
  assert.ok(validateForm({ ...base, recovery_date: '2026-06-01' }, TODAY).recovery_date)
  assert.deepEqual(validateForm({ ...base, improvement_date: '2026-06-10', recovery_date: '2026-06-12' }, TODAY), {})
  assert.deepEqual(validateForm({ ...base, assessment_date: '2026-06-01' }, TODAY), {}, 'no new rule between the assessment and the onset')
  assert.ok(validateForm({ ...base, triggers: [row('none'), row('vaccine')] }, TODAY).triggers)
})

test('removing a saved choice with details, a dose or a duration is reported for a warning', () => {
  const base = formFromRecord(record({
    systems: [{ neuro_system: 'other', details: 'وصف' }],
    therapies: [{ therapy: 'iv_methylprednisolone', dose_mg_per_day: 1000, duration_days: 5, details: null }, { therapy: 'oral_steroid', dose_mg_per_day: null, duration_days: null, details: null }],
  }))
  assert.deepEqual(removedWithDetails(base, base), [])
  const dropped = { ...base, systems: [], therapies: base.therapies.filter((t) => t.code !== 'oral_steroid') }
  assert.deepEqual(removedWithDetails(base, dropped).map((r) => `${r.list}:${r.code}`), ['systems:other'], 'a bare choice needs no warning')
  const cleared = { ...base, therapies: updateRow(base.therapies, 'iv_methylprednisolone', { dose: '' }) }
  assert.deepEqual(removedWithDetails(base, cleared).map((r) => `${r.list}:${r.code}`), ['therapies:iv_methylprednisolone'])
})

test('the historical treatment link stays listed even when deleted, denied or missing from the list', () => {
  const linked = { id: 9, name: 'Synthetic-DMT', deleted: true, start: '2025-01-01', stop: '2026-01-01' }
  const options = treatmentOptions(undefined, linked)
  assert.equal(options.length, 1)
  assert.equal(options[0].id, 9)
  assert.match(options[0].note, /محذوف/)
  const listed = treatmentOptions([{ id: 3, medication_name: 'Other-DMT', start_date: '2024-01-01', stop_date: null }], { ...linked, deleted: false })
  assert.deepEqual(listed.map((o) => o.id), [9, 3])
  assert.equal(listed[1].note, 'بدأ 2024-01-01')
  assert.deepEqual(treatmentOptions([], null), [], 'no current treatment is assumed')
})

test('three-way merge keeps independent edits on both sides', () => {
  const base = formFromRecord(record({ triggers: [{ trigger_factor: 'vaccine', details: null }] }))
  const mine = { ...base, notes: 'ملاحظتي', therapies: [row('oral_steroid', { duration: '5' })] }
  const theirs = { ...base, severity: 'moderate', triggers: [...base.triggers, row('severe_stress')] }
  const plan = planMerge(relapseUnits(base), relapseUnits(mine), relapseUnits(theirs))
  assert.deepEqual(plan.conflicts, [])
  const merged = formFromUnits(applyMerge(relapseUnits(mine), relapseUnits(theirs), plan, {}))
  assert.equal(merged.notes, 'ملاحظتي')
  assert.equal(merged.severity, 'moderate')
  assert.deepEqual(merged.triggers.map((t) => t.code), ['severe_stress', 'vaccine'])
  assert.deepEqual(merged.therapies, [row('oral_steroid', { duration: '5' })])
})

test('deleting a therapy here while the other side edits its dose is an explicit conflict', () => {
  const base = formFromRecord(record({ therapies: [{ therapy: 'iv_methylprednisolone', dose_mg_per_day: 500, duration_days: 3, details: null }] }))
  const mine = { ...base, therapies: [] }
  const theirs = { ...base, therapies: updateRow(base.therapies, 'iv_methylprednisolone', { dose: '1000' }) }
  const plan = planMerge(relapseUnits(base), relapseUnits(mine), relapseUnits(theirs))
  assert.deepEqual(plan.conflicts, ['therapies:iv_methylprednisolone'])
  assert.equal(applyMerge(relapseUnits(mine), relapseUnits(theirs), plan, {}), null, 'nothing is decided silently')
  const kept = formFromUnits(applyMerge(relapseUnits(mine), relapseUnits(theirs), plan, { 'therapies:iv_methylprednisolone': 'theirs' }))
  assert.equal(kept.therapies[0].dose, '1000')
  const removed = formFromUnits(applyMerge(relapseUnits(mine), relapseUnits(theirs), plan, { 'therapies:iv_methylprednisolone': 'mine' }))
  assert.deepEqual(removed.therapies, [])
})

test('none against an added choice groups the whole list into one conflict, never a contradictory list', () => {
  const base = formFromRecord(record())
  const mine = { ...base, triggers: [row('none')] }
  const theirs = { ...base, triggers: [row('infection_fever')] }
  const grouped = exclusiveClashes(base, mine, theirs)
  assert.deepEqual(grouped, ['triggers'])
  const units = [base, mine, theirs].map((form) => relapseUnits(form, grouped))
  const plan = planMerge(...units)
  assert.deepEqual(plan.conflicts, ['triggers:*'])
  const chosen = formFromUnits(applyMerge(units[1], units[2], plan, { 'triggers:*': 'mine' }))
  assert.deepEqual(chosen.triggers.map((t) => t.code), ['none'])
  assert.deepEqual(exclusiveClashes(base, { ...base, triggers: [row('vaccine')] }, theirs), [], 'two ordinary additions merge')
})

test('the assessment date and EDSS during are one unit', () => {
  const base = formFromRecord(record({ assessment_date: '2026-06-02', edss_during: 3 }))
  const mine = { ...base, edss_during: '3.5' }
  const theirs = { ...base, assessment_date: '2026-06-03' }
  const plan = planMerge(relapseUnits(base), relapseUnits(mine), relapseUnits(theirs))
  assert.deepEqual(plan.conflicts, ['assessment'])
})

test('round 2: spaces in place of saved details, a dose or a duration are a removal that needs confirming, never a silent clear', () => {
  const base = formFromRecord(record({ systems: [{ neuro_system: 'other', details: 'تفصيل اصطناعي' }], therapies: [{ therapy: 'oral_steroid', dose_mg_per_day: 60, duration_days: 5, details: null }] }))
  const spaced = { ...base, systems: updateRow(base.systems, 'other', { details: '   ' }), therapies: updateRow(base.therapies, 'oral_steroid', { duration: ' ' }) }
  assert.equal(toBody(spaced).systems[0].details, null, 'spaces are sent as empty')
  assert.deepEqual(removedWithDetails(base, spaced), [
    { list: 'systems', code: 'other' },
    { list: 'therapies', code: 'oral_steroid' },
  ])
  // مسافات في حقل لم يكن فيه شيء: لا شيء يُزال
  const fresh = formFromRecord(record({ systems: [{ neuro_system: 'visual', details: null }] }))
  assert.deepEqual(removedWithDetails(fresh, { ...fresh, systems: updateRow(fresh.systems, 'visual', { details: '  ' }) }), [])
})

test('round 2: saved values on none are sent unchanged, never erased or added to; a saved mixed list may only shrink', () => {
  const saved = record({
    triggers: [{ trigger_factor: 'none', details: null }, { trigger_factor: 'vaccine', details: null }],
    therapies: [{ therapy: 'none', dose_mg_per_day: null, duration_days: 2, details: 'قيمة تاريخية' }],
  })
  const base = formFromRecord(saved)
  const facts = { therapies: base.therapies, triggers: base.triggers, otherFindings: false }
  assert.deepEqual(toBody(base).therapies, [{ therapy: 'none', dose_mg_per_day: null, duration_days: 2, details: 'قيمة تاريخية' }])
  assert.equal(showDetails('therapies', base.therapies[0]), true)
  assert.deepEqual(validateForm(base, TODAY, facts), {}, 'the saved record stays editable')
  assert.ok(savedAsSent({ ...saved, revision: 'r2' }, { ...toBody(base), revision: 'r1' }))

  const changed = { ...base, therapies: updateRow(base.therapies, 'none', { details: 'قيمة جديدة' }) }
  assert.match(validateForm(changed, TODAY, facts)['therapies.none'], /لا تُسجَّل له/)
  const cleared = { ...base, therapies: updateRow(base.therapies, 'none', { details: '', duration: '' }) }
  assert.deepEqual(validateForm(cleared, TODAY, facts), {})
  assert.deepEqual(removedWithDetails(base, cleared), [{ list: 'therapies', code: 'none' }])
  // لا قيمة جديدة لـ«لا يوجد» في سجل لم تكن فيه
  assert.match(validateForm({ ...emptyForm(), onset_date: '2026-06-01', therapies: [row('none', { duration: '3' })] }, TODAY)['therapies.none'], /لا تُسجَّل له/)

  const added = { ...base, triggers: [...base.triggers, row('severe_stress')] }
  assert.match(validateForm(added, TODAY, facts).triggers, /لا يُجمع/)
  assert.deepEqual(validateForm({ ...base, triggers: [row('none')] }, TODAY, facts), {})
})

test('round 3: none in triggers takes no new details, keeps or clears saved ones field by field; historical PLEX/IVIG doses read as historical', () => {
  const base = formFromRecord(
    record({
      triggers: [{ trigger_factor: 'none', details: 'تفصيل تاريخي' }],
      therapies: [{ therapy: 'none', dose_mg_per_day: null, duration_days: 2, details: 'قيمة تاريخية' }],
    }),
  )
  const facts = { therapies: base.therapies, triggers: base.triggers, otherFindings: false }
  assert.deepEqual(validateForm(base, TODAY, facts), {})
  assert.match(validateForm({ ...base, triggers: updateRow(base.triggers, 'none', { details: 'تغيير' }) }, TODAY, facts)['triggers.none'], /لا تُسجَّل له/)
  assert.deepEqual(validateForm({ ...base, triggers: updateRow(base.triggers, 'none', { details: '' }), therapies: updateRow(base.therapies, 'none', { details: '' }) }, TODAY, facts), {}, 'clearing one field keeps the other')
  assert.match(validateForm({ ...emptyForm(), onset_date: '2026-06-01', triggers: [row('none', { details: 'جديد' })] }, TODAY)['triggers.none'], /لا تُسجَّل له/)

  assert.equal(doseText('ivig', 400), '400 ملغ/يوم (قيمة تاريخية)')
  assert.equal(doseText('plex', '250'), '250 ملغ/يوم (قيمة تاريخية)')
  assert.equal(doseText('other', 20), '20 ملغ/يوم', 'other takes a dose when the unit applies')
  assert.equal(doseText('oral_steroid', null), '')
})

test('round 4: moving the linked assessment is confirmed from its actual saved date, only when saving really changes it', () => {
  const saved = (values) => record({ assessment_has_other_findings: true, assessment_record_date: '2026-06-02', ...values })
  // 1. التاريخان مختلفان في بيانات سابقة: النقل من تاريخ التقييم الفعلي
  assert.deepEqual(assessmentDateMove(saved({ assessment_date: '2026-06-03' }), { assessment_date: '2026-06-05' }), { from: '2026-06-02', to: '2026-06-05' })
  // 2. تاريخ تقييم الانتكاسة فارغ والتقييم مؤرَّخ: لا يُتجاوز التأكيد
  assert.deepEqual(assessmentDateMove(saved({ assessment_date: null }), { assessment_date: '2026-06-05' }), { from: '2026-06-02', to: '2026-06-05' })
  // 3. التاريخ الجديد هو تاريخ التقييم الفعلي: لا نقل
  assert.equal(assessmentDateMove(saved({ assessment_date: '2026-06-03' }), { assessment_date: '2026-06-02' }), null)
  // 4. تعديل معلومة أخرى (التاريخ كما هو): لا نقل، والتقييم يبقى 2026-06-02 (الخادم لا يغيّره)
  const base = formFromRecord(saved({ assessment_date: '2026-06-03' }))
  assert.equal(assessmentDateMove(saved({ assessment_date: '2026-06-03' }), { ...base, notes: 'ملاحظة اصطناعية' }), null)
  // 5. تقييم بلا نتائج أخرى غير EDSS: السلوك القائم بلا تأكيد
  assert.equal(assessmentDateMove(record({ assessment_date: '2026-06-03', assessment_record_date: '2026-06-03', edss_during: 3 }), { assessment_date: '2026-06-05' }), null)
  // تاريخ فارغ ليس نقلاً، والتحقق يطلبه ما دامت للتقييم نتائج أخرى
  assert.equal(assessmentDateMove(saved({ assessment_date: '2026-06-03' }), { assessment_date: '' }), null)
  assert.match(validateForm({ ...base, assessment_date: '' }, TODAY, { therapies: [], otherFindings: true }).assessment_date, /لازم/)
  assert.equal(assessmentDateMove(null, { assessment_date: '2026-06-05' }), null)
})
