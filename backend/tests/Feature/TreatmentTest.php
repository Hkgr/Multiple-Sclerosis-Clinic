<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\Appointment;
use App\Models\Infusion;
use App\Models\NeuroAssessment;
use App\Models\Role;
use App\Models\Treatment;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class TreatmentTest extends TestCase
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

    public function test_treatment_history_and_switch_to_rituximab(): void
    {
        $old = $this->treatment('Fingolimod', ['start_date' => '2024-01-01', 'edss_at_start' => 2.5, 'relapses_1y_before' => 1, 'relapses_2y_before' => 2]);
        $this->assertSame([true, 2.5, null, 0], [$old['is_current'], $old['edss_at_start'], $old['rituximab'], $old['infusions_count']]);

        $this->putJson($this->url("treatments/$old[id]"), ['is_current' => false, 'stop_date' => '2025-12-01', 'stop_reason' => 'clinical_activity'] + $this->form($old))->assertOk();
        $new = $this->treatment('Rituximab', ['start_date' => '2026-01-01', 'rituximab' => ['target_disease' => 'ms', 'previous_treatment_id' => $old['id'], 'initial_regimen' => '1000x2', 'weight_at_start_kg' => 60.5]]);

        $this->assertSame([$old['id'], 60.5], [$new['rituximab']['previous_treatment_id'], $new['rituximab']['weight_at_start_kg']]);
        $this->getJson($this->url('treatments'))->assertJsonPath('data.0.medication_name', 'Rituximab')->assertJsonPath('data.1.medication_name', 'Fingolimod');
        $this->assertDatabaseHas('audit_logs', ['action' => 'create', 'table_name' => 'rituximab_profiles', 'record_id' => $new['id']]);

        // حفظ بلا تغيير لا يضيف شيئاً
        $audits = DB::table('audit_logs')->count();
        $this->putJson($this->url("treatments/$new[id]"), $this->form($new))->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());
    }

    #[DataProvider('invalidTreatments')]
    public function test_invalid_treatment(string $medication, array $changes, string $field): void
    {
        $this->postJson($this->url('treatments'), $changes + ['medication_id' => $this->medication($medication), 'is_current' => true])->assertJsonValidationErrors($field);
        $this->assertSame(0, Treatment::count());
    }

    public static function invalidTreatments(): array
    {
        return [
            'other without name' => ['Other', [], 'medication_other'],
            'name without other' => ['Fingolimod', ['medication_other' => 'x'], 'medication_other'],
            'rituximab without profile' => ['Rituximab', [], 'rituximab'],
            'rituximab without target' => ['Rituximab', ['rituximab' => ['initial_regimen' => '500x1']], 'rituximab.target_disease'],
            'regimen other without text' => ['Rituximab', ['rituximab' => ['target_disease' => 'ms', 'initial_regimen' => 'other']], 'rituximab.initial_regimen_other'],
            'profile for another drug' => ['Fingolimod', ['rituximab' => ['target_disease' => 'ms']], 'rituximab'],
            'current with stop date' => ['Fingolimod', ['stop_date' => '2026-01-01'], 'stop_date'],
            'stop before start' => ['Fingolimod', ['is_current' => false, 'start_date' => '2026-02-01', 'stop_date' => '2026-01-01'], 'stop_date'],
            'relapses' => ['Fingolimod', ['relapses_1y_before' => 3, 'relapses_2y_before' => 2], 'relapses_1y_before'],
            'edss' => ['Fingolimod', ['edss_at_start' => 2.2], 'edss_at_start'],
        ];
    }

    public function test_same_drug_cannot_be_current_twice(): void
    {
        $this->treatment('Fingolimod');
        $this->postJson($this->url('treatments'), ['medication_id' => $this->medication('Fingolimod'), 'is_current' => true])->assertJsonValidationErrors('medication_id');
        $this->treatment('Other', ['medication_other' => 'Ocrelizumab']);
        $this->treatment('Other', ['medication_other' => 'Natalizumab']);
        $this->treatment('Fingolimod', ['is_current' => false]);
    }

    public function test_treatment_with_infusions_keeps_its_drug_and_cannot_be_deleted(): void
    {
        $treatment = $this->rituximab();
        $infusion = $this->infusion($treatment['id']);
        $change = ['medication_id' => $this->medication('Fingolimod'), 'rituximab' => null] + $this->form($treatment);
        $this->putJson($this->url("treatments/$treatment[id]"), $change)->assertJsonValidationErrors('medication_id');

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("treatments/$treatment[id]?revision=".Treatment::find($treatment['id'])->revision()))->assertConflict();
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=".Infusion::find($infusion['id'])->revision()))->assertNoContent();
        $change['revision'] = Treatment::find($treatment['id'])->revision();
        $this->putJson($this->url("treatments/$treatment[id]"), $change)->assertJsonValidationErrors('medication_id'); // المحذوفة تبقى مؤرشفة
        $this->deleteJson($this->url("treatments/$treatment[id]?revision=$change[revision]"))->assertNoContent();
        $this->assertSame(0, Treatment::count());

        // بلا تسريبات يمكن تصحيح الدواء، ويُحذف ملف Rituximab معه
        $wrong = $this->rituximab();
        $this->putJson($this->url("treatments/$wrong[id]"), ['medication_id' => $this->medication('Fingolimod'), 'rituximab' => null] + $this->form($wrong))
            ->assertOk()->assertJsonPath('data.rituximab', null);
    }

    public function test_nurse_records_a_full_infusion(): void
    {
        $treatment = $this->rituximab();
        $this->actingAsRole('nurse');
        $infusion = $this->infusion($treatment['id'], [
            'cycle_number' => 3, 'dose_mg' => 1000, 'timing' => 'late', 'delay_days' => 10, 'dose_completed' => false, 'incomplete_reason' => 'reaction',
            'had_reaction' => true, 'reaction_severity' => 'mild', 'was_stopped' => true, 'was_resumed' => false,
            'premedications' => [['premedication' => 'steroid'], ['premedication' => 'other', 'details' => 'x']],
            'reactions' => [['reaction' => 'fever']], 'actions' => [['action' => 'slow_rate'], ['action' => 'medication']],
            'assessment' => ['edss' => 4], 'next_dose_decision' => 'give', 'next_appointment' => ['appointment_date' => '2026-12-15'],
        ]);

        $this->assertSame([2, 1, 2], array_map(fn ($list) => count($infusion[$list]), Infusion::LISTS));
        $this->assertEquals(['infusion', 4, '2026-06-15'], [$infusion['assessment']['context'], $infusion['assessment']['edss'], $infusion['assessment']['assessment_date']]);
        $this->assertDatabaseHas('appointments', ['source_infusion_id' => $infusion['id'], 'appointment_type' => 'infusion', 'visit_type' => null, 'appointment_date' => '2026-12-15']);
        $this->getJson($this->url('infusions'))->assertJsonPath('data.0.cycle_number', 3)->assertJsonPath('data.0.edss', 4);

        $audits = DB::table('audit_logs')->count();
        $this->putJson($this->url("infusions/$infusion[id]"), $this->form($infusion))->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());

        $this->putJson($this->url("infusions/$infusion[id]"), ['had_reaction' => false] + $this->form($infusion))
            ->assertJsonValidationErrors(['reaction_severity', 'was_stopped', 'reactions', 'actions']);
        $this->putJson($this->url("infusions/$infusion[id]"), Arr::except($this->form($infusion), 'dose_mg'))->assertJsonValidationErrors('dose_mg');
    }

    #[DataProvider('invalidInfusions')]
    public function test_invalid_infusion(array $changes, string $field): void
    {
        $treatment = $this->rituximab(['start_date' => '2026-01-01']);
        $this->postJson($this->url('infusions'), $changes + ['treatment_id' => $treatment['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors($field);
        $this->assertSame(0, Infusion::count());
    }

    public static function invalidInfusions(): array
    {
        return [
            'dose' => [['dose_mg' => 750], 'dose_mg'],
            'before treatment' => [['infusion_date' => '2025-12-31'], 'infusion_date'],
            'future' => [['infusion_date' => '2026-06-17'], 'infusion_date'],
            'delay when on time' => [['timing' => 'on_time', 'delay_days' => 3], 'delay_days'],
            'reason when completed' => [['dose_completed' => true, 'incomplete_reason' => 'reaction'], 'incomplete_reason'],
            'reason when not asked' => [['incomplete_reason' => 'reaction'], 'incomplete_reason'],
            'reactions without reaction' => [['reactions' => [['reaction' => 'fever']]], 'reactions'],
            'resumed without stop' => [['had_reaction' => true, 'was_resumed' => true], 'was_resumed'],
            'reason with give' => [['next_dose_decision' => 'give', 'postpone_stop_reason' => 'x'], 'postpone_stop_reason'],
            'next after stop' => [['next_dose_decision' => 'stop', 'next_appointment' => ['appointment_date' => '2026-12-01']], 'next_appointment.appointment_date'],
            'next before infusion' => [['next_appointment' => ['appointment_date' => '2026-06-15']], 'next_appointment.appointment_date'],
        ];
    }

    public function test_infusions_are_for_the_patients_own_rituximab_once_a_day(): void
    {
        $other = $this->treatment('Fingolimod');
        $this->postJson($this->url('infusions'), ['treatment_id' => $other['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors('treatment_id');

        $rituximab = $this->rituximab();
        $this->infusion($rituximab['id']);
        $this->postJson($this->url('infusions'), ['treatment_id' => $rituximab['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors('infusion_date');
        $stranger = $this->patient();
        $this->postJson("/api/patients/$stranger/infusions", ['treatment_id' => $rituximab['id'], 'infusion_date' => '2026-06-15'])->assertJsonValidationErrors('treatment_id');
        $this->getJson("/api/patients/$stranger/treatments/$rituximab[id]")->assertNotFound();
    }

    public function test_infusion_completes_only_its_own_kind_of_appointment(): void
    {
        $treatment = $this->rituximab();
        $followUp = $this->appointment(['appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15']);
        $booked = $this->appointment(['appointment_date' => '2026-06-15']);
        $infusion = $this->infusion($treatment['id'], ['assessment' => ['edss' => 2], 'next_appointment' => ['appointment_date' => '2026-12-15']]);

        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'completed', 'infusion_id' => $infusion['id'], 'visit_id' => null]);
        $this->assertDatabaseHas('appointments', ['id' => $followUp, 'status' => 'scheduled']);
        $this->putJson("/api/appointments/$booked/status", ['status' => 'missed', 'revision' => $this->revisionOf($booked)])->assertConflict();
        $this->putJson($this->url("assessments/{$infusion['assessment']['id']}"), ['context' => 'other'] + $infusion['assessment'])->assertConflict();

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("infusions/$infusion[id]?revision=".Infusion::find($infusion['id'])->revision()))->assertNoContent();
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'scheduled', 'infusion_id' => null]);
        $this->assertSame([0, 1], [NeuroAssessment::count(), Appointment::where('status', 'cancelled')->count()]);
    }

    public function test_upcoming_infusions_show_the_last_dose_and_alerts(): void
    {
        $treatment = $this->rituximab();
        $this->infusion($treatment['id'], ['infusion_date' => '2025-12-01', 'cycle_number' => 1, 'dose_mg' => 500]);
        $this->infusion($treatment['id'], ['infusion_date' => '2026-01-01', 'cycle_number' => 2, 'dose_mg' => 1000]);
        $this->appointment(['appointment_date' => '2026-06-18']);
        $this->appointment(['appointment_type' => 'follow_up', 'appointment_date' => '2026-06-18']);

        $url = '/api/appointments?from=2026-06-15&to=2026-06-21';
        $this->getJson("$url&type=infusion")->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.infusion', ['last_date' => '2026-01-01', 'last_cycle' => 2, 'last_dose_mg' => 1000, 'alerts' => ['infusion_labs_missing']])
            ->assertJsonPath('data.0.patient.treatment', 'Rituximab');
        $this->getJson("$url&type=follow_up")->assertJsonPath('data.0.infusion', null);
    }

    public function test_stopping_rituximab_alerts_about_the_booked_infusion(): void
    {
        $treatment = $this->rituximab();
        $appointment = $this->appointment(['appointment_date' => '2026-08-01']);
        $this->assertSame(0, Alert::open()->count());

        $this->putJson($this->url("treatments/$treatment[id]"), ['is_current' => false, 'stop_date' => '2026-06-10'] + $this->form($treatment))->assertOk();
        $this->assertSame(['infusion_stopped', 'critical', (string) $appointment], array_values(Alert::open()->sole()->only(['rule', 'level', 'subject'])));

        $this->putJson("/api/appointments/$appointment/status", ['status' => 'cancelled', 'revision' => $this->revisionOf($appointment)])->assertOk();
        $this->assertSame(0, Alert::open()->count());
    }

    public function test_permissions_per_role(): void
    {
        $treatment = $this->rituximab();

        foreach (['doctor' => [200, 422, 422, 403], 'nurse' => [200, 403, 422, 403], 'data_entry' => [200, 422, 422, 403], 'researcher' => [403, 403, 403, 403]] as $role => $expected) {
            $this->actingAsRole($role);
            $this->assertSame($expected, [
                $this->getJson($this->url('treatments'))->status(),
                $this->postJson($this->url('treatments'), [])->status(),
                $this->postJson($this->url('infusions'), [])->status(),
                $this->deleteJson($this->url("treatments/$treatment[id]"))->status(),
            ], $role);
        }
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

    private function infusion(int $treatment, array $values = []): array
    {
        return $this->postJson($this->url('infusions'), $values + ['treatment_id' => $treatment, 'infusion_date' => '2026-06-15'])->assertCreated()->json('data');
    }

    private function appointment(array $values): int
    {
        return $this->postJson('/api/appointments', $values + ['patient_id' => $this->patient, 'appointment_type' => 'infusion'])->assertCreated()->json('data.id');
    }

    /** ما ترسله الواجهة عند الحفظ */
    private function form(array $record): array
    {
        $form = Arr::except($record, ['id', 'medication_name', 'infusions_count', 'medication_locked', 'created_at', 'updated_at']);
        if (! empty($form['rituximab'])) {
            unset($form['rituximab']['previous_treatment_name']);
        }

        return $form;
    }

    /** بصمة الموعد كما هو محفوظ الآن، كما يرسلها النموذج المفتوح عليه */
    private function revisionOf(int $appointment): string
    {
        return Appointment::findOrFail($appointment)->revision();
    }
}
