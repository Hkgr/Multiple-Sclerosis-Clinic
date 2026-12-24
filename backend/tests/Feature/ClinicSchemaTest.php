<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ClinicSchemaTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ReferenceDataSeeder::class);
    }

    public function test_every_enum_matches_its_lookup_labels(): void
    {
        $columns = DB::select("SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE type, COLUMN_COMMENT comment
            FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE = 'enum'");
        $this->assertNotEmpty($columns);

        foreach ($columns as $column) {
            $this->assertStringStartsWith('lookup:', $column->comment, "$column->t.$column->c");
            preg_match_all("/'([^']+)'/", $column->type, $matches);
            $labels = DB::table('lookup_options')->where('category', substr($column->comment, 7))->pluck('code')->all();
            $this->assertEqualsCanonicalizing($matches[1], $labels, "$column->t.$column->c");
        }
    }

    public function test_reference_seeder_can_run_again_and_keeps_clinic_edits(): void
    {
        $tables = ['lookup_options', 'roles', 'hospitals', 'medications', 'lab_tests'];
        $before = array_map(fn ($table) => DB::table($table)->count(), $tables);
        DB::table('medications')->where('name_en', 'Fingolimod')->update(['is_active' => false]);

        $this->seed(ReferenceDataSeeder::class);

        $this->assertSame($before, array_map(fn ($table) => DB::table($table)->count(), $tables));
        $this->assertEquals(0, DB::table('medications')->where('name_en', 'Fingolimod')->value('is_active'));
    }

    public function test_demo_user_is_not_created_outside_local(): void
    {
        $this->seed(DatabaseSeeder::class);

        $this->assertSame(0, User::count());
    }

    public function test_user_belongs_to_a_role(): void
    {
        $user = User::factory()->create(['role_id' => DB::table('roles')->where('code', 'doctor')->value('id')]);

        $this->assertSame('doctor', $user->role->code);
        $this->assertTrue($user->fresh()->is_active);
    }

    public function test_patient_summary_is_calculated(): void
    {
        $patient = $this->patient();
        $this->insert('diagnoses', ['patient_id' => $patient, 'diagnosis' => 'ms', 'phenotype' => 'rrms']);
        $this->insert('neuro_assessments', ['patient_id' => $patient, 'assessment_date' => '2026-01-01', 'context' => 'baseline', 'edss' => 2]);
        $this->insert('neuro_assessments', ['patient_id' => $patient, 'assessment_date' => '2026-06-01', 'context' => 'other', 'edss' => 3.5]);
        $this->insert('treatments', ['patient_id' => $patient, 'medication_id' => $this->medication('Fingolimod')]);
        $this->insert('relapses', ['patient_id' => $patient, 'onset_date' => now()->subMonth()->toDateString()]);
        $this->insert('relapses', ['patient_id' => $patient, 'onset_date' => now()->subWeek()->toDateString(), 'pseudo_relapse' => 'yes']);
        $panel = $this->insert('lab_panels', ['patient_id' => $patient, 'panel_date' => '2026-06-01', 'context' => 'routine']);
        DB::table('lab_results')->insert(['panel_id' => $panel, 'test_id' => DB::table('lab_tests')->where('code', 'WBC')->value('id'), 'numeric_value' => 5.4]);

        $summary = DB::table('v_patient_summary')->where('patient_id', $patient)->first();

        $this->assertSame('rrms', $summary->phenotype);
        $this->assertEquals(3.5, $summary->current_edss);
        $this->assertEquals(1.5, $summary->edss_change);
        $this->assertSame('Fingolimod', $summary->current_dmt);
        $this->assertEquals(1, $summary->relapses_last_12m);
        $this->assertEquals(5.4, $summary->last_wbc);
    }

    /** @param  callable(self): mixed  $statement */
    #[DataProvider('invalidData')]
    public function test_database_rejects_invalid_data(callable $statement, string $reason): void
    {
        try {
            $statement($this);
        } catch (QueryException $e) {
            // نتأكد أن الرفض جاء من القيد المقصود، وليس من خطأ آخر
            $this->assertStringContainsString($reason, $e->getMessage());

            return;
        }

        $this->fail("Expected the database to reject this ($reason).");
    }

    public static function invalidData(): array
    {
        return [
            'edss 0.5' => [fn (self $t) => $t->assess(['edss' => 0.5]), 'ck_assess_edss'],
            'edss 3.3' => [fn (self $t) => $t->assess(['edss' => 3.3]), 'ck_assess_edss'],
            'functional score too high' => [fn (self $t) => $t->assess(['fs_visual' => 7]), 'ck_fs_visual'],
            'repeated national id' => [fn (self $t) => [$t->patient(), $t->patient()], 'uq_patients_national_id'],
            'missing hospital' => [fn (self $t) => $t->patient(['hospital_id' => 999999]), 'fk_patients_hospital'],
            'pregnancy status for a male' => [fn (self $t) => $t->patient(['reproductive_status' => 'pregnant']), 'ck_patients_reproductive'],
            'pregnancy record for a male' => [fn (self $t) => $t->insert('pregnancies', ['patient_id' => $t->patient()]), 'fk_pregnancy_patient'],
            'changing a pregnant patient to male' => [function (self $t) {
                $patient = $t->patient(['sex' => 'female']);
                $t->insert('pregnancies', ['patient_id' => $patient]);
                DB::table('patients')->where('id', $patient)->update(['sex' => 'male']);
            }, 'fk_pregnancy_patient'],
            'phenotype without ms' => [fn (self $t) => $t->insert('diagnoses', ['patient_id' => $t->patient(), 'diagnosis' => 'cis', 'phenotype' => 'rrms']), 'ck_diagnosis_phenotype'],
            'two current diagnoses' => [function (self $t) {
                $patient = $t->patient();
                $t->insert('diagnoses', ['patient_id' => $patient, 'diagnosis' => 'cis']);
                $t->insert('diagnoses', ['patient_id' => $patient, 'diagnosis' => 'ms']);
            }, 'uq_diagnosis_current'],
            'relapse linked to another patient\'s treatment' => [function (self $t) {
                $treatment = $t->insert('treatments', ['patient_id' => $t->patient(), 'medication_id' => $t->medication('Fingolimod')]);
                $t->insert('relapses', ['patient_id' => $t->patient(['national_id' => '2']), 'onset_date' => '2026-01-01', 'treatment_id' => $treatment]);
            }, 'fk_relapse_treatment'],
            'infusion without a rituximab profile' => [function (self $t) {
                $patient = $t->patient();
                $treatment = $t->insert('treatments', ['patient_id' => $patient, 'medication_id' => $t->medication('Rituximab')]);
                $t->insert('infusions', ['patient_id' => $patient, 'treatment_id' => $treatment, 'infusion_date' => '2026-01-01']);
            }, 'fk_infusion_rituximab'],
            'unknown option' => [fn (self $t) => $t->patient(['sex' => 'x']), "'sex'"],
        ];
    }

    private function insert(string $table, array $values): int
    {
        return DB::table($table)->insertGetId($values);
    }

    private function patient(array $values = []): int
    {
        return $this->insert('patients', $values + [
            'national_id' => '1',
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01',
            'full_name' => 'Test Patient',
            'sex' => 'male',
        ]);
    }

    private function medication(string $name): int
    {
        return DB::table('medications')->where('name_en', $name)->value('id');
    }

    private function assess(array $values): int
    {
        return $this->insert('neuro_assessments', $values + ['patient_id' => $this->patient(), 'assessment_date' => '2026-01-01', 'context' => 'other']);
    }
}
