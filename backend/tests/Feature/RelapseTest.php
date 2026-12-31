<?php

namespace Tests\Feature;

use App\Http\Requests\FormRules;
use App\Models\Alert;
use App\Models\Relapse;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\TestCase;

/** 6A: الانتكاسات (5.1). بيانات اصطناعية فقط */
class RelapseTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAsRole('doctor');
        $this->patient = $this->patient();
    }

    public function test_a_relapse_is_recorded_before_its_assessment_several_on_one_day_newest_first(): void
    {
        $first = $this->create(['onset_date' => '2026-06-01']);
        $this->assertNull($first['assessment_date']);
        $this->assertSame([[], [], []], [$first['systems'], $first['triggers'], $first['therapies']]);
        $this->assertNull($first['edss_during']);
        $second = $this->create(['onset_date' => '2026-06-01', 'notes' => 'ثانية في اليوم نفسه']);
        $older = $this->create(['onset_date' => '2025-01-10']);

        $list = $this->getJson($this->url('relapses'))->assertOk()->json('data');
        $this->assertSame([$second['id'], $first['id'], $older['id']], array_column($list, 'id'));
        $this->assertSame($first['revision'], $list[1]['revision']);
        $this->getJson($this->url("relapses/{$first['id']}"))->assertOk()->assertJsonPath('data.revision', $first['revision']);

        $summary = $this->getJson($this->url('summary'))->assertOk()->json('data.relapses');
        $this->assertSame([3, 2, '2026-06-01'], [$summary['recorded_total'], $summary['recorded_last_12m'], $summary['last_onset_date']]);
        $this->assertSame(2, $this->openAlerts(), 'two recent relapses wait for their assessment');
    }

    public function test_every_section_with_several_choices_and_unrecorded_values_kept_apart(): void
    {
        $saved = $this->create([
            'onset_date' => '2026-05-20', 'assessment_date' => '2026-05-22', 'new_symptoms' => "تنميل\nضعف", 'lasted_24h' => 'yes',
            'pseudo_relapse' => 'no', 'severity' => 'moderate', 'affected_daily_activities' => false, 'hospitalized' => null,
            'edss_before' => 0, 'mri_done' => false, 'treatment_response' => 'partial', 'sequelae_3m' => 'unknown',
            'improvement_date' => '2026-05-25', 'recovery_date' => '2026-06-10',
            'systems' => [['neuro_system' => 'visual'], ['neuro_system' => 'other', 'details' => 'دوار اصطناعي']],
            'triggers' => [['trigger_factor' => 'infection_fever'], ['trigger_factor' => 'severe_stress']],
            'therapies' => [
                ['therapy' => 'iv_methylprednisolone', 'dose_mg_per_day' => 1000, 'duration_days' => 5],
                ['therapy' => 'plex', 'duration_days' => 10, 'details' => '5 جلسات'],
            ],
        ]);

        $this->assertTrue($saved['edss_before'] === 0 || $saved['edss_before'] === 0.0, 'zero is a value, not empty');
        $this->assertSame([false, null, false], [$saved['affected_daily_activities'], $saved['hospitalized'], $saved['mri_done']]);
        $this->assertSame(['visual', 'other'], array_column($saved['systems'], 'neuro_system'), 'in reference-list order');
        $this->assertSame('دوار اصطناعي', $saved['systems'][1]['details']);
        $this->assertSame(['infection_fever', 'severe_stress'], array_column($saved['triggers'], 'trigger_factor'));
        $therapies = collect($saved['therapies'])->keyBy('therapy');
        $this->assertSame([1000.0, 5, null], [(float) $therapies['iv_methylprednisolone']['dose_mg_per_day'], $therapies['iv_methylprednisolone']['duration_days'], $therapies['iv_methylprednisolone']['details']]);
        $this->assertSame([null, 10, '5 جلسات'], [$therapies['plex']['dose_mg_per_day'], $therapies['plex']['duration_days'], $therapies['plex']['details']], 'no dose copied to another therapy');

        // تعديل معلومة أخرى: الجرعات والمدد والتفاصيل كما هي، ولا سطر تدقيق للقوائم بلا تغيير
        $audits = DB::table('audit_logs')->count();
        $edited = $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'notes' => 'ملاحظة'])->assertOk()->json('data');
        $this->assertSame($saved['therapies'], $edited['therapies']);
        $this->assertSame(1, DB::table('audit_logs')->count() - $audits, 'only the relapse row changed');
    }

    public function test_choice_rules_dates_and_edss_values_are_checked_by_the_server(): void
    {
        $invalid = [
            'triggers' => ['triggers' => [['trigger_factor' => 'none'], ['trigger_factor' => 'vaccine']]],
            'therapies' => ['therapies' => [['therapy' => 'none'], ['therapy' => 'oral_steroid']]],
            'systems.1.neuro_system' => ['systems' => [['neuro_system' => 'visual'], ['neuro_system' => 'visual']]],
            'therapies.0.therapy' => ['therapies' => [['therapy' => 'none', 'duration_days' => 3]]],
            'therapies.0.dose_mg_per_day' => ['therapies' => [['therapy' => 'ivig', 'dose_mg_per_day' => 400]]],
            'therapies.0.duration_days' => ['therapies' => [['therapy' => 'oral_steroid', 'duration_days' => 70000]]],
            'edss_before' => ['edss_before' => 0.5],
            'assessment_date' => ['edss_during' => 3],
            'improvement_date' => ['improvement_date' => '2026-05-01'],
            'recovery_date' => ['recovery_date' => '2026-04-30'],
        ];
        foreach ($invalid as $field => $values) {
            $this->postJson($this->url('relapses'), ['onset_date' => '2026-05-02', ...$values])->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-07-01'])->assertJsonValidationErrors('onset_date');
        $this->postJson($this->url('relapses'), ['notes' => 'بلا تاريخ'])->assertJsonValidationErrors('onset_date');
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-05-02', 'therapies' => [['therapy' => 'oral_steroid', 'dose_mg_per_day' => 12.25]]])
            ->assertJsonValidationErrors('therapies.0.dose_mg_per_day');
        $this->assertSame(0, DB::table('relapses')->count());

        // «لا يوجد» وحده مقبول، والتاريخ دون EDSS مقبول
        $this->create(['onset_date' => '2026-05-02', 'assessment_date' => '2026-05-03', 'triggers' => [['trigger_factor' => 'none']], 'therapies' => [['therapy' => 'none']]]);
        $this->assertSame(0, DB::table('neuro_assessments')->count(), 'no empty assessment');
    }

    public function test_edss_during_the_relapse_is_one_linked_assessment_edited_only_from_the_relapse(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-03', 'edss_before' => 2, 'edss_during' => 3.5]);
        $assessment = DB::table('neuro_assessments')->sole();
        $this->assertSame(['relapse', $saved['id'], $this->patient, '2026-06-03', '3.5'], [$assessment->context, $assessment->relapse_id, $assessment->patient_id, $assessment->assessment_date, $assessment->edss]);
        $this->assertSame([3.5, $assessment->id], [$saved['edss_during'], $saved['assessment_id']]);
        $this->getJson($this->url('assessments'))->assertJsonPath('data.0.source_locked', true)->assertJsonPath('data.0.relapse_id', $saved['id']);
        $this->getJson($this->url('summary'))->assertJsonPath('data.edss.current.edss', 3.5)->assertJsonPath('data.edss.current.context', 'relapse');

        // تعديل الملاحظات ثم الدرجة: التقييم نفسه، لا تقييم ثانٍ
        $saved = $this->update($saved, ['notes' => 'ملاحظة']);
        $saved = $this->update($saved, ['edss_during' => 0, 'assessment_date' => '2026-06-04']);
        $this->assertSame([1, '0.0', '2026-06-04'], [DB::table('neuro_assessments')->count(), DB::table('neuro_assessments')->value('edss'), DB::table('neuro_assessments')->value('assessment_date')]);
        $this->assertTrue($saved['edss_during'] === 0 || $saved['edss_during'] === 0.0, 'zero kept, not cleared');

        // لا يُعدَّل ولا يُحذف من مسار التقييمات المستقل
        $full = [...array_fill_keys(array_keys(FormRules::assessment()), null), 'assessment_date' => '2026-06-04', 'context' => 'other', 'assessed_by' => null, 'edss' => 6, 't25fw_unable' => false];
        $this->putJson($this->url("assessments/$assessment->id"), $full)->assertConflict();
        $this->assertSame('0.0', DB::table('neuro_assessments')->value('edss'));
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("assessments/$assessment->id"))->assertConflict();

        // نتائج عصبية أخرى في التقييم (من مصدر سابق): البصمة تتغير، فالنسخة القديمة تُرفض
        DB::table('neuro_assessments')->where('id', $assessment->id)->update(['fs_pyramidal' => 2]);
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'notes' => 'قديمة'])->assertConflict()->assertJsonPath('reason', 'relapse_changed');
        $saved = $this->show($saved['id']);
        $this->assertTrue($saved['assessment_has_other_findings']);

        // مسح الدرجة لا يمحو بقية النتائج، وتاريخ التقييم يبقى لازماً لها
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'edss_during' => null, 'assessment_date' => null])
            ->assertJsonValidationErrors('assessment_date');
        $this->update($saved, ['edss_during' => null]);
        $kept = DB::table('neuro_assessments')->whereNull('deleted_at')->sole();
        $this->assertSame([null, 2], [$kept->edss, $kept->fs_pyramidal]);
    }

    public function test_clearing_the_only_finding_archives_the_assessment_and_deleting_archives_it_with_the_relapse(): void
    {
        $standalone = $this->postJson($this->url('assessments'), ['assessment_date' => '2026-03-01', 'context' => 'baseline', 'edss' => 2])->assertCreated()->json('data.id');
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 4]);
        $this->update($saved, ['edss_during' => null]);
        $this->assertSame(1, DB::table('neuro_assessments')->whereNull('deleted_at')->count());
        $this->assertSame(1, DB::table('neuro_assessments')->whereNotNull('deleted_at')->count(), 'archived, not erased');

        $saved = $this->update($this->show($saved['id']), ['edss_during' => 5]);
        $this->getJson($this->url('summary'))->assertJsonPath('data.edss.current.edss', 5);
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$saved['revision']}"))->assertNoContent();

        $this->assertSoftDeleted('relapses', ['id' => $saved['id']]);
        $this->assertSame([$standalone], DB::table('neuro_assessments')->whereNull('deleted_at')->pluck('id')->all(), 'other assessments untouched');
        $this->getJson($this->url('summary'))->assertJsonPath('data.edss.current.edss', 2)->assertJsonPath('data.relapses.recorded_total', 0);
        $this->assertSame(0, $this->openAlerts());
        $this->assertSame(1, DB::table('audit_logs')->where(['table_name' => 'relapses', 'record_id' => $saved['id'], 'action' => 'delete'])->count());
    }

    public function test_the_treatment_at_onset_belongs_to_the_patient_and_a_deleted_one_stays_linked(): void
    {
        $treatment = $this->treatment();
        $other = $this->patient();
        $foreign = DB::table('treatments')->insertGetId(['patient_id' => $other, 'medication_id' => DB::table('medications')->value('id'), 'is_current' => false]);
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-01', 'treatment_id' => $foreign])->assertJsonValidationErrors('treatment_id');

        $saved = $this->create(['onset_date' => '2026-06-01', 'treatment_id' => $treatment]);
        $this->assertSame(['Fingolimod', false], [$saved['treatment_name'], $saved['treatment_deleted']]);
        $this->actingAsRole('admin');
        $revision = $this->getJson($this->url("treatments/$treatment"))->json('data.revision');
        $this->deleteJson($this->url("treatments/$treatment?revision=$revision"))->assertNoContent();

        $saved = $this->show($saved['id']);
        $this->assertSame([$treatment, 'Fingolimod', true], [$saved['treatment_id'], $saved['treatment_name'], $saved['treatment_deleted']]);
        $this->update($saved, ['notes' => 'الارتباط التاريخي يبقى']);
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-02', 'treatment_id' => $treatment])->assertJsonValidationErrors('treatment_id');
    }

    public function test_a_treatment_deleted_while_saving_is_rechecked_after_the_lock_and_nothing_is_written(): void
    {
        $treatment = $this->treatment();
        $this->beforeLockingThePatient(fn () => DB::table('treatments')->where('id', $treatment)->update(['deleted_at' => now()]));

        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-01', 'treatment_id' => $treatment, 'triggers' => [['trigger_factor' => 'vaccine']]])
            ->assertJsonValidationErrors('treatment_id');
        $this->assertSame([0, 0], [DB::table('relapses')->count(), DB::table('relapse_triggers')->count()]);
    }

    public function test_stale_edits_and_deletes_are_refused_even_when_only_a_list_changed(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'triggers' => [['trigger_factor' => 'vaccine']]]);

        // تغيّر قائمة فرعية وحدها (محطة أخرى)
        DB::table('relapse_triggers')->insert(['relapse_id' => $saved['id'], 'trigger_factor' => 'severe_stress']);
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'severity' => 'mild'])->assertConflict()->assertJsonPath('reason', 'relapse_changed');
        $this->putJson($this->url("relapses/{$saved['id']}"), Arr::except($this->form($saved), 'revision'))->assertJsonValidationErrors('revision');
        $this->assertNull(DB::table('relapses')->value('severity'));

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$saved['revision']}"))->assertConflict();
        $this->assertNotSoftDeleted('relapses', ['id' => $saved['id']]);

        $fresh = $this->show($saved['id']);
        $this->assertSame(['vaccine', 'severe_stress'], array_column($fresh['triggers'], 'trigger_factor'));
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$fresh['revision']}"))->assertNoContent();
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$fresh['revision']}"))->assertNotFound();
    }

    public function test_the_revision_belongs_to_the_data_it_is_shown_with_and_listing_does_not_query_per_relapse(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 3, 'systems' => [['neuro_system' => 'visual']]]);
        $loaded = Relapse::with(Relapse::WITH)->find($saved['id']);
        DB::table('relapse_systems')->where('relapse_id', $saved['id'])->update(['details' => 'تغيّر بعد التحميل']);
        $this->assertSame($saved['revision'], $loaded->revision(), 'computed from the loaded copy');
        $this->assertNotSame($saved['revision'], $this->show($saved['id'])['revision']);

        $count = function () {
            DB::enableQueryLog();
            DB::flushQueryLog();
            $this->getJson($this->url('relapses'))->assertOk();

            return count(DB::getQueryLog());
        };
        $one = $count();
        foreach (range(1, 5) as $day) {
            $this->create(['onset_date' => "2026-05-0$day", 'assessment_date' => "2026-05-0$day", 'edss_during' => 2, 'triggers' => [['trigger_factor' => 'vaccine']]]);
        }
        $this->assertSame($one, $count());
    }

    public function test_pseudo_relapses_are_listed_but_not_counted_and_alerts_follow_every_change(): void
    {
        $pseudo = $this->create(['onset_date' => '2026-06-01', 'pseudo_relapse' => 'yes']);
        $this->create(['onset_date' => '2026-06-02', 'pseudo_relapse' => 'unclear']);
        $this->create(['onset_date' => '2025-01-01', 'assessment_date' => '2025-01-02']);
        $this->assertCount(3, $this->getJson($this->url('relapses'))->json('data'));
        $summary = $this->getJson($this->url('summary'))->json('data.relapses');
        $this->assertSame([2, 1, '2026-06-02'], [$summary['recorded_total'], $summary['recorded_last_12m'], $summary['last_onset_date']], 'unclear is counted, yes is not');
        $this->assertSame(1, $this->openAlerts(), 'pseudo yes waits for nothing');

        $relapse = $this->create(['onset_date' => '2026-06-10']);
        $this->assertSame(2, $this->openAlerts());
        $relapse = $this->update($relapse, ['assessment_date' => '2026-06-11']);
        $this->assertSame(1, $this->openAlerts());
        $relapse = $this->update($relapse, ['assessment_date' => null]);
        $this->assertSame(2, $this->openAlerts());
        $relapse = $this->update($relapse, ['pseudo_relapse' => 'yes']);
        $this->assertSame(1, $this->openAlerts());
        $relapse = $this->update($relapse, ['pseudo_relapse' => null, 'onset_date' => '2026-01-01']);
        $this->assertSame(1, $this->openAlerts(), 'outside config(alerts.relapse_days)');
        $pseudo = $this->update($pseudo, ['pseudo_relapse' => null]);
        $this->assertSame(2, $this->openAlerts());
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("relapses/{$pseudo['id']}?revision={$pseudo['revision']}"))->assertNoContent();
        $this->assertSame(1, $this->openAlerts());
    }

    public function test_a_retried_create_with_the_same_key_is_not_repeated(): void
    {
        $body = ['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 3, 'therapies' => [['therapy' => 'oral_steroid', 'duration_days' => 7]]];
        $headers = ['Idempotency-Key' => 'relapse-attempt-0001'];
        $first = $this->postJson($this->url('relapses'), $body, $headers)->assertCreated()->json('data');
        $again = $this->postJson($this->url('relapses'), $body, $headers)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->json('data');

        $this->assertSame($first['id'], $again['id']);
        $this->assertSame([1, 1, 1], [DB::table('relapses')->count(), DB::table('neuro_assessments')->count(), DB::table('relapse_treatments')->count()]);
        $this->assertSame(1, DB::table('audit_logs')->where(['table_name' => 'relapses', 'action' => 'create'])->count());
        $this->postJson($this->url('relapses'), [...$body, 'notes' => 'جسم آخر'], $headers)->assertJsonValidationErrors('idempotency_key');

        $this->actingAs(User::find(DB::table('idempotency_keys')->value('user_id')));
        DB::table('relapses')->update(['deleted_at' => now()]);
        $this->postJson($this->url('relapses'), $body, $headers)->assertConflict()->assertJsonPath('reason', 'deleted');
        $this->assertSame(1, DB::table('relapses')->count());
    }

    public function test_permissions_and_patient_isolation(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01']);
        $other = $this->patient();
        $foreign = $this->postJson("/api/patients/$other/relapses", ['onset_date' => '2026-06-01'])->assertCreated()->json('data');
        $this->getJson($this->url("relapses/{$foreign['id']}"))->assertNotFound();
        $this->putJson($this->url("relapses/{$foreign['id']}"), $this->form($foreign))->assertNotFound();

        // الطبيب لا يحذف
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$saved['revision']}"))->assertForbidden();

        $this->actingAsRole('nurse');
        $this->getJson($this->url('relapses'))->assertOk();
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-02'])->assertForbidden();
        $this->putJson($this->url("relapses/{$saved['id']}"), $this->form($saved))->assertForbidden();

        $this->actingAsRole('researcher');
        $this->getJson($this->url('relapses'))->assertForbidden();
        $this->getJson($this->url("relapses/{$saved['id']}"))->assertForbidden();
        $this->assertSame(2, DB::table('relapses')->whereNull('deleted_at')->count());
    }

    public function test_the_audit_log_keeps_old_list_values(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'therapies' => [['therapy' => 'iv_methylprednisolone', 'dose_mg_per_day' => 1000, 'duration_days' => 3]]]);
        $this->update($saved, ['therapies' => [['therapy' => 'iv_methylprednisolone', 'dose_mg_per_day' => 500, 'duration_days' => 5, 'details' => null]]]);

        $log = DB::table('audit_logs')->where(['table_name' => 'relapses', 'record_id' => $saved['id'], 'action' => 'update'])->latest('id')->first();
        $this->assertSame(1000, (int) json_decode($log->old_values, true)['therapies'][0]['dose_mg_per_day']);
        $this->assertSame(500, (int) json_decode($log->new_values, true)['therapies'][0]['dose_mg_per_day']);
    }

    public function test_a_failure_rolls_back_the_relapse_its_lists_its_assessment_and_its_key(): void
    {
        DB::listen(function (QueryExecuted $query) {
            if (str_contains($query->sql, 'insert into `neuro_assessments`')) {
                throw new RuntimeException('simulated failure');
            }
        });

        $this->postJson($this->url('relapses'), [
            'onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 3, 'systems' => [['neuro_system' => 'visual']],
        ], ['Idempotency-Key' => 'relapse-attempt-0002'])->assertServerError();

        $this->assertSame([0, 0, 0, 0], [
            DB::table('relapses')->count(), DB::table('relapse_systems')->count(), DB::table('neuro_assessments')->count(), DB::table('idempotency_keys')->count(),
        ]);
        $this->assertSame(0, DB::table('audit_logs')->where('table_name', 'relapses')->count());
    }

    public function test_lists_are_arrays_and_on_update_an_absent_row_field_is_refused_not_read_as_null(): void
    {
        // null صريح للقائمة: 422 لا 500 (ولا يُقرأ قائمة فارغة تمحو المحفوظ)
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-01', 'therapies' => null])->assertUnprocessable()->assertJsonValidationErrors('therapies');
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-01', 'therapies' => ['oral_steroid']])->assertJsonValidationErrors('therapies.0');
        $this->assertSame(0, DB::table('relapses')->count());
        // عند الإنشاء: الحقل الغائب في السطر = غير مسجّل
        $saved = $this->create(['onset_date' => '2026-06-01', 'therapies' => [['therapy' => 'ivig', 'duration_days' => 5, 'details' => 'تفصيل اصطناعي']], 'triggers' => [['trigger_factor' => 'other', 'details' => 'سبب اصطناعي']]]);

        $form = $this->form($saved);
        foreach (['therapies.0.dose_mg_per_day', 'therapies.0.details', 'triggers.0.details'] as $field) {
            $body = $form;
            Arr::forget($body, $field);
            $this->putJson($this->url("relapses/{$saved['id']}"), $body)->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        foreach (['systems', 'triggers', 'therapies'] as $list) {
            $this->putJson($this->url("relapses/{$saved['id']}"), Arr::except($form, $list))->assertJsonValidationErrors($list);
            $this->putJson($this->url("relapses/{$saved['id']}"), [...$form, $list => null])->assertJsonValidationErrors($list);
        }
        $this->assertSame($saved['revision'], $this->show($saved['id'])['revision'], 'nothing written');

        // null صريح = مسح مقصود
        Arr::set($form, 'therapies.0.details', null);
        $edited = $this->putJson($this->url("relapses/{$saved['id']}"), $form)->assertOk()->json('data');
        $this->assertSame([null, 5], [$edited['therapies'][0]['details'], $edited['therapies'][0]['duration_days']]);
    }

    public function test_checks_on_saved_values_run_after_the_revision_so_a_stale_copy_gets_409_not_422(): void
    {
        $treatment = $this->treatment();
        $saved = $this->create(['onset_date' => '2026-06-01', 'treatment_id' => $treatment]);
        DB::table('relapse_treatments')->insert(['relapse_id' => $saved['id'], 'therapy' => 'ivig', 'dose_mg_per_day' => 400, 'duration_days' => 5]);
        $saved = $this->show($saved['id']);

        // محطة أخرى: مسحت جرعة IVIG التاريخية، وغيّرت العلاج المرتبط، وحُذف العلاج القديم
        $other = DB::table('treatments')->insertGetId(['patient_id' => $this->patient, 'medication_id' => DB::table('medications')->value('id'), 'is_current' => false]);
        DB::table('relapse_treatments')->where('relapse_id', $saved['id'])->update(['dose_mg_per_day' => null]);
        DB::table('relapses')->where('id', $saved['id'])->update(['treatment_id' => $other]);
        DB::table('treatments')->where('id', $treatment)->update(['deleted_at' => now()]);

        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'notes' => 'نسخة قديمة'])
            ->assertConflict()->assertJsonPath('reason', 'relapse_changed');
        $this->assertNull(DB::table('relapses')->value('notes'));

        // على آخر نسخة: الجرعة الجديدة لـ IVIG مرفوضة، والعلاج المحذوف لا يُربط من جديد
        $fresh = $this->show($saved['id']);
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($fresh), 'therapies' => [['therapy' => 'ivig', 'dose_mg_per_day' => 400, 'duration_days' => 5, 'details' => null]]])
            ->assertJsonValidationErrors('therapies.0.dose_mg_per_day');
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($fresh), 'treatment_id' => $treatment])->assertJsonValidationErrors('treatment_id');
        $this->update($fresh, ['notes' => 'آخر نسخة']);
    }

    public function test_historical_none_rows_are_kept_as_saved_never_erased_and_never_added_to(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01']);
        // بيانات سابقة لقاعدة «لا يوجد» الحصرية: «لا يوجد» مع غيره، و«لا يوجد» بتفاصيل
        DB::table('relapse_triggers')->insert([['relapse_id' => $saved['id'], 'trigger_factor' => 'none', 'details' => null], ['relapse_id' => $saved['id'], 'trigger_factor' => 'vaccine', 'details' => null]]);
        DB::table('relapse_treatments')->insert(['relapse_id' => $saved['id'], 'therapy' => 'none', 'dose_mg_per_day' => null, 'duration_days' => 2, 'details' => 'قيمة تاريخية']);
        $saved = $this->show($saved['id']);

        $kept = $this->update($saved, ['notes' => 'تعديل آخر']);
        $this->assertSame($saved['triggers'], $kept['triggers']);
        $this->assertSame($saved['therapies'], $kept['therapies']);

        $none = fn (array $changes) => ['therapies' => [['therapy' => 'none', 'dose_mg_per_day' => null, 'duration_days' => 2, 'details' => 'قيمة تاريخية', ...$changes]]];
        $this->putJson($this->url("relapses/{$kept['id']}"), [...$this->form($kept), ...$none(['details' => 'قيمة جديدة'])])->assertJsonValidationErrors('therapies.0.therapy');
        $this->putJson($this->url("relapses/{$kept['id']}"), [...$this->form($kept), 'triggers' => [...$kept['triggers'], ['trigger_factor' => 'severe_stress', 'details' => null]]])
            ->assertJsonValidationErrors('triggers');
        $this->assertSame($kept['revision'], $this->show($kept['id'])['revision']);

        // الإنقاص مقبول، ومسح القيمة التاريخية صراحة مقبول
        $edited = $this->update($kept, ['triggers' => [['trigger_factor' => 'none', 'details' => null]], ...$none(['duration_days' => null, 'details' => null])]);
        $this->assertSame([['none'], [null, null, null]], [array_column($edited['triggers'], 'trigger_factor'), array_values(Arr::except($edited['therapies'][0], 'therapy'))]);
    }

    public function test_a_linked_assessment_that_is_not_the_relapses_own_is_never_edited_or_deleted(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 3]);
        $own = DB::table('neuro_assessments')->value('id');
        $this->actingAsRole('admin');

        // تقييم ثانٍ مرتبط بالانتكاسة نفسها (بيانات غير متسقة)
        $second = DB::table('neuro_assessments')->insertGetId(['patient_id' => $this->patient, 'relapse_id' => $saved['id'], 'context' => 'relapse', 'assessment_date' => '2026-06-05', 'edss' => 6, 't25fw_unable' => false]);
        $saved = $this->show($saved['id']);
        // العرض: لا يُختار أحدهما عشوائياً تقييماً للانتكاسة
        $this->assertSame([null, null, true], [$saved['edss_during'], $saved['assessment_id'], $saved['assessment_mismatch']]);
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'edss_during' => 4])->assertConflict()->assertJsonPath('reason', 'relapse_assessment_mismatch');
        $this->deleteJson($this->url("relapses/{$saved['id']}?revision={$saved['revision']}"))->assertConflict()->assertJsonPath('reason', 'relapse_assessment_mismatch');
        $this->assertSame(['3.0', '6.0'], DB::table('neuro_assessments')->whereNull('deleted_at')->orderBy('id')->pluck('edss')->all());
        $this->assertNotSoftDeleted('relapses', ['id' => $saved['id']]);

        // التقييم الوحيد المرتبط لكن بسياق آخر أو ضمن زيارة: لا يُعدَّل من الانتكاسة
        DB::table('neuro_assessments')->where('id', $second)->delete();
        DB::table('neuro_assessments')->where('id', $own)->update(['context' => 'other']);
        $saved = $this->show($saved['id']);
        $this->assertSame([null, true], [$saved['edss_during'], $saved['assessment_mismatch']], 'an assessment of another context is not shown as the relapse one');
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'edss_during' => null])->assertConflict()->assertJsonPath('reason', 'relapse_assessment_mismatch');
        $this->assertSame([1, '3.0'], [DB::table('neuro_assessments')->whereNull('deleted_at')->count(), DB::table('neuro_assessments')->value('edss')]);

        DB::table('neuro_assessments')->where('id', $own)->update(['context' => 'relapse']);
        $this->assertFalse($this->show($saved['id'])['assessment_mismatch']);
        $this->update($this->show($saved['id']), ['edss_during' => 4]);
        $this->assertSame('4.0', DB::table('neuro_assessments')->value('edss'));
    }

    public function test_the_linked_assessment_keeps_its_own_date_unless_the_relapse_assessment_date_is_changed(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-03', 'edss_during' => 3]);
        // تاريخ مختلف من مصدر سابق
        $this->assertNull(DB::table('neuro_assessments')->value('assessed_by'), 'the current user is not assumed to be the assessor');
        $assessor = User::factory()->create(['role_id' => Role::where('code', 'doctor')->value('id')])->id;
        DB::table('neuro_assessments')->update(['assessment_date' => '2026-06-02', 'fs_visual' => 1, 'assessed_by' => $assessor]);
        $saved = $this->show($saved['id']);
        $this->assertSame(['2026-06-03', '2026-06-02'], [$saved['assessment_date'], $saved['assessment_record_date']]);

        $saved = $this->update($saved, ['notes' => 'تعديل آخر', 'edss_during' => 3.5]);
        $this->assertSame(['2026-06-02', '3.5', 1], [DB::table('neuro_assessments')->value('assessment_date'), DB::table('neuro_assessments')->value('edss'), DB::table('neuro_assessments')->value('fs_visual')]);

        $saved = $this->update($saved, ['assessment_date' => '2026-06-05']);
        $this->assertSame(['2026-06-05', '2026-06-05'], [DB::table('neuro_assessments')->value('assessment_date'), $saved['assessment_record_date']]);
        $this->assertSame(1, DB::table('neuro_assessments')->count(), 'no other assessment touched or added');
        $this->assertSame($assessor, DB::table('neuro_assessments')->value('assessed_by'), 'a recorded assessor is kept');
    }

    public function test_a_relapse_deleted_while_it_is_read_is_not_returned_as_active(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01']);
        $done = false;
        // بعد ربط المسار بالانتكاسة وقبل قراءتها: حذف من محطة أخرى
        DB::listen(function (QueryExecuted $query) use (&$done, $saved) {
            if (! $done && str_contains($query->sql, 'from `patients`') && str_contains($query->sql, 'lock in share mode')) {
                $done = true;
                DB::table('relapses')->where('id', $saved['id'])->update(['deleted_at' => now()]);
            }
        });

        $this->getJson($this->url("relapses/{$saved['id']}"))->assertNotFound();
        $this->assertTrue($done);
        $this->assertSame([], $this->getJson($this->url('relapses'))->assertOk()->json('data'));
    }

    public function test_none_trigger_details_follow_the_same_rule_new_ones_refused_saved_ones_kept_or_cleared(): void
    {
        $this->postJson($this->url('relapses'), ['onset_date' => '2026-06-01', 'triggers' => [['trigger_factor' => 'none', 'details' => 'جديد']]])
            ->assertJsonValidationErrors('triggers.0.trigger_factor');
        $saved = $this->create(['onset_date' => '2026-06-01']);
        DB::table('relapse_triggers')->insert(['relapse_id' => $saved['id'], 'trigger_factor' => 'none', 'details' => 'تفصيل تاريخي']);
        DB::table('relapse_treatments')->insert(['relapse_id' => $saved['id'], 'therapy' => 'none', 'duration_days' => 2, 'details' => 'قيمة تاريخية']);
        $saved = $this->show($saved['id']);

        $saved = $this->update($saved, ['severity' => 'mild']);
        $this->assertSame('تفصيل تاريخي', $saved['triggers'][0]['details']);
        $this->putJson($this->url("relapses/{$saved['id']}"), [...$this->form($saved), 'triggers' => [['trigger_factor' => 'none', 'details' => 'تغيير']]])
            ->assertJsonValidationErrors('triggers.0.trigger_factor');

        // مسح صريح لحقل واحد، ويبقى غيره
        $saved = $this->update($saved, [
            'triggers' => [['trigger_factor' => 'none', 'details' => null]],
            'therapies' => [['therapy' => 'none', 'dose_mg_per_day' => null, 'duration_days' => 2, 'details' => null]],
        ]);
        $this->assertSame([null, 2, null], [$saved['triggers'][0]['details'], $saved['therapies'][0]['duration_days'], $saved['therapies'][0]['details']]);
    }

    public function test_an_archived_patient_returns_404_for_relapses_read_after_route_binding(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01']);
        foreach (["relapses/{$saved['id']}", 'relapses'] as $path) {
            DB::table('patients')->where('id', $this->patient)->update(['deleted_at' => null]);
            $done = false;
            // بعد ربط المسار بالمريض (استعلامه الأول، بلا قفل) وقبل القراءة المقفلة: أرشفة من محطة أخرى
            DB::listen(function (QueryExecuted $query) use (&$done) {
                if (! $done && str_contains($query->sql, 'from `patients`') && ! str_contains($query->sql, 'lock in share mode')) {
                    $done = true;
                    DB::table('patients')->where('id', $this->patient)->update(['deleted_at' => now()]);
                }
            });
            $this->getJson($this->url($path))->assertNotFound();
            $this->assertTrue($done, $path);
        }
    }

    public function test_a_pseudo_relapse_is_not_counted_but_its_scored_assessment_stays_on_the_edss_curve(): void
    {
        $saved = $this->create(['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02', 'edss_during' => 4]);
        $this->update($saved, ['pseudo_relapse' => 'yes']);

        $summary = $this->getJson($this->url('summary'))->assertOk()->json('data');
        $this->assertSame([0, 0, null], [$summary['relapses']['recorded_total'], $summary['relapses']['recorded_last_12m'], $summary['relapses']['last_onset_date']]);
        $this->assertSame([['2026-06-02', 'relapse', 4.0]], array_map(fn ($point) => [$point['date'], $point['context'], (float) $point['edss']], $summary['edss']['history']));
        $this->assertSame(1, DB::table('neuro_assessments')->whereNull('deleted_at')->count(), 'reclassifying does not archive the assessment');
        $this->assertCount(1, $this->getJson($this->url('relapses'))->json('data'), 'still listed');
    }

    private function create(array $values): array
    {
        return $this->postJson($this->url('relapses'), $values)->assertCreated()->json('data');
    }

    private function show(int $id): array
    {
        return $this->getJson($this->url("relapses/$id"))->assertOk()->json('data');
    }

    private function update(array $record, array $changes): array
    {
        return $this->putJson($this->url("relapses/{$record['id']}"), [...$this->form($record), ...$changes])->assertOk()->json('data');
    }

    /** ما ترسله الواجهة عند التعديل: الحقول والقوائم كلها مع البصمة */
    private function form(array $record): array
    {
        return Arr::except($record, ['id', 'treatment_name', 'treatment_deleted', 'treatment_start_date', 'treatment_stop_date', 'assessment_id', 'assessment_record_date', 'assessment_mismatch', 'assessment_has_other_findings', 'created_at', 'updated_at']);
    }

    private function openAlerts(): int
    {
        return Alert::where(['patient_id' => $this->patient, 'rule' => 'relapse_unassessed'])->whereNull('resolved_at')->count();
    }

    /** ينفّذ $change مرة واحدة بعد التحقق من الطلب وقبل قفل المريض: كطلب متزامن حُفظ في تلك اللحظة */
    private function beforeLockingThePatient(callable $change): void
    {
        $done = false;
        DB::listen(function (QueryExecuted $query) use (&$done, $change) {
            if (! $done && str_contains($query->sql, 'from `patients`') && str_contains($query->sql, 'for update')) {
                $done = true;
                $change();
            }
        });
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function url(string $path): string
    {
        return "/api/patients/$this->patient/$path";
    }

    private function patient(): int
    {
        return DB::table('patients')->insertGetId([
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريض تجريبي', 'sex' => 'male',
        ]);
    }

    private function treatment(): int
    {
        return $this->postJson($this->url('treatments'), ['medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true])
            ->assertCreated()->json('data.id');
    }
}
