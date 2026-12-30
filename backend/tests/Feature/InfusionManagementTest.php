<?php

namespace Tests\Feature;

use App\Http\Resources\InfusionResource;
use App\Models\Appointment;
use App\Models\Infusion;
use App\Models\LabPanel;
use App\Models\NeuroAssessment;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** 3.3 جلسات تسريب Rituximab (5B): القيم والقوائم والتقييم والتحاليل والبصمة ومنع التكرار والحذف والصلاحيات */
class InfusionManagementTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    private array $treatment;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->patient = $this->patient();
        $this->actingAsRole('doctor');
        $this->treatment = $this->rituximab(['start_date' => '2026-01-01']);
        $this->actingAsRole('nurse');
    }

    public function test_a_full_infusion_keeps_every_answer_zeros_negatives_and_nulls(): void
    {
        $infusion = $this->infusion($this->full());

        $row = DB::table('infusions')->find($infusion['id']);
        $this->assertEquals([2, 1000, 'late', 4], [$row->cycle_number, $row->dose_mg, $row->timing, $row->delay_days]);
        // «لا» محفوظة كـ false، وما لم يُجب عنه يبقى null (لا يُفترض «لا»)
        $this->assertEquals([0, null, 0, 1], [$row->disease_activity_since_last, $row->recent_infection, $row->dose_completed, $row->had_reaction]);
        $this->assertSame([false, null, false, true], [$infusion['disease_activity_since_last'], $infusion['recent_infection'], $infusion['dose_completed'], $infusion['had_reaction']]);
        $this->assertEquals(['reaction', 'moderate', 1, 0], [$row->incomplete_reason, $row->reaction_severity, $row->was_stopped, $row->was_resumed]);
        $this->assertEqualsCanonicalizing([['premedication' => 'other', 'details' => 'دواء اصطناعي'], ['premedication' => 'steroid', 'details' => 'جرعة اصطناعية']], $infusion['premedications']);
        $this->assertEqualsCanonicalizing([['reaction' => 'fever', 'details' => null], ['reaction' => 'other', 'details' => 'وصف اصطناعي']], $infusion['reactions']);
        $this->assertEqualsCanonicalizing([['action' => 'slow_rate'], ['action' => 'medication']], $infusion['actions']);

        // EDSS صفر محفوظ في تقييم واحد مرتبط بالجلسة وبتاريخها
        $this->assertSame(1, NeuroAssessment::count());
        $this->assertEquals(['infusion', 0, '2026-06-15', $infusion['id']], [$infusion['assessment']['context'], $infusion['assessment']['edss'], $infusion['assessment']['assessment_date'], $infusion['assessment']['infusion_id']]);

        // التحاليل في نظام التحاليل: تحليل واحد بسياق infusion مرتبط بالجلسة، والصفر قيمة
        $panel = LabPanel::sole();
        $this->assertSame(['infusion', $infusion['id'], '2026-06-15'], [$panel->context, $panel->infusion_id, $panel->panel_date->toDateString()]);
        $this->assertEquals([['code' => 'WBC', 'value' => 4.5], ['code' => 'ANC', 'value' => 2.1], ['code' => 'ALC', 'value' => 0]], $infusion['lab_results']);
        $this->assertSame(0.0, (float) DB::table('lab_results')->where('test_id', DB::table('lab_tests')->where('code', 'ALC')->value('id'))->value('numeric_value'));
        $this->assertSame($panel->id, $infusion['lab_panel_id']);

        $this->assertEquals(['id' => $this->treatment['id'], 'line_number' => null, 'is_current' => true, 'stop_reason' => null, 'medication_name' => 'Rituximab', 'start_date' => '2026-01-01', 'stop_date' => null], $infusion['treatment']);
        $this->assertSame('2026-12-15', $infusion['next_appointment']['appointment_date']);
        $this->assertSame(64, strlen($infusion['revision']));

        $this->assertEquals([[
            'id' => $infusion['id'], 'treatment_id' => $this->treatment['id'], 'cycle_number' => 2, 'dose_mg' => 1000, 'timing' => 'late', 'delay_days' => 4,
            'dose_completed' => false, 'had_reaction' => true, 'reaction_severity' => 'moderate', 'next_dose_decision' => 'give', 'infusion_date' => '2026-06-15', 'edss' => 0,
        ]], $this->getJson($this->url('infusions'))->assertOk()->json('data'));
    }

    public function test_the_list_costs_the_same_queries_for_one_infusion_or_many(): void
    {
        $this->infusion(['infusion_date' => '2026-03-01', 'assessment' => ['edss' => 2]]);
        $one = $this->queriesFor(fn () => $this->getJson($this->url('infusions'))->assertOk());
        foreach (['2026-04-01', '2026-05-01', '2026-06-01'] as $date) {
            $this->infusion(['infusion_date' => $date, 'assessment' => ['edss' => 2.5]]);
        }
        $this->assertSame($one, $this->queriesFor(fn () => $this->getJson($this->url('infusions'))->assertJsonCount(4, 'data')));
    }

    #[DataProvider('invalidInfusions')]
    public function test_invalid_values_are_refused_and_nothing_is_saved(array $values, string $field): void
    {
        $this->postJson($this->url('infusions'), $values + ['treatment_id' => $this->treatment['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors($field);
        $this->assertSame([0, 0, 0], [Infusion::withTrashed()->count(), LabPanel::withTrashed()->count(), NeuroAssessment::withTrashed()->count()]);
    }

    public static function invalidInfusions(): array
    {
        return [
            'free dose' => [['dose_mg' => 750], 'dose_mg'],
            'cycle zero' => [['cycle_number' => 0], 'cycle_number'],
            'cycle above 200' => [['cycle_number' => 201], 'cycle_number'],
            'delay without late' => [['timing' => 'on_time', 'delay_days' => 3], 'delay_days'],
            'delay above limit' => [['timing' => 'late', 'delay_days' => 3651], 'delay_days'],
            'future date' => [['infusion_date' => '2026-06-16'], 'infusion_date'],
            'before the treatment' => [['infusion_date' => '2025-12-31'], 'infusion_date'],
            'reason with a complete dose' => [['dose_completed' => true, 'incomplete_reason' => 'other'], 'incomplete_reason'],
            'reactions without a reaction' => [['had_reaction' => false, 'reactions' => [['reaction' => 'fever']]], 'reactions'],
            'severity unanswered reaction' => [['reaction_severity' => 'mild'], 'reaction_severity'],
            'resumed without a stop' => [['had_reaction' => true, 'was_stopped' => false, 'was_resumed' => true], 'was_resumed'],
            'same reaction twice' => [['had_reaction' => true, 'reactions' => [['reaction' => 'rash'], ['reaction' => 'rash']]], 'reactions.1.reaction'],
            'same premedication twice' => [['premedications' => [['premedication' => 'steroid'], ['premedication' => 'steroid']]], 'premedications.1.premedication'],
            'long premedication details' => [['premedications' => [['premedication' => 'other', 'details' => str_repeat('x', 256)]]], 'premedications.0.details'],
            'effects details without effects' => [['post_infusion_effects' => false, 'post_infusion_effects_details' => 'x'], 'post_infusion_effects_details'],
            'effects details above 500' => [['post_infusion_effects' => true, 'post_infusion_effects_details' => str_repeat('x', 501)], 'post_infusion_effects_details'],
            'reason with give' => [['next_dose_decision' => 'give', 'postpone_stop_reason' => 'x'], 'postpone_stop_reason'],
            'next appointment after stop' => [['next_dose_decision' => 'stop', 'next_appointment' => ['appointment_date' => '2026-12-15']], 'next_appointment.appointment_date'],
            'next appointment not after' => [['next_appointment' => ['appointment_date' => '2026-06-15']], 'next_appointment.appointment_date'],
            'edss half' => [['assessment' => ['edss' => 0.5]], 'assessment.edss'],
            'lab outside the session tests' => [['lab_results' => [['code' => 'HB', 'value' => 12]]], 'lab_results.0.code'],
            'negative lab' => [['lab_results' => [['code' => 'WBC', 'value' => -1]]], 'lab_results.0.value'],
            'lab unit' => [['lab_results' => [['code' => 'WBC', 'value' => 4500]]], 'lab_results.0.value'],
            'neutrophils above white cells' => [['lab_results' => [['code' => 'WBC', 'value' => 3], ['code' => 'ANC', 'value' => 5]]], 'lab_results.1.value'],
        ];
    }

    public function test_the_treatment_must_be_this_patients_rituximab(): void
    {
        $this->actingAsRole('doctor');
        $fingolimod = $this->postJson($this->url('treatments'), ['medication_id' => $this->medication('Fingolimod'), 'is_current' => true])->assertCreated()->json('data');
        $stranger = $this->patient();
        $theirs = $this->postJson("/api/patients/$stranger/treatments", ['medication_id' => $this->medication('Rituximab'), 'is_current' => true, 'rituximab' => ['target_disease' => 'ms']])->assertCreated()->json('data');
        $this->actingAsRole('nurse');

        foreach ([$fingolimod['id'], $theirs['id'], 999999] as $treatment) {
            $this->postJson($this->url('infusions'), ['treatment_id' => $treatment, 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors('treatment_id');
        }
        $this->assertSame(0, Infusion::count());
    }

    public function test_one_infusion_per_patient_day(): void
    {
        $this->infusion();
        $this->postJson($this->url('infusions'), ['treatment_id' => $this->treatment['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors('infusion_date');
        $other = $this->infusion(['infusion_date' => '2026-06-01']);
        $this->putJson($this->url("infusions/$other[id]"), ['infusion_date' => '2026-06-15'] + $this->form($other))->assertJsonValidationErrors('infusion_date');
        $this->assertSame(2, Infusion::count());
    }

    public function test_editing_only_the_notes_keeps_every_other_value_and_writes_no_lab_or_assessment_again(): void
    {
        $infusion = $this->infusion($this->full());
        $panel = LabPanel::sole();
        $audits = DB::table('audit_logs')->whereIn('table_name', ['lab_panels', 'lab_results', 'neuro_assessments', 'appointments'])->count();

        $saved = $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => "ملاحظة جديدة\nبسطر ثانٍ"] + $this->form($infusion))->assertOk()->json('data');

        $same = fn (array $record) => Arr::except($record, ['notes', 'revision', 'updated_at', 'assessment']);
        $this->assertSame($same($infusion), $same($saved));
        $this->assertSame("ملاحظة جديدة\nبسطر ثانٍ", $saved['notes']);
        $this->assertSame([1, 1, 1], [LabPanel::count(), NeuroAssessment::count(), Appointment::where('source_infusion_id', $infusion['id'])->count()]);
        $this->assertEquals($panel->fresh()->updated_at, $panel->updated_at, 'the lab panel is not rewritten');
        $this->assertSame($audits, DB::table('audit_logs')->whereIn('table_name', ['lab_panels', 'lab_results', 'neuro_assessments', 'appointments'])->count());
        $this->assertNotSame($infusion['revision'], $saved['revision']);
    }

    public function test_a_stale_revision_is_refused_for_edit_and_delete_without_any_write(): void
    {
        $infusion = $this->infusion($this->full());
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'من محطة أخرى'] + $this->form($infusion))->assertOk();

        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'نسخة قديمة', 'dose_mg' => 500] + $this->form($infusion))
            ->assertConflict()->assertJsonPath('reason', 'infusion_changed');
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=$infusion[revision]"))->assertConflict()->assertJsonPath('reason', 'infusion_changed');
        $this->assertSame(['من محطة أخرى', 1000], [Infusion::find($infusion['id'])->notes, (int) Infusion::find($infusion['id'])->dose_mg]);

        // تغيير سجل مرتبط فقط (الاستقبال نقل الموعد القادم، أو عُدّل تحليلها من سجل التحاليل) يغيّر البصمة
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $next = Appointment::where('source_infusion_id', $infusion['id'])->sole();
        $this->putJson("/api/appointments/$next->id", ['appointment_type' => 'infusion', 'appointment_date' => '2026-12-20', 'visit_type' => null, 'appointment_time' => null, 'notes' => null, 'revision' => $next->revision()])->assertOk();
        $this->assertNotSame($opened['revision'], Infusion::find($infusion['id'])->revision());
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->putJson($this->url("labs/$opened[lab_panel_id]"), ['panel_date' => '2026-06-15', 'context' => 'infusion', 'infusion_id' => $infusion['id'], 'treatment_id' => null,
            'recent_infection' => null, 'recent_infection_details' => null, 'other_tests' => null, 'interpretation' => null, 'results' => [['code' => 'WBC', 'value' => 5]],
            'revision' => $this->getJson($this->url("labs/$opened[lab_panel_id]"))->json('data.revision')])->assertOk();
        $this->assertNotSame($opened['revision'], Infusion::find($infusion['id'])->revision());
    }

    public function test_the_same_attempt_key_returns_the_same_infusion_and_a_different_body_is_refused(): void
    {
        $key = ['Idempotency-Key' => 'infusion-attempt-0001'];
        $body = $this->full() + ['treatment_id' => $this->treatment['id'], 'infusion_date' => '2026-06-15'];
        $first = $this->postJson($this->url('infusions'), $body, $key)->assertCreated()->json('data');
        $again = $this->postJson($this->url('infusions'), $body, $key)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->json('data');

        $this->assertSame($first['id'], $again['id']);
        $this->postJson($this->url('infusions'), ['notes' => 'غير'] + $body, $key)->assertJsonValidationErrors('idempotency_key');
        $this->assertSame([1, 1, 1, 1], [Infusion::count(), NeuroAssessment::count(), LabPanel::count(), Appointment::where('source_infusion_id', $first['id'])->count()]);
    }

    public function test_lab_results_are_kept_in_one_panel_and_other_results_of_that_panel_are_not_touched(): void
    {
        $infusion = $this->infusion(['lab_results' => [['code' => 'WBC', 'value' => 4]]]);
        $panel = LabPanel::sole();
        // نتيجة أخرى في التحليل نفسه سُجّلت من سجل التحاليل
        $panel->results()->create(['test_id' => DB::table('lab_tests')->where('code', 'HB')->value('id'), 'numeric_value' => 12.5]);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');

        $this->putJson($this->url("infusions/$infusion[id]"), ['lab_results' => [['code' => 'WBC', 'value' => 6], ['code' => 'ALC', 'value' => 0]]] + $this->form($opened))->assertOk();
        $this->assertSame(1, LabPanel::count());
        $this->assertEqualsCanonicalizing(['WBC' => 6.0, 'ALC' => 0.0, 'HB' => 12.5], $this->resultsOf($panel->id));

        // إفراغ تحاليل الجلسة لا يحذف نتيجة لا تخصها
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->putJson($this->url("infusions/$infusion[id]"), ['lab_results' => []] + $this->form($opened))->assertOk()->assertJsonPath('data.lab_results', []);
        $this->assertSame(['HB' => 12.5], $this->resultsOf($panel->id));
        $this->assertNull($panel->fresh()->deleted_at);

        // تحليل لم يبق فيه شيء يُحذف حذفاً مؤرشفاً، ولا يُنشأ تحليل فارغ
        $plain = $this->infusion(['infusion_date' => '2026-06-01', 'lab_results' => [['code' => 'ANC', 'value' => 1]]]);
        $this->putJson($this->url("infusions/$plain[id]"), ['lab_results' => []] + $this->form($plain))->assertOk();
        $this->assertSame(1, LabPanel::onlyTrashed()->where('infusion_id', $plain['id'])->count());
        $this->infusion(['infusion_date' => '2026-05-01']);
        $this->assertSame(2, LabPanel::withTrashed()->count());
    }

    public function test_the_response_and_its_revision_come_from_one_current_reading_not_the_model_handed_in(): void
    {
        $saved = $this->infusion($this->full());
        // نسخة قديمة بعلاقاتها، ثم تعديل من «محطة أخرى» قبل بناء المورد
        $stale = Infusion::with([...Infusion::LISTS, 'assessment', 'labPanels.results.test'])->find($saved['id']);
        DB::table('infusions')->where('id', $saved['id'])->update(['notes' => 'تعديل متزامن اصطناعي']);
        DB::table('infusion_premedications')->where('infusion_id', $saved['id'])->where('premedication', 'other')->delete();
        DB::table('lab_results')->where('test_id', DB::table('lab_tests')->where('code', 'WBC')->value('id'))->update(['numeric_value' => 7]);

        $data = (new InfusionResource($stale))->resolve(request());
        $this->assertSame('تعديل متزامن اصطناعي', $data['notes']);
        $this->assertCount(1, $data['premedications']);
        $this->assertEquals(7, collect($data['lab_results'])->firstWhere('code', 'WBC')['value']);
        $this->assertSame(Infusion::find($saved['id'])->revision(), $data['revision'], 'the revision belongs to the data returned');
        $this->assertNotSame($saved['revision'], $data['revision']);
        // البيانات المعادة وبصمتها نسخة واحدة: التعديل بها يُقبل، وبالقديمة يُرفض
        $this->putJson($this->url("infusions/$saved[id]"), ['notes' => 'بعد المراجعة'] + $this->form($saved))->assertConflict()->assertJsonPath('reason', 'infusion_changed');
        $this->putJson($this->url("infusions/$saved[id]"), ['notes' => 'بعد المراجعة'] + $this->form($data))->assertOk();
    }

    public function test_a_notes_only_edit_never_moves_or_rewrites_a_linked_panel_of_another_date(): void
    {
        $infusion = $this->infusion();
        // تحليل ربطه سجل التحاليل بالجلسة بتاريخ قبلها: ليس تحليل يومها
        $earlier = LabPanel::create(['patient_id' => $this->patient, 'context' => 'infusion', 'infusion_id' => $infusion['id'], 'panel_date' => '2026-06-10']);
        $earlier->results()->createMany([['test_id' => $this->labTestId('WBC'), 'numeric_value' => 3], ['test_id' => $this->labTestId('HB'), 'numeric_value' => 11]]);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->assertJsonPath('data.lab_results', [])->assertJsonPath('data.lab_panel_id', null)->json('data');

        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'ملاحظة فقط'] + $this->form($opened))->assertOk();
        $this->assertSame('2026-06-10', $earlier->fresh()->panel_date->toDateString());
        $this->assertEqualsCanonicalizing(['WBC' => 3.0, 'HB' => 11.0], $this->resultsOf($earlier->id));
        $this->assertSame(1, LabPanel::count(), 'no new panel for an unchanged empty CBC');
    }

    public function test_emptying_the_cbc_never_archives_a_panel_that_keeps_an_interpretation(): void
    {
        $infusion = $this->infusion(['lab_results' => [['code' => 'WBC', 'value' => 4]]]);
        $panel = LabPanel::sole();
        $panel->update(['interpretation' => 'تفسير اصطناعي', 'recent_infection_details' => null]);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');

        $this->putJson($this->url("infusions/$infusion[id]"), ['lab_results' => []] + $this->form($opened))->assertOk()->assertJsonPath('data.lab_results', []);
        $this->assertNull($panel->fresh()->deleted_at);
        $this->assertSame('تفسير اصطناعي', $panel->fresh()->interpretation);
        $this->assertSame([], $this->resultsOf($panel->id));
    }

    public function test_two_panels_on_the_session_day_are_never_picked_arbitrarily(): void
    {
        $infusion = $this->infusion(['lab_results' => [['code' => 'WBC', 'value' => 4]]]);
        $first = LabPanel::sole();
        $second = LabPanel::create(['patient_id' => $this->patient, 'context' => 'infusion', 'infusion_id' => $infusion['id'], 'panel_date' => '2026-06-15']);
        $second->results()->create(['test_id' => $this->labTestId('WBC'), 'numeric_value' => 7]);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))
            ->assertJsonPath('data.lab_results', [])->assertJsonPath('data.lab_panel_id', null)->assertJsonPath('data.day_labs_ambiguous', true)->json('data');

        // تعديل الملاحظات يمر دون لمس أي من التحليلين
        $opened = $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'ملاحظة'] + $this->form($opened))->assertOk()->json('data');
        // أما تعديل القيم فلا يُعرف تحليله: 422 ولا كتابة
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'لن تُحفظ', 'lab_results' => [['code' => 'WBC', 'value' => 5]]] + $this->form($opened))
            ->assertUnprocessable()->assertJsonValidationErrors('lab_results');
        $this->assertSame(['WBC' => 4.0], $this->resultsOf($first->id));
        $this->assertSame(['WBC' => 7.0], $this->resultsOf($second->id));
        $this->assertSame('ملاحظة', Infusion::find($infusion['id'])->notes);
    }

    public function test_changing_the_session_date_moves_only_a_cbc_only_panel_and_refuses_one_with_other_results(): void
    {
        $only = $this->infusion(['infusion_date' => '2026-06-01', 'lab_results' => [['code' => 'WBC', 'value' => 4]]]);
        $moved = $this->putJson($this->url("infusions/$only[id]"), ['infusion_date' => '2026-06-02'] + $this->form($only))->assertOk()->json('data');
        $this->assertEquals([['code' => 'WBC', 'value' => 4]], $moved['lab_results']);
        $this->assertSame('2026-06-02', LabPanel::where('infusion_id', $only['id'])->sole()->panel_date->toDateString());

        $mixed = $this->infusion(['lab_results' => [['code' => 'WBC', 'value' => 5]]]);
        $panel = LabPanel::where('infusion_id', $mixed['id'])->sole();
        $panel->results()->create(['test_id' => $this->labTestId('HB'), 'numeric_value' => 12.5]);
        $opened = $this->getJson($this->url("infusions/$mixed[id]"))->json('data');
        $this->putJson($this->url("infusions/$mixed[id]"), ['infusion_date' => '2026-06-14', 'notes' => 'لن تُحفظ'] + $this->form($opened))
            ->assertUnprocessable()->assertJsonValidationErrors('infusion_date');
        $this->assertSame('2026-06-15', $panel->fresh()->panel_date->toDateString());
        $this->assertEqualsCanonicalizing(['WBC' => 5.0, 'HB' => 12.5], $this->resultsOf($panel->id));
        $this->assertSame('2026-06-15', Infusion::find($mixed['id'])->infusion_date->toDateString());
    }

    public function test_moving_the_session_onto_an_unseen_linked_panel_never_writes_into_it(): void
    {
        $infusion = $this->infusion(['infusion_date' => '2026-06-10', 'notes' => 'ملاحظة أصلية']);
        // تحليل ربطه سجل التحاليل بالجلسة في يوم آخر، فيه HB وحده: لم يُعرض في الجلسة
        $hb = LabPanel::create(['patient_id' => $this->patient, 'context' => 'infusion', 'infusion_id' => $infusion['id'], 'panel_date' => '2026-06-12']);
        $hb->results()->create(['test_id' => $this->labTestId('HB'), 'numeric_value' => 12.5]);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->assertJsonPath('data.lab_results', [])->json('data');
        $panelBefore = DB::table('lab_panels')->where('id', $hb->id)->first();
        $infusionBefore = DB::table('infusions')->where('id', $infusion['id'])->first();

        $this->putJson($this->url("infusions/$infusion[id]"), ['infusion_date' => '2026-06-12', 'notes' => 'لن تُحفظ', 'lab_results' => [['code' => 'WBC', 'value' => 5]]] + $this->form($opened))
            ->assertUnprocessable()->assertJsonValidationErrors('lab_results');

        $this->assertSame(['HB' => 12.5], $this->resultsOf($hb->id));
        $this->assertEquals($panelBefore, DB::table('lab_panels')->where('id', $hb->id)->first(), 'panel date and fields unchanged');
        $this->assertEquals($infusionBefore, DB::table('infusions')->where('id', $infusion['id'])->first(), 'session date and notes unchanged');
        $this->assertSame(1, LabPanel::withTrashed()->count(), 'no new panel');
        $this->assertSame($opened['revision'], $this->getJson($this->url("infusions/$infusion[id]"))->json('data.revision'));
    }

    public function test_delete_removes_only_its_own_assessment_cancels_its_next_reopens_its_appointment_and_keeps_labs_and_the_drug_lock(): void
    {
        $booked = $this->appointment('2026-06-15');
        $standalone = $this->actingAsRoleAnd('doctor', fn () => $this->postJson($this->url('assessments'), ['assessment_date' => '2026-06-10', 'context' => 'other', 'edss' => 3])->assertCreated()->json('data'));
        $infusion = $this->infusion($this->full() + ['appointment_id' => $booked, 'appointment_revision' => Appointment::find($booked)->revision()]);
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'completed', 'infusion_id' => $infusion['id']]);

        $this->deleteJson($this->url("infusions/$infusion[id]?revision=$infusion[revision]"))->assertForbidden();
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=$infusion[revision]"))->assertNoContent();

        $this->assertSoftDeleted('infusions', ['id' => $infusion['id']]);
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'scheduled', 'infusion_id' => null]);
        $this->assertDatabaseHas('appointments', ['source_infusion_id' => $infusion['id'], 'status' => 'cancelled']);
        $this->assertSame([$standalone['id']], NeuroAssessment::pluck('id')->all(), 'only the session assessment is deleted');
        $this->assertNull(LabPanel::sole()->deleted_at, 'lab results are never deleted silently');

        // التسريبة المؤرشفة تُبقي دواء العلاج محمياً، والعلاج باقٍ
        $this->actingAsRole('doctor');
        $treatment = $this->getJson($this->url("treatments/{$this->treatment['id']}"))->json('data');
        $this->assertTrue($treatment['medication_locked']);
        $this->putJson($this->url("treatments/{$this->treatment['id']}"), ['medication_id' => $this->medication('Fingolimod'), 'rituximab' => null] + $this->treatmentForm($treatment))
            ->assertJsonValidationErrors('medication_id');
    }

    public function test_delete_is_refused_whole_while_the_patient_attends_its_next_appointment_or_when_reopening_clashes(): void
    {
        $infusion = $this->infusion(['next_appointment' => ['appointment_date' => '2026-12-15']]);
        Appointment::where('source_infusion_id', $infusion['id'])->update(['status' => 'waiting']);
        $this->actingAsRole('admin');
        $revision = Infusion::find($infusion['id'])->revision();
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=$revision"))->assertConflict()->assertJsonPath('reason', 'next_appointment_in_progress');
        $this->assertNotSoftDeleted('infusions', ['id' => $infusion['id']]);
        $this->assertSame('waiting', Appointment::where('source_infusion_id', $infusion['id'])->value('status'));

        $this->actingAsRole('nurse');
        $booked = $this->appointment('2026-06-01');
        $linked = $this->infusion(['infusion_date' => '2026-06-01', 'appointment_id' => $booked, 'appointment_revision' => Appointment::find($booked)->revision()]);
        $other = $this->appointment('2026-06-01'); // موعد تسريب نشط آخر في يومها حُجز بعد إكمال الأول
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("infusions/$linked[id]?revision=".Infusion::find($linked['id'])->revision()))->assertConflict()->assertJsonPath('reason', 'appointment_reopen_conflict');
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'completed', 'infusion_id' => $linked['id']]);
        $this->assertDatabaseHas('appointments', ['id' => $other, 'status' => 'scheduled']);
    }

    public function test_permissions_follow_care_manage_and_patients_delete(): void
    {
        $this->actingAsRole('researcher');
        $this->getJson($this->url('infusions'))->assertForbidden();
        $this->postJson($this->url('infusions'), ['treatment_id' => $this->treatment['id'], 'infusion_date' => '2026-06-15'])->assertForbidden();

        $this->actingAsRole('nurse');
        $infusion = $this->infusion();
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'ممرضة'] + $this->form($infusion))->assertOk();
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=".Infusion::find($infusion['id'])->revision()))->assertForbidden();

        // جلسة مريض آخر لا تُفتح بتغيير المعرّف
        $stranger = $this->patient();
        $this->getJson("/api/patients/$stranger/infusions/$infusion[id]")->assertNotFound();
        $this->assertSame(1, Infusion::count());
    }

    /* ───────────── أدوات ───────────── */

    private function full(): array
    {
        return [
            'cycle_number' => 2, 'dose_mg' => 1000, 'timing' => 'late', 'delay_days' => 4,
            'clinical_response' => 'stable', 'disease_activity_since_last' => false, 'relapse_since_last' => false, 'new_mri_activity' => 'no',
            'infection_screen' => 'no_change', 'recent_infection' => null,
            'premedications' => [['premedication' => 'steroid', 'details' => 'جرعة اصطناعية'], ['premedication' => 'other', 'details' => 'دواء اصطناعي']],
            'dose_completed' => false, 'incomplete_reason' => 'reaction',
            'had_reaction' => true, 'reaction_severity' => 'moderate', 'was_stopped' => true, 'was_resumed' => false,
            'reactions' => [['reaction' => 'fever'], ['reaction' => 'other', 'details' => 'وصف اصطناعي']],
            'actions' => [['action' => 'slow_rate'], ['action' => 'medication']],
            'post_infusion_effects' => true, 'post_infusion_effects_details' => null,
            'next_dose_decision' => 'give', 'next_appointment' => ['appointment_date' => '2026-12-15', 'appointment_time' => '09:30'],
            'assessment' => ['edss' => 0],
            'lab_results' => [['code' => 'WBC', 'value' => 4.5], ['code' => 'ALC', 'value' => 0], ['code' => 'ANC', 'value' => 2.1]],
            'notes' => 'ملاحظة اصطناعية',
        ];
    }

    private function infusion(array $values = []): array
    {
        return $this->postJson($this->url('infusions'), $values + ['treatment_id' => $this->treatment['id'], 'infusion_date' => '2026-06-15'])->assertCreated()->json('data');
    }

    /** ما ترسله الواجهة عند التعديل: كل الحقول، والتقييم بحقوله فقط، والموعد القادم بتاريخه ووقته */
    private function form(array $record): array
    {
        $form = Arr::except($record, ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id', 'day_labs_ambiguous', 'linked_labs']);
        $form['assessment'] = $record['assessment'] ? Arr::except($record['assessment'], ['id', 'infusion_id', 'visit_id', 'relapse_id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']) : null;
        $form['next_appointment'] = $record['next_appointment'] ? Arr::only($record['next_appointment'], ['appointment_date', 'appointment_time']) : null;

        return $form;
    }

    private function treatmentForm(array $record): array
    {
        $form = Arr::except($record, ['id', 'medication_name', 'infusions_count', 'medication_locked', 'created_at', 'updated_at']);
        unset($form['rituximab']['previous_treatment_name']);

        return $form;
    }

    private function labTestId(string $code): int
    {
        return DB::table('lab_tests')->where('code', $code)->value('id');
    }

    private function resultsOf(int $panel): array
    {
        return DB::table('lab_results as r')->join('lab_tests as t', 't.id', 'r.test_id')->where('r.panel_id', $panel)
            ->pluck('r.numeric_value', 't.code')->map(fn ($value) => (float) $value)->all();
    }

    private function queriesFor(callable $request): int
    {
        DB::flushQueryLog();
        DB::enableQueryLog();
        $request();
        $count = count(DB::getQueryLog());
        DB::disableQueryLog();

        return $count;
    }

    private function appointment(string $date): int
    {
        return $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => $date])->assertCreated()->json('data.id');
    }

    private function rituximab(array $values = []): array
    {
        return $this->postJson($this->url('treatments'), $values + ['medication_id' => $this->medication('Rituximab'), 'is_current' => true, 'rituximab' => ['target_disease' => 'ms']])->assertCreated()->json('data');
    }

    private function medication(string $name): int
    {
        return DB::table('medications')->where('name_en', $name)->value('id');
    }

    private function patient(): int
    {
        return DB::table('patients')->insertGetId([
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة اصطناعية', 'sex' => 'female',
        ]);
    }

    private function url(string $path): string
    {
        return "/api/patients/{$this->patient}/$path";
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function actingAsRoleAnd(string $role, callable $then): mixed
    {
        $user = auth()->user();
        $this->actingAsRole($role);
        $result = $then();
        $this->actingAs($user);

        return $result;
    }
}
