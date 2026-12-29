<?php

namespace Tests\Feature;

use App\Http\Resources\TreatmentResource;
use App\Models\Infusion;
use App\Models\Role;
use App\Models\Treatment;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * المرحلة 5A: إدارة العلاج الدوائي (3.1) وملف Rituximab (3.2): البصمة (revision)، وإعادة الإنشاء بالمفتاح نفسه،
 * والإيقاف والحذف والعلاقات التاريخية. السجل الأساسي والتسريبات في TreatmentTest، والتزامن الحقيقي في RealConcurrencyTest.
 */
class TreatmentManagementTest extends TestCase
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

    public function test_current_and_past_treatments_keep_zeros_and_nulls_and_two_different_drugs_may_be_current(): void
    {
        $zeros = $this->treatment('Fingolimod', ['relapses_1y_before' => 0, 'relapses_2y_before' => 0, 'edss_at_start' => 0, 'line_number' => 1]);
        $this->assertSame([0, 0, 0, 1, null, null, true], [
            $zeros['relapses_1y_before'], $zeros['relapses_2y_before'], (int) $zeros['edss_at_start'], $zeros['line_number'], $zeros['dose_regimen'], $zeros['start_date'], $zeros['is_current'],
        ]);
        $this->assertSame(0.0, (float) $zeros['edss_at_start']);

        // علاج سابق للتوثيق التاريخي: بلا تاريخ إيقاف ولا سببه، كما يسمح العقد
        $past = $this->treatment('Teriflunomide', ['is_current' => false, 'start_date' => '2020-01-01']);
        $this->assertSame([false, null, null], [$past['is_current'], $past['stop_date'], $past['stop_reason']]);

        // دواء آخر بجانب علاج حالي مختلف: كلاهما حالي، ولا يُوقف أحدهما الآخر
        $other = $this->treatment('Other', ['medication_other' => 'Ocrelizumab', 'dose_regimen' => '600 mg / 6 months']);
        $this->assertSame('Ocrelizumab', $other['medication_name']);
        $this->assertTrue(Treatment::find($zeros['id'])->is_current);
        $this->postJson($this->url('treatments'), ['medication_id' => $this->medication('Fingolimod'), 'is_current' => true])
            ->assertJsonValidationErrors(['medication_id' => 'هذا الدواء مسجّل كعلاج حالي للمريض.']);

        $list = $this->getJson($this->url('treatments'))->assertOk()->json('data');
        $this->assertSame([true, true, false], array_column($list, 'is_current'), 'current first');
        foreach ($list as $row) {
            $this->assertSame(Treatment::find($row['id'])->revision(), $row['revision']);
            $this->assertSame([0, false], [$row['infusions_count'], $row['medication_locked']]);
            $this->assertArrayNotHasKey('patient_id', $row);
        }
    }

    public function test_the_list_costs_the_same_queries_for_one_treatment_or_many(): void
    {
        $count = function () {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->getJson($this->url('treatments'))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $this->rituximab();
        $one = $count();
        $this->treatment('Fingolimod');
        $this->treatment('Cladribine', ['is_current' => false]);
        $this->treatment('Other', ['medication_other' => 'Natalizumab', 'is_current' => false]);
        $this->assertSame($one, $count(), 'no COUNT or revision query per treatment');
    }

    #[DataProvider('invalid')]
    public function test_invalid_values_are_refused_and_nothing_is_saved(array $values, string $field): void
    {
        $this->postJson($this->url('treatments'), $values + ['medication_id' => $this->medication('Fingolimod'), 'is_current' => false])->assertJsonValidationErrors($field);
        $this->assertSame(0, Treatment::withTrashed()->count());
    }

    public static function invalid(): array
    {
        return [
            'start after the clinic day' => [['start_date' => '2026-06-16'], 'start_date'],
            'stop after the clinic day' => [['stop_date' => '2026-06-16'], 'stop_date'],
            'stop before start' => [['start_date' => '2026-03-01', 'stop_date' => '2026-02-28'], 'stop_date'],
            'current with a stop reason' => [['is_current' => true, 'stop_reason' => 'side_effect'], 'stop_reason'],
            'edss 0.5' => [['edss_at_start' => 0.5], 'edss_at_start'],
            'one year above two years' => [['relapses_1y_before' => 2, 'relapses_2y_before' => 1], 'relapses_1y_before'],
            'line 21' => [['line_number' => 21], 'line_number'],
            'regimen over 150' => [['dose_regimen' => str_repeat('x', 151)], 'dose_regimen'],
            'notes over 5000' => [['notes' => str_repeat('x', 5001)], 'notes'],
        ];
    }

    public function test_rituximab_profile_links_only_the_patients_own_previous_treatment_and_never_itself(): void
    {
        $previous = $this->treatment('Fingolimod', ['is_current' => false]);
        $other = $this->patient();
        $foreign = DB::table('treatments')->insertGetId(['patient_id' => $other, 'medication_id' => $this->medication('Fingolimod'), 'is_current' => false]);

        $this->postJson($this->url('treatments'), $this->rituximabBody(['previous_treatment_id' => $foreign]))->assertJsonValidationErrors('rituximab.previous_treatment_id');
        $this->postJson($this->url('treatments'), $this->rituximabBody(['weight_at_start_kg' => 401]))->assertJsonValidationErrors('rituximab.weight_at_start_kg');
        $this->postJson($this->url('treatments'), $this->rituximabBody(['initial_regimen' => '1000x2', 'initial_regimen_other' => 'x']))->assertJsonValidationErrors('rituximab.initial_regimen_other');

        $rtx = $this->postJson($this->url('treatments'), $this->rituximabBody(['previous_treatment_id' => $previous['id']]))->assertCreated()->json('data');
        $this->assertSame([$previous['id'], 'Fingolimod'], [$rtx['rituximab']['previous_treatment_id'], $rtx['rituximab']['previous_treatment_name']]);
        $this->assertArrayNotHasKey('cd19', $rtx['rituximab']);

        $self = $this->form($rtx);
        $self['rituximab']['previous_treatment_id'] = $rtx['id'];
        $this->putJson($this->url("treatments/$rtx[id]"), $self)->assertJsonValidationErrors('rituximab.previous_treatment_id');
    }

    public function test_editing_only_the_notes_of_a_full_rituximab_keeps_every_other_value(): void
    {
        $previous = $this->treatment('Fingolimod', ['is_current' => false, 'start_date' => '2023-01-01', 'stop_date' => '2025-12-01', 'stop_reason' => 'clinical_activity', 'switch_type' => 'escalation']);
        $rtx = $this->postJson($this->url('treatments'), $this->full($previous['id']))->assertCreated()->json('data');
        $before = $this->getJson($this->url("treatments/$rtx[id]"))->assertOk()->json('data');

        $after = $this->putJson($this->url("treatments/$rtx[id]"), ['notes' => "سطر أول\nسطر ثانٍ"] + $this->form($before))->assertOk()->json('data');
        $keep = fn (array $data) => Arr::except($data, ['notes', 'revision', 'updated_at']);
        $this->assertSame($keep($before), $keep($after), 'start values, the profile and its previous treatment stay as saved');
        $this->assertSame("سطر أول\nسطر ثانٍ", $after['notes']);
        $this->assertNotSame($before['revision'], $after['revision']);
        $this->assertSame(['2026-01-10', 62.5, 0, 'other', 'دفعتان مقسّمتان'], [
            $after['start_date'], $after['rituximab']['weight_at_start_kg'], $after['relapses_1y_before'], $after['rituximab']['initial_regimen'], $after['rituximab']['initial_regimen_other'],
        ]);
    }

    public function test_stopping_a_treatment_updates_the_same_record_and_nothing_else(): void
    {
        $kept = $this->treatment('Other', ['medication_other' => 'Ocrelizumab']);
        $treatment = $this->treatment('Fingolimod', ['start_date' => '2025-01-01', 'dose_regimen' => '0.5 mg daily', 'adherence' => 'good', 'edss_at_start' => 2.5]);
        $visit = $this->visitOn($treatment['id']);

        $stopped = $this->putJson($this->url("treatments/$treatment[id]"), ['is_current' => false, 'stop_date' => '2026-06-01', 'stop_reason' => 'side_effect', 'switch_type' => 'lateral'] + $this->form($treatment))
            ->assertOk()->json('data');
        $this->assertSame([$treatment['id'], false, '2026-06-01', 'side_effect', 'lateral'], [$stopped['id'], $stopped['is_current'], $stopped['stop_date'], $stopped['stop_reason'], $stopped['switch_type']]);
        $this->assertSame(['2025-01-01', '0.5 mg daily', 'good', 2.5], [$stopped['start_date'], $stopped['dose_regimen'], $stopped['adherence'], $stopped['edss_at_start']]);
        $this->assertSame(2, Treatment::count(), 'no new record');
        $this->assertTrue(Treatment::find($kept['id'])->is_current, 'other current treatments are untouched');
        $this->assertSame($treatment['id'], DB::table('visits')->where('id', $visit)->value('treatment_id'));
        $this->getJson($this->url('summary'))->assertJsonPath('data.treatment.current.0.medication', 'Ocrelizumab')->assertJsonCount(1, 'data.treatment.current');
    }

    public function test_infusions_guard_delete_and_drug_and_a_deleted_treatment_keeps_its_name_in_history(): void
    {
        $rtx = $this->rituximab(['start_date' => '2026-01-01']);
        $infusion = $this->postJson($this->url('infusions'), ['treatment_id' => $rtx['id'], 'infusion_date' => '2026-06-01'])->assertCreated()->json('data.id');
        $opened = $this->getJson($this->url("treatments/$rtx[id]"))->json('data');
        $this->assertSame([1, true], [$opened['infusions_count'], $opened['medication_locked']]);

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("treatments/$rtx[id]?revision=$opened[revision]"))->assertConflict()->assertJsonPath('reason', 'treatment_has_infusions');
        $this->deleteJson($this->url("infusions/$infusion?revision=".Infusion::find($infusion)->revision()))->assertNoContent();
        $archived = $this->getJson($this->url("treatments/$rtx[id]"))->json('data');
        $this->assertSame([0, true], [$archived['infusions_count'], $archived['medication_locked']], 'an archived infusion still locks the drug');
        $this->assertNotSame($opened['revision'], $archived['revision']);
        $this->putJson($this->url("treatments/$rtx[id]"), ['medication_id' => $this->medication('Fingolimod'), 'rituximab' => null] + $this->form($archived))
            ->assertJsonValidationErrors(['medication_id' => 'سُجّلت تسريبات لهذا العلاج (ولو حُذفت لاحقاً فهي مؤرشفة)، فلا يمكن تغيير دوائه. سجّل الدواء الآخر علاجاً جديداً.']);

        // علاج سابق تشير إليه زيارة وملف Rituximab آخر: حذفه لا يمحو اسمه ولا يعطّل تعديلهما
        $old = $this->treatment('Fingolimod', ['is_current' => false]);
        $visit = $this->visitOn($old['id']);
        $this->actingAsRole('doctor');
        $next = $this->rituximab(['is_current' => false, 'rituximab' => ['target_disease' => 'ms', 'previous_treatment_id' => $old['id']]]);
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("treatments/$old[id]?revision=$old[revision]"))->assertNoContent();
        $this->assertSoftDeleted('treatments', ['id' => $old['id']]);

        $this->actingAsRole('doctor');
        $shown = $this->getJson($this->url("treatments/$next[id]"))->json('data');
        $this->assertSame([$old['id'], 'Fingolimod'], [$shown['rituximab']['previous_treatment_id'], $shown['rituximab']['previous_treatment_name']]);
        $this->putJson($this->url("treatments/$next[id]"), ['notes' => 'تعديل بعد حذف السابق'] + $this->form($shown))->assertOk();
        $visitData = $this->getJson($this->url("visits/$visit"))->json('data');
        $this->assertSame([$old['id'], 'Fingolimod'], [$visitData['treatment_id'], $visitData['treatment_name']]);
        $this->putJson($this->url("visits/$visit"), ['clinical_notes' => 'تعديل زيارة قديمة'] + Arr::except($visitData, ['id', 'doctor_name', 'treatment_name', 'created_at', 'updated_at', 'appointment']))->assertOk();
        $this->getJson($this->url('treatments'))->assertJsonMissing(['id' => $old['id']]);
    }

    public function test_a_stale_edit_stop_or_delete_is_refused_and_writes_nothing(): void
    {
        $treatment = $this->treatment('Fingolimod', ['start_date' => '2025-01-01']);
        $this->putJson($this->url("treatments/$treatment[id]"), ['notes' => 'المحطة الأولى'] + $this->form($treatment))->assertOk();
        $saved = DB::table('treatments')->find($treatment['id']);

        $this->putJson($this->url("treatments/$treatment[id]"), ['is_current' => false, 'stop_date' => '2026-06-01', 'stop_reason' => 'side_effect'] + $this->form($treatment))
            ->assertConflict()->assertJsonPath('reason', 'treatment_changed');
        $this->putJson($this->url("treatments/$treatment[id]"), Arr::except($this->form($treatment), 'revision'))->assertJsonValidationErrors('revision');
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("treatments/$treatment[id]?revision=$treatment[revision]"))->assertConflict()->assertJsonPath('reason', 'treatment_changed');
        $this->deleteJson($this->url("treatments/$treatment[id]"))->assertJsonValidationErrors('revision');
        $this->assertEquals($saved, DB::table('treatments')->find($treatment['id']));

        // تسريبة سُجّلت بعد فتح نافذة الحذف: البصمة تغيّرت
        $rtx = $this->rituximab();
        $this->actingAsRole('nurse');
        $this->postJson($this->url('infusions'), ['treatment_id' => $rtx['id'], 'infusion_date' => '2026-06-15'])->assertCreated();
        $this->actingAsRole('admin');
        $this->deleteJson($this->url("treatments/$rtx[id]?revision=$rtx[revision]"))->assertConflict()->assertJsonPath('reason', 'treatment_changed');
        $this->assertNull(Treatment::find($rtx['id'])->deleted_at);
    }

    public function test_the_same_attempt_key_returns_the_same_treatment_and_a_different_body_is_refused(): void
    {
        $body = ['medication_id' => $this->medication('Fingolimod'), 'is_current' => true, 'start_date' => '2026-06-01'];
        $first = $this->postJson($this->url('treatments'), $body, ['Idempotency-Key' => 'treatment-attempt-0001'])->assertCreated();
        // لولا المفتاح لرُفضت الإعادة «علاجاً حالياً مكرراً»: الإعادة تُفحص قبل التحقق
        $again = $this->postJson($this->url('treatments'), $body, ['Idempotency-Key' => 'treatment-attempt-0001'])->assertCreated()->assertHeader('Idempotent-Replayed', 'true');
        $this->assertSame($first->json('data.id'), $again->json('data.id'));
        $this->assertSame(1, Treatment::count());

        $this->postJson($this->url('treatments'), ['notes' => 'مختلف'] + $body, ['Idempotency-Key' => 'treatment-attempt-0001'])->assertJsonValidationErrors('idempotency_key');
        $this->postJson($this->url('treatments'), $body, ['Idempotency-Key' => 'treatment-attempt-0002'])->assertJsonValidationErrors('medication_id');
        $this->assertSame(1, Treatment::count());
    }

    public function test_the_returned_treatment_and_its_revision_are_one_version_even_after_a_concurrent_write(): void
    {
        $rtx = $this->rituximab(['notes' => 'قبل']);
        $loaded = Treatment::with(['medication', 'rituximab'])->find($rtx['id']);
        DB::table('treatments')->where('id', $rtx['id'])->update(['notes' => 'كتابة متزامنة']);
        DB::table('rituximab_profiles')->where('treatment_id', $rtx['id'])->update(['weight_at_start_kg' => 70]);

        $data = (new TreatmentResource($loaded))->resolve(request());
        $this->assertSame(['كتابة متزامنة', 70.0, Treatment::find($rtx['id'])->revision()], [$data['notes'], $data['rituximab']['weight_at_start_kg'], $data['revision']]);
    }

    public function test_permissions_and_another_patients_treatment(): void
    {
        $treatment = $this->treatment('Fingolimod');
        $form = $this->form($treatment);
        $other = $this->patient();

        $this->getJson("/api/patients/$other/treatments/$treatment[id]")->assertNotFound();
        $this->putJson("/api/patients/$other/treatments/$treatment[id]", $form)->assertNotFound();
        $this->deleteJson($this->url("treatments/$treatment[id]?revision=$treatment[revision]"))->assertForbidden();

        $this->actingAsRole('nurse');
        $this->putJson($this->url("treatments/$treatment[id]"), $form)->assertForbidden();
        $this->getJson($this->url("treatments/$treatment[id]"))->assertOk();
        $this->actingAsRole('researcher');
        $this->getJson($this->url("treatments/$treatment[id]"))->assertForbidden();
        $this->assertSame(1, Treatment::count());
    }

    /* ───────────── أدوات ───────────── */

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
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة تجريبية', 'sex' => 'female',
        ]);
    }

    private function medication(string $name): int
    {
        return DB::table('medications')->where('name_en', $name)->value('id');
    }

    private function treatment(string $medication, array $values = []): array
    {
        return $this->postJson($this->url('treatments'), $values + ['medication_id' => $this->medication($medication), 'is_current' => true])->assertCreated()->json('data');
    }

    private function rituximab(array $values = []): array
    {
        return $this->treatment('Rituximab', $values + ['rituximab' => ['target_disease' => 'ms']]);
    }

    private function rituximabBody(array $profile): array
    {
        return ['medication_id' => $this->medication('Rituximab'), 'is_current' => true, 'rituximab' => $profile + ['target_disease' => 'ms']];
    }

    /** Rituximab بكل حقول 3.1 و3.2: أصفار، ونظام «آخر» بتفاصيله، وعلاج سابق */
    private function full(int $previous): array
    {
        return [
            'medication_id' => $this->medication('Rituximab'), 'is_current' => true, 'line_number' => 2, 'dose_regimen' => '1000 mg x2',
            'start_date' => '2026-01-10', 'drug_source' => 'organization', 'start_reason' => 'previous_failure',
            'relapses_1y_before' => 0, 'relapses_2y_before' => 1, 'edss_at_start' => 3.5, 'gd_lesions_before' => 'yes',
            'adherence' => 'good', 'effectiveness' => 'not_assessed', 'main_side_effect' => 'none', 'notes' => 'ملاحظة',
            'rituximab' => [
                'target_disease' => 'ms', 'previous_treatment_id' => $previous, 'weight_at_start_kg' => 62.5, 'start_reason' => 'previous_failure',
                'initial_regimen' => 'other', 'initial_regimen_other' => 'دفعتان مقسّمتان', 'hbv_prophylaxis' => 'not_applicable',
            ],
        ];
    }

    private function visitOn(int $treatment): int
    {
        return DB::table('visits')->insertGetId([
            'patient_id' => $this->patient, 'hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-10',
            'visit_type' => 'follow_up', 'treatment_id' => $treatment, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** ما يرسله نموذج التعديل: العلاج كما أعاده الخادم، دون حقول العرض */
    private function form(array $record): array
    {
        $form = Arr::except($record, ['id', 'medication_name', 'infusions_count', 'medication_locked', 'created_at', 'updated_at']);
        if ($form['rituximab']) {
            unset($form['rituximab']['previous_treatment_name']);
        }

        return $form;
    }
}
