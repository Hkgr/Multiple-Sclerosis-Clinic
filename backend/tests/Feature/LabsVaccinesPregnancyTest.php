<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\LabPanel;
use App\Models\Pregnancy;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** القسم 2 من السجل، وتحاليل المتابعة 5.3 */
class LabsVaccinesPregnancyTest extends TestCase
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

    public function test_every_lab_of_the_register_is_saved_and_returned(): void
    {
        $results = DB::table('lab_tests')->orderBy('sort_order')->get()
            ->map(fn ($test) => ['code' => $test->code, 'value' => $test->result_type === 'numeric' ? 1.25 : 'negative'])->all();
        $treatment = $this->treatment();
        $panel = $this->labs([
            'context' => 'pre_treatment', 'treatment_id' => $treatment, 'recent_infection' => true, 'recent_infection_details' => 'التهاب بولي',
            'other_tests' => 'IgA طبيعي', 'interpretation' => 'يمكن البدء', 'results' => $results,
        ]);

        $this->assertCount(21, $results);
        $this->assertEquals($results, $panel['results']);
        $this->assertSame([$treatment, true, 'التهاب بولي'], [$panel['treatment_id'], $panel['recent_infection'], $panel['recent_infection_details']]);

        // حفظ بلا تغيير لا يضيف شيئاً للسجل
        $audits = DB::table('audit_logs')->count();
        $this->putJson($this->url("labs/$panel[id]"), $this->form($panel))->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());

        $this->putJson($this->url("labs/$panel[id]"), ['results' => [['code' => 'HIV', 'value' => 'not_done']]] + $this->form($panel))
            ->assertOk()->assertJsonPath('data.results', [['code' => 'HIV', 'value' => 'not_done']]);
        $this->assertSame(1, DB::table('lab_results')->count());
    }

    #[DataProvider('invalidLabs')]
    public function test_invalid_labs(array $values, string $field): void
    {
        $this->postJson($this->url('labs'), $values + ['panel_date' => '2026-06-15', 'context' => 'routine'])->assertJsonValidationErrors($field);
        $this->assertSame(0, LabPanel::count());
    }

    public static function invalidLabs(): array
    {
        $results = fn (array $rows) => ['results' => array_map(fn ($code, $value) => compact('code', 'value'), array_keys($rows), $rows)];

        return [
            'empty' => [[], 'results'],
            'future' => [['panel_date' => '2026-06-16'] + $results(['WBC' => 5]), 'panel_date'],
            'unknown test' => [$results(['XYZ' => 5]), 'results.0.code'],
            'repeated test' => [['results' => [['code' => 'WBC', 'value' => 5], ['code' => 'WBC', 'value' => 6]]], 'results.0.code'],
            'text for a number' => [$results(['WBC' => 'negative']), 'results.0.value'],
            'negative number' => [$results(['WBC' => -1]), 'results.0.value'],
            'number for a yes/no test' => [$results(['HBSAG' => 5]), 'results.0.value'],
            'a list as a value' => [$results(['WBC' => [5]]), 'results.0.value'],
            'hemoglobin in g/L' => [$results(['HB' => 120]), 'results.0.value'],
            'platelets as cells' => [$results(['PLT' => 250000]), 'results.0.value'],
            'lymphocytes as cells' => [$results(['WBC' => 5.4, 'ALC' => 800]), 'results.1.value'],
            'infection details without infection' => [['recent_infection' => false, 'recent_infection_details' => 'x'], 'recent_infection_details'],
            'treatment for a routine panel' => [['treatment_id' => 1] + $results(['WBC' => 5]), 'treatment_id'],
        ];
    }

    public function test_labs_link_only_to_this_patients_records(): void
    {
        $treatment = $this->treatment();
        $other = $this->patient();
        $this->postJson("/api/patients/$other/labs", ['panel_date' => '2026-06-15', 'context' => 'pre_treatment', 'treatment_id' => $treatment, 'results' => [['code' => 'WBC', 'value' => 5]]])
            ->assertJsonValidationErrors('treatment_id');

        // حذف العلاج لا يمنع تعديل تحاليل مرتبطة به
        $panel = $this->labs(['context' => 'pre_treatment', 'treatment_id' => $treatment]);
        $this->getJson("/api/patients/$other/labs/$panel[id]")->assertNotFound();
        $this->deleteJson($this->url("treatments/$treatment"))->assertForbidden();
        DB::table('treatments')->where('id', $treatment)->update(['deleted_at' => now()]);
        $this->putJson($this->url("labs/$panel[id]"), ['interpretation' => 'x'] + $this->form($panel))->assertOk();
        $this->postJson($this->url('labs'), $this->form($panel))->assertJsonValidationErrors('treatment_id');
    }

    public function test_cbc_closes_the_infusion_alert(): void
    {
        $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => '2026-06-18'])->assertCreated();
        $open = fn () => Alert::where('rule', 'infusion_labs_missing')->whereNull('resolved_at')->count();
        $this->assertSame(1, $open());

        $this->labs(['results' => [['code' => 'HB', 'value' => 12]]]);
        $this->assertSame(1, $open());

        $panel = $this->labs();
        $this->assertSame(0, $open());

        $this->actingAsRole('admin');
        $this->deleteJson($this->url("labs/$panel[id]?revision=$panel[revision]"))->assertNoContent();
        $this->assertSame(1, $open());
    }

    public function test_retried_saves_do_not_repeat_the_record(): void
    {
        foreach (['labs' => ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'WBC', 'value' => 5]]], 'pregnancies' => ['outcome' => 'ongoing']] as $path => $body) {
            $send = fn () => $this->withHeader('Idempotency-Key', 'attempt-1234567890')->postJson($this->url($path), $body)->assertCreated();
            $id = $send()->json('data.id');
            $send()->assertJsonPath('data.id', $id)->assertHeader('Idempotent-Replayed', 'true');
        }

        $this->assertSame([1, 1], [LabPanel::count(), Pregnancy::count()]);
    }

    public function test_vaccines_are_one_list(): void
    {
        $list = [
            ['vaccine' => 'influenza', 'vaccine_other' => null, 'last_dose_date' => '2025-10-01', 'dose_number' => 2, 'reaction_notes' => 'حرارة خفيفة'],
            ['vaccine' => 'other', 'vaccine_other' => 'الكزاز', 'last_dose_date' => null, 'dose_number' => null, 'reaction_notes' => null],
        ];
        $save = fn (array $vaccines) => $this->putJson($this->url('vaccines'), ['vaccines' => $vaccines]);

        $save($list)->assertOk()->assertExactJson(['data' => $list]);
        $this->getJson($this->url('vaccines'))->assertExactJson(['data' => $list]);
        $audits = DB::table('audit_logs')->count();
        $save($list)->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());

        $save([['vaccine' => 'other']])->assertJsonValidationErrors('vaccines.0.vaccine_other');
        $save([['vaccine' => 'vzv', 'vaccine_other' => 'x']])->assertJsonValidationErrors('vaccines.0.vaccine_other');
        $save([['vaccine' => 'vzv'], ['vaccine' => 'vzv']])->assertJsonValidationErrors('vaccines.0.vaccine');
        $save([['vaccine' => 'vzv', 'last_dose_date' => '2027-01-01']])->assertJsonValidationErrors('vaccines.0.last_dose_date');
        $this->putJson($this->url('vaccines'), [])->assertJsonValidationErrors('vaccines');
        $this->assertSame(2, DB::table('patient_vaccines')->count());

        $save([])->assertOk()->assertExactJson(['data' => []]);
    }

    public function test_pregnancy_record_and_alert(): void
    {
        $treatment = $this->treatment();
        $critical = fn () => Alert::where(['rule' => 'pregnancy_treatment', 'level' => 'critical'])->whereNull('resolved_at')->count();
        $pregnancy = $this->postJson($this->url('pregnancies'), [
            'pregnancy_start_date' => '2025-06-01', 'treatment_id' => $treatment, 'exposure_trimester_1' => true, 'exposure_trimester_2' => false, 'exposure_trimester_3' => false, 'outcome' => 'ongoing',
        ])->assertCreated()->assertJsonPath('data.treatment_name', 'Fingolimod')->assertJsonMissingPath('data.patient_sex')->json('data');

        // الحمل المستمر ينبّه ولو لم تُحدَّث الحالة الإنجابية
        $this->assertSame(1, $critical());
        $this->postJson($this->url('pregnancies'), ['outcome' => 'ongoing'])->assertJsonValidationErrors('outcome');

        $born = ['outcome' => 'live_birth', 'treatment_stop_date' => '2025-07-01', 'relapse_12m_postpartum' => 'no', 'treatment_resume_date' => '2026-04-01'] + $this->form($pregnancy);
        $this->putJson($this->url("pregnancies/$pregnancy[id]"), $born)->assertOk()->assertJsonPath('data.outcome', 'live_birth');
        $this->assertSame(0, $critical());

        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'pregnant'])->assertOk();
        $this->assertSame(1, $critical());
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => null])->assertOk();
        $this->assertSame(0, $critical());
    }

    #[DataProvider('invalidPregnancies')]
    public function test_invalid_pregnancies(array $values, string $field): void
    {
        $this->postJson($this->url('pregnancies'), $values)->assertJsonValidationErrors($field);
        $this->assertSame(0, Pregnancy::count());
    }

    public static function invalidPregnancies(): array
    {
        return [
            'empty' => [[], 'outcome'],
            'postpartum while ongoing' => [['outcome' => 'ongoing', 'relapse_12m_postpartum' => 'no'], 'relapse_12m_postpartum'],
            'resumed while ongoing' => [['outcome' => 'ongoing', 'treatment_resume_date' => '2026-01-01'], 'treatment_resume_date'],
            'resumed before stopping' => [['treatment_stop_date' => '2026-02-01', 'treatment_resume_date' => '2026-01-01'], 'treatment_resume_date'],
            'resumed before pregnancy' => [['pregnancy_start_date' => '2026-02-01', 'treatment_resume_date' => '2026-01-01'], 'treatment_resume_date'],
            'unknown treatment' => [['treatment_id' => 999], 'treatment_id'],
        ];
    }

    public function test_pregnancy_is_refused_for_a_male(): void
    {
        DB::table('patients')->where('id', $this->patient)->update(['sex' => 'male']);
        $this->postJson($this->url('pregnancies'), ['outcome' => 'live_birth'])->assertJsonValidationErrors('patient');
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => 'pregnant'])->assertJsonValidationErrors('reproductive_status');
    }

    public function test_permissions(): void
    {
        $panel = $this->labs();

        $this->actingAsRole('nurse');
        $this->labs();
        $this->putJson($this->url('vaccines'), ['vaccines' => []])->assertOk();
        $this->getJson($this->url('pregnancies'))->assertOk();
        $this->postJson($this->url('pregnancies'), ['outcome' => 'live_birth'])->assertForbidden();
        $this->putJson($this->url('reproductive-status'), ['reproductive_status' => null])->assertForbidden();
        $this->deleteJson($this->url("labs/$panel[id]"))->assertForbidden();

        $this->actingAsRole('researcher');

        foreach (['labs', 'vaccines', 'pregnancies'] as $path) {
            $this->getJson($this->url($path))->assertForbidden();
        }
    }

    public function test_lookups_list_the_lab_tests(): void
    {
        $tests = collect($this->getJson('/api/lookups')->assertOk()->json('data.lab_tests'))->keyBy('code');
        $this->assertSame(['numeric', 'g/dL', 30], [$tests['HB']['result_type'], $tests['HB']['unit'], $tests['HB']['max']]);
        $this->assertSame(['qualitative', null], [$tests['HIV']['result_type'], $tests['HIV']['max']]);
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

    private function treatment(): int
    {
        return $this->postJson($this->url('treatments'), ['medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true])
            ->assertCreated()->json('data.id');
    }

    private function labs(array $values = []): array
    {
        return $this->postJson($this->url('labs'), $values + ['panel_date' => '2026-06-15', 'context' => 'routine', 'results' => [['code' => 'WBC', 'value' => 5.4]]])
            ->assertCreated()->json('data');
    }

    /** ما ترسله الواجهة عند الحفظ */
    private function form(array $record): array
    {
        return Arr::except($record, ['id', 'treatment', 'infusion', 'created_at', 'updated_at']);
    }
}
