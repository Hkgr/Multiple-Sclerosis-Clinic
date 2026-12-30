<?php

namespace Tests\Feature;

use App\Enums\Permission;
use App\Models\LabPanel;
use App\Models\Role;
use App\Models\User;
use App\Services\AlertService;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** 5C إدارة التحاليل: القيم دون خسارة، والبصمة للتعديل والحذف، واتساق المورد، والتكامل مع جلسات التسريب، والصلاحيات */
class LabManagementTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->patient = $this->patient();
        $this->actingAsRole('nurse');
    }

    public function test_zero_decimals_and_not_done_are_kept_as_sent_and_an_interpretation_only_edit_keeps_everything(): void
    {
        $this->actingAsRole('doctor');
        $treatment = $this->postJson($this->url('treatments'), ['medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true])
            ->assertCreated()->json('data.id');
        $this->actingAsRole('nurse');
        $results = [
            ['code' => 'WBC', 'value' => 4.125], ['code' => 'HB', 'value' => 0], ['code' => 'ALC', 'value' => 0.5],
            ['code' => 'HBSAG', 'value' => 'negative'], ['code' => 'HIV', 'value' => 'not_done'],
        ]; // بترتيب lab_tests.sort_order كما يعيدها الخادم
        $panel = $this->labs([
            'context' => 'pre_treatment', 'treatment_id' => $treatment, 'recent_infection' => false,
            'other_tests' => 'نص اصطناعي', 'results' => $results,
        ]);

        $this->assertEquals($results, $panel['results']);
        $this->assertSame([false, $treatment, 'pre_treatment'], [$panel['recent_infection'], $panel['treatment_id'], $panel['context']]);
        $this->assertSame('not_done', DB::table('lab_results')->where('test_id', $this->labTestId('HIV'))->value('qualitative_result'), 'not done is never stored as negative');

        $edited = $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'تفسير اصطناعي'] + $this->form($panel))->assertOk()->json('data');
        $this->assertEquals($results, $edited['results']);
        $this->assertSame([false, $treatment, 'نص اصطناعي', 'تفسير اصطناعي'], [$edited['recent_infection'], $edited['treatment_id'], $edited['other_tests'], $edited['interpretation']]);
        $this->assertNotSame($panel['revision'], $edited['revision']);
        $this->assertSame(5, DB::table('lab_results')->where('panel_id', $panel['id'])->count());
    }

    public function test_empty_numbers_duplicates_and_white_cells_above_the_total_are_refused_without_any_write(): void
    {
        foreach ([
            'results.0.value' => [['code' => 'WBC', 'value' => '']],
            'results.1.code' => [['code' => 'WBC', 'value' => 5], ['code' => 'WBC', 'value' => 5]],
            'results.1.value' => [['code' => 'WBC', 'value' => 2], ['code' => 'ANC', 'value' => 2.5]],
        ] as $field => $results) {
            $this->postJson($this->url('labs'), ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => $results])->assertJsonValidationErrors($field);
        }
        $this->labs(['results' => [['code' => 'WBC', 'value' => 2], ['code' => 'ANC', 'value' => 2], ['code' => 'ALC', 'value' => 0]]]);
        $this->postJson($this->url('labs'), ['panel_date' => '2026-06-15', 'context' => 'routine', 'interpretation' => 'تفسير فقط'])->assertJsonValidationErrors('results');
        $this->assertSame(1, LabPanel::count());
    }

    public function test_a_stale_or_missing_revision_is_refused_for_edit_and_delete_without_any_write(): void
    {
        $panel = $this->labs();
        $current = $this->putJson($this->url("labs/$panel[id]"), ['results' => [['code' => 'WBC', 'value' => 6]]] + $this->form($panel))->assertOk()->json('data');

        $this->putJson($this->url("labs/$panel[id]"), ['results' => [['code' => 'WBC', 'value' => 7]]] + $this->form($panel))
            ->assertConflict()->assertJsonPath('reason', 'lab_changed');
        $this->putJson($this->url("labs/$panel[id]"), Arr::except($this->form($current), 'revision'))->assertJsonValidationErrors('revision');
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("labs/$panel[id]?revision=$panel[revision]"))->assertConflict()->assertJsonPath('reason', 'lab_changed');
        $this->deleteJson($this->url("labs/$panel[id]"))->assertJsonValidationErrors('revision');

        $this->assertNull(LabPanel::find($panel['id'])->deleted_at);
        $this->assertSame([6.0], array_values($this->resultsOf($panel['id'])));
        $this->getJson($this->url("labs/$panel[id]"))->assertJsonPath('data.revision', $current['revision']);
    }

    public function test_the_resource_and_its_revision_come_from_one_reading_and_the_list_has_no_revision_and_fixed_queries(): void
    {
        $key = 'lab-attempt-1234567890';
        $body = ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'WBC', 'value' => 5.4]]];
        $created = $this->withHeader('Idempotency-Key', $key)->postJson($this->url('labs'), $body)->assertCreated()->json('data');
        $this->flushHeaders();
        $shown = $this->getJson($this->url("labs/$created[id]"))->assertOk()->json('data');
        $this->assertSame($created, $shown);
        $this->assertSame($created['revision'], LabPanel::find($created['id'])->revision());

        // إعادة المحاولة بعد تغيير لم يره صاحبها تعيد الحالة الحالية ببصمتها، لا نسخة قديمة
        $this->putJson($this->url("labs/$created[id]"), ['interpretation' => 'x'] + $this->form($created))->assertOk();
        $replayed = $this->withHeader('Idempotency-Key', $key)->postJson($this->url('labs'), $body)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->json('data');
        $this->flushHeaders();
        $this->assertSame([$created['id'], 'x', LabPanel::find($created['id'])->revision()], [$replayed['id'], $replayed['interpretation'], $replayed['revision']]);
        $this->assertSame(1, LabPanel::count());

        $one = $this->queriesFor(fn () => $this->getJson($this->url('labs'))->assertOk());
        $this->labs(['results' => [['code' => 'HB', 'value' => 12]]]);
        $this->labs(['context' => 'other', 'results' => [['code' => 'HIV', 'value' => 'negative']]]);
        $list = $this->getJson($this->url('labs'))->assertOk()->json('data');
        $this->assertSame($one, $this->queriesFor(fn () => $this->getJson($this->url('labs'))->assertOk()));
        $this->assertCount(3, $list);
        $this->assertArrayNotHasKey('revision', $list[0]);
        $this->assertSame([3, 2], [$list[0]['id'] - $created['id'] + 1, $list[1]['id'] - $created['id'] + 1], 'same-day panels stay separate, newest first');
    }

    public function test_links_are_rechecked_a_new_link_to_an_archived_session_is_refused_and_a_saved_one_is_kept(): void
    {
        [$infusion] = $this->infusionWithLabs();
        $panel = $this->getJson($this->url("labs/{$infusion['lab_panel_id']}"))->json('data');
        $this->assertSame(['infusion', $infusion['id'], $infusion['infusion_date']], [$panel['context'], $panel['infusion']['id'], $panel['infusion']['infusion_date']]);

        $routine = $this->labs();
        DB::table('infusions')->where('id', $infusion['id'])->update(['deleted_at' => now()]);
        $this->putJson($this->url("labs/$routine[id]"), ['context' => 'infusion', 'infusion_id' => $infusion['id']] + $this->form($routine))->assertJsonValidationErrors('infusion_id');
        $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'x'] + $this->form($panel))->assertOk()
            ->assertJsonPath('data.infusion_id', $infusion['id'])->assertJsonPath('data.infusion.deleted', true);
    }

    public function test_an_infusion_cbc_edit_changes_the_lab_revision_and_a_lab_edit_changes_the_infusion_revision(): void
    {
        [$infusion] = $this->infusionWithLabs();
        $panel = $this->getJson($this->url("labs/{$infusion['lab_panel_id']}"))->json('data');
        $this->assertSame([['id' => $panel['id'], 'panel_date' => '2026-06-15']], $infusion['linked_labs']);

        // من الجلسة: WBC جديد يجعل نسخة التحليل المفتوحة قديمة
        $infusion = $this->putJson($this->url("infusions/$infusion[id]"), ['lab_results' => [['code' => 'WBC', 'value' => 6.1], ['code' => 'ALC', 'value' => 1.1]]] + $this->infusionForm($infusion))
            ->assertOk()->json('data');
        $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'x'] + $this->form($panel))->assertConflict()->assertJsonPath('reason', 'lab_changed');
        $panel = $this->getJson($this->url("labs/$panel[id]"))->json('data');
        $this->assertContains(['code' => 'WBC', 'value' => 6.1], $panel['results']);

        // من التحاليل: WBC جديد يظهر في الجلسة ويجعل نسختها المفتوحة قديمة
        $this->putJson($this->url("labs/$panel[id]"), ['results' => [['code' => 'WBC', 'value' => 7.2], ['code' => 'ALC', 'value' => 1.1], ['code' => 'HB', 'value' => 13]]] + $this->form($panel))->assertOk();
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'x'] + $this->infusionForm($infusion))->assertConflict();
        $fresh = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->assertEquals([['code' => 'WBC', 'value' => 7.2], ['code' => 'ALC', 'value' => 1.1]], $fresh['lab_results']);
        $this->assertEquals(['HB' => 13.0, 'WBC' => 7.2, 'ALC' => 1.1], Arr::only($this->resultsOf($panel['id']), ['HB', 'WBC', 'ALC']), 'the infusion form never sees or drops HB');
    }

    public function test_deleting_a_linked_panel_keeps_the_session_its_treatment_and_its_appointment(): void
    {
        [$infusion, $appointment] = $this->infusionWithLabs();
        $panel = $this->getJson($this->url("labs/{$infusion['lab_panel_id']}"))->json('data');
        $rows = fn () => [
            (array) DB::table('infusions')->find($infusion['id']),
            (array) DB::table('appointments')->find($appointment),
            DB::table('treatments')->whereNull('deleted_at')->count(),
        ];
        $before = $rows();

        $this->deleteJson($this->url("labs/$panel[id]?revision=$panel[revision]"))->assertForbidden();
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("labs/$panel[id]?revision=$panel[revision]"))->assertNoContent();

        $this->assertSame($before, $rows());
        $this->assertNotNull(DB::table('lab_panels')->where('id', $panel['id'])->value('deleted_at'), 'archived, not erased');
        $this->assertSame(2, DB::table('lab_results')->where('panel_id', $panel['id'])->count());
        $after = $this->getJson($this->url("infusions/$infusion[id]"))->assertOk()->json('data');
        $this->assertSame([null, [], []], [$after['lab_panel_id'], $after['lab_results'], $after['linked_labs']]);
        $this->getJson($this->url("labs/$panel[id]"))->assertNotFound();
    }

    public function test_writing_needs_care_manage_reading_needs_patients_view_and_deleting_needs_patients_delete(): void
    {
        $panel = $this->labs();
        $form = ['interpretation' => 'x'] + $this->form($panel);

        config(['permissions.data_entry' => [Permission::ViewPatients, Permission::ManageClinical]]);
        $this->actingAsRole('data_entry');
        $this->getJson($this->url("labs/$panel[id]"))->assertOk();
        $this->postJson($this->url('labs'), $this->form($panel))->assertForbidden();
        $this->putJson($this->url("labs/$panel[id]"), $form)->assertForbidden();

        $this->actingAsRole('doctor');
        $this->deleteJson($this->url("labs/$panel[id]?revision=$panel[revision]"))->assertForbidden();

        $this->actingAsRole('researcher');
        $this->getJson($this->url('labs'))->assertForbidden();
        $this->getJson($this->url("labs/$panel[id]"))->assertForbidden();

        $this->actingAsRole('nurse');
        $this->putJson($this->url("labs/$panel[id]"), $form)->assertOk();
        $this->assertSame(1, LabPanel::count());
    }

    public function test_lookups_group_the_tests_and_a_lab_limit_alert_names_its_panel(): void
    {
        $tests = collect($this->getJson('/api/lookups')->assertOk()->json('data.lab_tests'))->keyBy('code');
        $this->assertSame(['blood', 'organs', 'infection'], [$tests['ANC']['group'], $tests['TSH']['group'], $tests['TB_CHEST_XRAY']['group']]);
        $this->assertSame(21, $tests->count(), 'the retired IgG row stays for historic results');
        $this->assertSame(20, $tests->where('retired', false)->count(), 'tests open for new entry');

        config(['alerts.lab_limits' => [['test' => 'ALC', 'below' => 0.5, 'level' => 'warning']]]); // رقم للاختبار فقط
        $panel = $this->labs(['results' => [['code' => 'WBC', 'value' => 4], ['code' => 'ALC', 'value' => 0.2]]]);
        app(AlertService::class)->refresh();
        Cache::forget('alerts-fresh');
        $alert = collect($this->getJson('/api/alerts')->assertOk()->json('data'))->firstWhere('rule', 'lab_limit');
        $this->assertSame($panel['id'], $alert['lab_panel_id']);
    }

    public function test_total_igg_is_retired_new_values_are_refused_a_historic_value_is_kept_and_vzv_igg_stays_available(): void
    {
        $tests = collect($this->getJson('/api/lookups')->json('data.lab_tests'))->keyBy('code');
        $this->assertSame([true, false, 'blood'], [$tests['IGG']['retired'], $tests['VZV_IGG']['retired'], $tests['IGG']['group']]);

        $this->postJson($this->url('labs'), ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'WBC', 'value' => 5], ['code' => 'IGG', 'value' => 9]]])
            ->assertJsonValidationErrors('results.1.value');
        $this->labs(['results' => [['code' => 'VZV_IGG', 'value' => 'positive']]]);

        // سجل قديم فيه IgG الكلي (أُدخل قبل قرار الإيقاف)
        $panel = $this->labs();
        DB::table('lab_results')->insert(['panel_id' => $panel['id'], 'test_id' => $this->labTestId('IGG'), 'numeric_value' => 9.5]);
        $panel = $this->getJson($this->url("labs/$panel[id]"))->assertOk()->json('data');
        $this->assertEquals([['code' => 'WBC', 'value' => 5.4], ['code' => 'IGG', 'value' => 9.5]], $panel['results']);

        $edited = $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'تفسير اصطناعي'] + $this->form($panel))->assertOk()->json('data');
        $this->assertEquals($panel['results'], $edited['results'], 'the historic value is resent unchanged and kept');

        $changed = $this->form($edited);
        $changed['results'][1]['value'] = 10;
        $this->putJson($this->url("labs/$panel[id]"), $changed)->assertJsonValidationErrors('results.1.value');

        $omitted = $this->form($edited);
        $omitted['results'] = [['code' => 'WBC', 'value' => 6]];
        $this->putJson($this->url("labs/$panel[id]"), $omitted)->assertOk();
        $this->assertEquals(['WBC' => 6.0, 'IGG' => 9.5], $this->resultsOf($panel['id']), 'never deleted by leaving it out');

        $this->seed(ReferenceDataSeeder::class);
        $this->assertTrue(collect($this->getJson('/api/lookups')->json('data.lab_tests'))->firstWhere('code', 'IGG')['retired']);
        $this->postJson($this->url('labs'), ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'IGG', 'value' => 9]]])->assertJsonValidationErrors('results.0.value');
        $this->assertSame(1, DB::table('lab_results')->where('test_id', $this->labTestId('IGG'))->count());
    }

    public function test_vitamin_d_is_a_number_zero_not_done_or_not_recorded_and_moves_between_them(): void
    {
        $stored = function (int $panel) {
            $row = DB::table('lab_results')->where('panel_id', $panel)->where('test_id', $this->labTestId('VIT_D'))->first(['numeric_value', 'qualitative_result']);

            return $row ? [$row->numeric_value === null ? null : (float) $row->numeric_value, $row->qualitative_result] : [];
        };
        $vitD = fn (array $record) => collect($record['results'])->firstWhere('code', 'VIT_D')['value'] ?? 'absent';

        $panel = $this->labs(['results' => [['code' => 'VIT_D', 'value' => 0]]]);
        $this->assertEquals(0, $vitD($panel));
        $this->assertSame([0.0, null], $stored($panel['id']));

        $states = [['value' => 'not_done', 'db' => [null, 'not_done']], ['value' => 31.5, 'db' => [31.5, null]], ['value' => 'not_done', 'db' => [null, 'not_done']]];
        foreach ($states as $state) {
            $form = $this->form($panel);
            $form['results'] = [['code' => 'WBC', 'value' => 5], ['code' => 'VIT_D', 'value' => $state['value']]];
            $panel = $this->putJson($this->url("labs/$panel[id]"), $form)->assertOk()->json('data');
            $this->assertEquals($state['value'], $vitD($panel));
            $this->assertSame($state['db'], $stored($panel['id']));
        }

        $panel = $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'تفسير اصطناعي'] + $this->form($panel))->assertOk()->json('data');
        $this->assertSame('not_done', $vitD($panel), 'an interpretation-only edit keeps not done');
        $this->assertNull(DB::table('v_latest_labs')->where('patient_id', $this->patient)->where('test_code', 'VIT_D')->first(), 'not done is never a latest value');

        $form = $this->form($panel);
        $form['results'] = [['code' => 'WBC', 'value' => 5]];
        $panel = $this->putJson($this->url("labs/$panel[id]"), $form)->assertOk()->json('data');
        $this->assertSame('absent', $vitD($panel));
        $this->assertSame([], $stored($panel['id']));

        foreach ([['VIT_B12', 'not_done'], ['VIT_D', 'negative'], ['VIT_D', -1], ['VIT_D', 'لم يُجرَ']] as [$code, $value]) {
            $this->postJson($this->url('labs'), ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => $code, 'value' => $value]]])->assertJsonValidationErrors('results.0.value');
        }
        $this->assertTrue(collect($this->getJson('/api/lookups')->json('data.lab_tests'))->firstWhere('code', 'VIT_D')['allows_not_done']);
    }

    /* ───────────── أدوات ───────────── */

    /** جلسة تسريب لموعد اليوم بتحاليل CBC (WBC وALC)، ورقم الموعد */
    private function infusionWithLabs(): array
    {
        $this->actingAsRole('doctor');
        $treatment = $this->postJson($this->url('treatments'), ['medication_id' => DB::table('medications')->where('name_en', 'Rituximab')->value('id'), 'is_current' => true, 'start_date' => '2026-01-01', 'rituximab' => ['target_disease' => 'ms']])
            ->assertCreated()->json('data.id');
        $this->actingAsRole('nurse');
        $appointment = $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => '2026-06-15'])->assertCreated()->json('data');
        $infusion = $this->postJson($this->url('infusions'), [
            'treatment_id' => $treatment, 'infusion_date' => '2026-06-15', 'appointment_id' => $appointment['id'], 'appointment_revision' => $appointment['revision'],
            'lab_results' => [['code' => 'WBC', 'value' => 5.2], ['code' => 'ALC', 'value' => 1.1]],
        ])->assertCreated()->json('data');

        return [$infusion, $appointment['id']];
    }

    /** ما ترسله واجهة الجلسة عند التعديل */
    private function infusionForm(array $record): array
    {
        $form = Arr::except($record, ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id', 'day_labs_ambiguous', 'linked_labs']);
        $form['assessment'] = $record['assessment'] ? Arr::except($record['assessment'], ['id', 'infusion_id', 'visit_id', 'relapse_id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']) : null;
        $form['next_appointment'] = $record['next_appointment'] ? Arr::only($record['next_appointment'], ['appointment_date', 'appointment_time']) : null;

        return $form;
    }

    private function labs(array $values = []): array
    {
        return $this->postJson($this->url('labs'), $values + ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'WBC', 'value' => 5.4]]])
            ->assertCreated()->json('data');
    }

    /** ما ترسله واجهة التحاليل عند التعديل: كل الحقول مع البصمة التي فُتح عليها */
    private function form(array $record): array
    {
        return Arr::except($record, ['id', 'treatment', 'infusion', 'created_at', 'updated_at']);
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
}
