<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Patient;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PatientTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAsRole('doctor');
    }

    public function test_doctor_registers_a_full_patient(): void
    {
        $response = $this->postJson('/api/patients', $this->payload([
            'national_id' => ' ٠١٢٣٤٥ ',
            'phone' => '٠٩٩١',
            'height_cm' => 165.5,
            'comorbidities' => [['comorbidity' => 'diabetes'], ['comorbidity' => 'other', 'details' => 'ربو']],
            'allergies' => [['allergen' => 'Penicillin', 'reaction' => 'طفح']],
            'medications' => [['drug_name' => 'Metformin', 'dose' => '500 mg']],
            'history' => [
                'first_symptom_year' => 2020, 'first_symptom_month' => 3,
                'relapses_before_registration' => 4, 'relapses_12m_before_registration' => 1,
                'symptoms' => [['neuro_system' => 'visual'], ['neuro_system' => 'sensory']],
            ],
            'diagnosis' => [
                'diagnosis' => 'ms', 'phenotype' => 'rrms', 'diagnosis_date' => '2021-05-01', 'diagnosis_date_precision' => 'month', 'dis_met' => true,
                'findings' => [['category' => 'dis_region', 'code' => 'optic_nerve'], ['category' => 'exclusion_test', 'code' => 'other', 'details' => 'x']],
            ],
        ]))->assertCreated();

        $response->assertJsonPath('data.national_id', '012345')
            ->assertJsonPath('data.phone', '0991')
            ->assertJsonPath('data.height_cm', 165.5)
            ->assertJsonPath('data.follow_up_status', 'active')
            ->assertJsonPath('data.registration_date', '2026-01-10')
            ->assertJsonCount(2, 'data.comorbidities')
            ->assertJsonPath('data.allergies.0.allergen', 'Penicillin')
            ->assertJsonPath('data.medications.0.is_current', true)
            ->assertJsonCount(2, 'data.history.symptoms')
            ->assertJsonPath('data.diagnoses.0.phenotype', 'rrms')
            ->assertJsonPath('data.diagnoses.0.is_current', true)
            ->assertJsonCount(2, 'data.diagnoses.0.findings');

        $this->assertDatabaseHas('patients', ['id' => $response->json('data.id'), 'created_by' => auth()->id()]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'create', 'table_name' => 'patients', 'record_id' => $response->json('data.id')]);
    }

    #[DataProvider('invalidPayloads')]
    public function test_invalid_registration_is_explained_and_saves_nothing(array $changes, string $field): void
    {
        $this->postJson('/api/patients', $this->payload($changes))->assertUnprocessable()->assertJsonValidationErrors($field);
        $this->assertSame(0, Patient::count());
    }

    public static function invalidPayloads(): array
    {
        $ms = ['diagnosis' => 'ms'];

        return [
            'no national id' => [['national_id' => ''], 'national_id'],
            'no diagnosis' => [['diagnosis' => null], 'diagnosis'],
            'future registration' => [['registration_date' => '2999-01-01'], 'registration_date'],
            'month without year' => [['birth_month' => 5], 'birth_year'],
            'pregnant male' => [['sex' => 'male', 'reproductive_status' => 'pregnant'], 'reproductive_status'],
            'unknown option' => [['governorate' => 'paris'], 'governorate'],
            'none and some comorbidities' => [['no_comorbidities' => true, 'comorbidities' => [['comorbidity' => 'diabetes']]], 'comorbidities'],
            'repeated comorbidity' => [['comorbidities' => [['comorbidity' => 'diabetes'], ['comorbidity' => 'diabetes']]], 'comorbidities.0.comorbidity'],
            'none and some allergies' => [['no_known_allergies' => true, 'allergies' => [['allergen' => 'x']]], 'allergies'],
            'phenotype without ms' => [['diagnosis' => ['diagnosis' => 'cis', 'phenotype' => 'rrms']], 'diagnosis.phenotype'],
            'other without name' => [['diagnosis' => ['diagnosis' => 'other']], 'diagnosis.diagnosis_other'],
            'unknown finding' => [['diagnosis' => $ms + ['findings' => [['category' => 'dis_region', 'code' => 'x']]]], 'diagnosis.findings'],
            'finding from another list' => [['diagnosis' => $ms + ['findings' => [['category' => 'sex', 'code' => 'male']]]], 'diagnosis.findings'],
            'more recent relapses than total' => [['history' => ['relapses_before_registration' => 1, 'relapses_12m_before_registration' => 2]], 'history.relapses_12m_before_registration'],
            'symptom month without year' => [['history' => ['first_symptom_month' => 2]], 'history.first_symptom_year'],
        ];
    }

    public function test_history_is_saved_without_the_first_symptom_year(): void
    {
        $patient = $this->register(['history' => ['first_attack_severity' => 'mild', 'prior_dmt' => 'no']]);
        $this->assertSame(['mild', null], [$patient['history']['first_attack_severity'], $patient['history']['first_symptom_year']]);
    }

    public function test_diagnostic_tests_are_registered_with_the_patient(): void
    {
        $patient = $this->register(['diagnostic_tests' => [
            ['test_type' => 'csf_ocb', 'result' => 'present', 'test_date' => '2025-05-01'],
            ['test_type' => 'kflc', 'kflc_index' => 8.25],
            ['test_type' => 'aqp4_igg', 'result' => 'negative', 'method' => 'cba'],
            ['test_type' => 'mog_igg', 'result' => 'not_done'],
            ['test_type' => 'vep', 'result' => 'abnormal'],
            ['test_type' => 'oct', 'rnfl_right_um' => 92, 'rnfl_left_um' => 88.5],
        ]]);

        $tests = collect($patient['diagnostic_tests'])->keyBy('test_type');
        $this->assertCount(6, $tests);
        $this->assertSame(['present', '2025-05-01'], [$tests['csf_ocb']['result'], $tests['csf_ocb']['test_date']]);
        $this->assertEquals([8.25, 'cba', 92, 88.5], [$tests['kflc']['kflc_index'], $tests['aqp4_igg']['method'], $tests['oct']['rnfl_right_um'], $tests['oct']['rnfl_left_um']]);
        $this->assertDatabaseHas('audit_logs', ['action' => 'create', 'table_name' => 'diagnostic_tests']);
    }

    #[DataProvider('invalidTests')]
    public function test_invalid_diagnostic_test(array $test, string $field): void
    {
        $this->postJson('/api/patients', $this->payload(['diagnostic_tests' => [$test]]))->assertJsonValidationErrors("diagnostic_tests.0.$field");
        $this->assertSame(0, Patient::count());

        $patient = $this->register();
        $this->postJson("/api/patients/$patient[id]/diagnostic-tests", $test)->assertJsonValidationErrors($field);
    }

    public static function invalidTests(): array
    {
        return [
            'unknown type' => [['test_type' => 'x', 'result' => 'positive'], 'test_type'],
            'result of another test' => [['test_type' => 'csf_ocb', 'result' => 'positive'], 'result'],
            'result for a numeric test' => [['test_type' => 'oct', 'result' => 'normal'], 'result'],
            'method without antibody' => [['test_type' => 'vep', 'result' => 'normal', 'method' => 'cba'], 'method'],
            'only a method' => [['test_type' => 'mog_igg', 'method' => 'cba'], 'result'],
            'value for a test not done' => [['test_type' => 'kflc', 'result' => 'not_done', 'kflc_index' => 5], 'kflc_index'],
            'empty' => [['test_type' => 'kflc'], 'result'],
            'future' => [['test_type' => 'vep', 'result' => 'normal', 'test_date' => '2999-01-01'], 'test_date'],
        ];
    }

    public function test_a_positive_test_is_not_repeated_but_can_be_corrected(): void
    {
        $patient = $this->register(['diagnostic_tests' => [['test_type' => 'csf_ocb', 'result' => 'present'], ['test_type' => 'mog_igg', 'result' => 'negative']]]);
        $url = "/api/patients/$patient[id]/diagnostic-tests";

        // سلبي يُعاد، وإيجابي لا يُعاد بأي نتيجة، ولا يوجد تأكيد يتجاوز ذلك (جواب العيادة)
        $test = $this->postJson($url, ['test_type' => 'mog_igg', 'result' => 'negative', 'test_date' => '2026-01-01'])->assertCreated()->json('data');
        $this->postJson($url, ['test_type' => 'csf_ocb', 'result' => 'absent'])->assertJsonValidationErrors('test_type');
        $this->postJson($url, ['test_type' => 'csf_ocb', 'result' => 'absent', 'confirm_repeat' => true])->assertJsonValidationErrors('test_type');
        $this->getJson($url)->assertJsonCount(3, 'data');

        // التصحيح بالتعديل: الإيجابي نفسه يُصحَّح، ونتيجة إيجابية ثانية للفحص نفسه تُرفض
        $ocb = collect($this->getJson($url)->json('data'))->firstWhere('test_type', 'csf_ocb');
        $this->putJson("$url/$ocb[id]", ['test_date' => '2025-12-01'] + Arr::except($ocb, 'id'))->assertOk()->assertJsonPath('data.test_date', '2025-12-01');
        $this->postJson($url, ['test_type' => 'mog_igg', 'result' => 'positive'])->assertCreated();
        $this->putJson("$url/$test[id]", ['result' => 'positive'] + Arr::except($test, 'id'))->assertJsonValidationErrors('result');
        $this->putJson("$url/$test[id]", ['result' => 'not_done'] + Arr::except($test, 'id'))->assertOk()->assertJsonPath('data.result', 'not_done');
        $this->putJson("$url/$test[id]", ['test_type' => 'csf_ocb', 'result' => 'absent'])->assertJsonValidationErrors('test_date');
        $this->putJson("$url/$test[id]", ['test_type' => 'csf_ocb'] + Arr::except($test, 'id'))->assertJsonValidationErrors('test_type');

        $this->deleteJson("$url/$test[id]")->assertForbidden();
        $other = $this->register(['national_id' => '2']);
        $this->getJson("/api/patients/$other[id]/diagnostic-tests/$test[id]")->assertNotFound();

        $this->actingAsRole('nurse');
        $this->postJson($url, ['test_type' => 'vep', 'result' => 'normal'])->assertForbidden();
        $this->actingAsRole('admin');
        $this->deleteJson("$url/$test[id]")->assertNoContent();
        $this->getJson($url)->assertJsonCount(3, 'data');
    }

    public function test_national_id_is_unique_whatever_the_digits(): void
    {
        $this->register(['national_id' => '123']);

        $this->postJson('/api/patients', $this->payload(['national_id' => '١٢٣']))->assertJsonValidationErrors('national_id');
    }

    public function test_search_and_filters(): void
    {
        $this->register(['national_id' => '100', 'full_name' => 'أحمد محمد العلي', 'phone' => '0933']);
        $this->register(['national_id' => '200', 'full_name' => 'سارة الحسن', 'diagnosis' => ['diagnosis' => 'nmosd']]);

        $names = fn (array $query) => $this->getJson('/api/patients?'.Arr::query($query))->assertOk()->json('data.*.full_name');
        [$ahmad, $sara] = ['أحمد محمد العلي', 'سارة الحسن'];

        $this->assertSame([$ahmad], $names(['search' => 'احمد العلي']));
        $this->assertSame([$ahmad], $names(['search' => 'العلى أَحمد']));
        $this->assertSame([$sara], $names(['search' => 'ساره']));
        $this->assertSame([$ahmad], $names(['search' => '٠٩٣٣']));
        $this->assertSame([$sara], $names(['search' => '20']), 'the national ID is still searchable');
        $this->assertSame([], $names(['search' => '%']));
        $this->assertSame([$sara], $names(['diagnosis' => 'nmosd']));
        $this->assertCount(2, $names([]));
        $this->getJson('/api/patients?per_page=1')->assertJsonCount(1, 'data')->assertJsonPath('meta.total', 2);
    }

    public function test_the_list_never_carries_the_full_national_id(): void
    {
        $long = $this->register(['national_id' => '00012345678']);
        $short = $this->register(['national_id' => '123456']);

        $rows = collect($this->getJson('/api/patients')->assertOk()->json('data'))->keyBy('id');

        $this->assertSame('678', $rows[$long['id']]['national_id_tail']);
        $this->assertNull($rows[$short['id']]['national_id_tail'], 'a short number is not partly revealed');
        $this->assertStringNotContainsString('00012345678', $this->getJson('/api/patients')->getContent());
        $this->assertStringNotContainsString('123456', $this->getJson('/api/patients')->getContent());
        $this->getJson("/api/patients/$long[id]")->assertJsonPath('data.national_id', '00012345678');
    }

    public function test_update_changes_basic_data_and_lists(): void
    {
        $patient = $this->register([
            'comorbidities' => [['comorbidity' => 'diabetes']],
            'allergies' => [['allergen' => 'A'], ['allergen' => 'B']],
        ]);
        $form = $this->formFrom($patient);
        $keep = $form['allergies'][0];

        $this->putJson("/api/patients/$patient[id]", [
            ...$form,
            'full_name' => 'اسم جديد',
            'comorbidities' => [['comorbidity' => 'epilepsy']],
            'allergies' => [['reaction' => 'حكة'] + $keep, ['allergen' => 'C']],
        ])->assertOk()
            ->assertJsonPath('data.full_name', 'اسم جديد')
            ->assertJsonPath('data.comorbidities', [['comorbidity' => 'epilepsy', 'details' => null]])
            ->assertJsonPath('data.allergies.*.allergen', ['A', 'C'])
            ->assertJsonPath('data.allergies.0.id', $keep['id'])
            ->assertJsonPath('data.allergies.0.reaction', 'حكة');

        $this->assertSoftDeleted('patient_allergies', ['allergen' => 'B']);
        $log = AuditLog::where(['action' => 'update', 'table_name' => 'patients'])->get();
        $this->assertTrue($log->contains(fn ($row) => $row->new_values === ['full_name' => 'اسم جديد'] && $row->old_values === ['full_name' => 'مريض تجريبي']));
        $this->assertTrue($log->contains(fn ($row) => isset($row->new_values['comorbidities'])));
    }

    public function test_saving_without_changes_adds_no_audit_rows(): void
    {
        $patient = $this->register(['height_cm' => 170, 'comorbidities' => [['comorbidity' => 'diabetes']], 'medications' => [['drug_name' => 'X']]]);
        $before = AuditLog::count();

        $this->putJson("/api/patients/$patient[id]", $this->formFrom($patient))->assertOk();

        $this->assertSame($before, AuditLog::count());
    }

    public function test_update_refuses_a_forgotten_field_and_foreign_rows(): void
    {
        $other = $this->register(['national_id' => '1', 'allergies' => [['allergen' => 'A']]]);
        $patient = $this->register(['national_id' => '2']);
        $form = $this->formFrom($patient);

        $this->putJson("/api/patients/$patient[id]", Arr::except($form, ['notes', 'allergies']))->assertJsonValidationErrors(['notes', 'allergies']);
        $this->putJson("/api/patients/$patient[id]", ['allergies' => $other['allergies']] + $form)->assertJsonValidationErrors('allergies.0.id');
    }

    public function test_patient_with_a_pregnancy_cannot_become_male(): void
    {
        $patient = $this->register();
        DB::table('pregnancies')->insert(['patient_id' => $patient['id']]);

        $this->putJson("/api/patients/$patient[id]", ['sex' => 'male'] + $this->formFrom($patient))->assertJsonValidationErrors('sex');
    }

    public function test_history_is_added_later_and_replaced(): void
    {
        $patient = $this->register();
        $this->assertNull($patient['history']);
        $history = [
            'first_symptom_year' => 2019, 'first_symptom_month' => null, 'first_attack_severity' => 'mild', 'first_attack_recovery' => null,
            'prior_dmt' => 'no', 'relapses_before_registration' => 2, 'relapses_12m_before_registration' => 1, 'symptoms' => [['neuro_system' => 'visual']],
        ];

        $this->putJson("/api/patients/$patient[id]/history", $history)->assertOk()->assertJsonPath('data.history.symptoms.0.neuro_system', 'visual');
        $this->putJson("/api/patients/$patient[id]/history", ['symptoms' => [], 'prior_dmt' => null] + $history)
            ->assertOk()->assertJsonPath('data.history.symptoms', [])->assertJsonPath('data.history.prior_dmt', null);
        $this->putJson("/api/patients/$patient[id]/history", Arr::except($history, 'prior_dmt'))->assertJsonValidationErrors('prior_dmt');
    }

    public function test_new_diagnosis_keeps_the_old_one_and_a_correction_does_not(): void
    {
        $patient = $this->register(['diagnosis' => ['diagnosis' => 'cis']]);

        $response = $this->postJson("/api/patients/$patient[id]/diagnoses", ['diagnosis' => 'ms', 'phenotype' => 'rrms'])
            ->assertCreated()
            ->assertJsonPath('data.diagnoses.*.diagnosis', ['ms', 'cis'])
            ->assertJsonPath('data.diagnoses.*.is_current', [true, false]);

        $current = $response->json('data.diagnoses.0');
        $form = ['phenotype' => 'spms', 'findings' => [['category' => 'dx_evidence', 'code' => 'mri']]] + Arr::except($current, ['id', 'is_current']);
        $this->putJson("/api/patients/$patient[id]/diagnoses/$current[id]", $form)
            ->assertOk()->assertJsonCount(2, 'data.diagnoses')->assertJsonPath('data.diagnoses.0.phenotype', 'spms');

        $other = $this->register(['national_id' => '2']);
        $this->putJson("/api/patients/$other[id]/diagnoses/$current[id]", $form)->assertNotFound();
    }

    public function test_admin_deletes_and_restores_a_patient(): void
    {
        $patient = $this->register();
        $this->deleteJson("/api/patients/$patient[id]")->assertForbidden();
        $this->getJson('/api/patients?deleted=1')->assertForbidden();

        $this->actingAsRole('admin');
        $this->deleteJson("/api/patients/$patient[id]")->assertNoContent();
        $this->getJson("/api/patients/$patient[id]")->assertNotFound();
        $this->getJson('/api/patients')->assertJsonCount(0, 'data');
        $this->getJson('/api/patients?deleted=1')->assertJsonCount(1, 'data');
        $this->postJson("/api/patients/$patient[id]/restore")->assertOk();
        $this->getJson("/api/patients/$patient[id]")->assertOk();

        $this->assertSame(
            ['create', 'delete', 'restore', 'view'],
            AuditLog::where('table_name', 'patients')->orderBy('id')->pluck('action')->all()
        );
    }

    public function test_permissions_per_role(): void
    {
        $patient = $this->register();

        $expected = [ // عرض، تسجيل، تعديل، تشخيص (422 = مسموح والبيانات ناقصة)
            'nurse' => [200, 403, 403, 403],
            'data_entry' => [200, 422, 422, 422],
            'researcher' => [403, 403, 403, 403],
        ];

        foreach ($expected as $role => $codes) {
            $this->actingAsRole($role);
            $this->assertSame($codes, [
                $this->getJson("/api/patients/$patient[id]")->status(),
                $this->postJson('/api/patients', [])->status(),
                $this->putJson("/api/patients/$patient[id]", [])->status(),
                $this->postJson("/api/patients/$patient[id]/diagnoses", [])->status(),
            ], $role);
        }
    }

    public function test_lookups_are_grouped_and_ordered(): void
    {
        $this->getJson('/api/lookups')->assertOk()
            ->assertJsonPath('data.options.sex', [
                ['code' => 'male', 'label_ar' => 'ذكر', 'label_en' => 'Male'],
                ['code' => 'female', 'label_ar' => 'أنثى', 'label_en' => 'Female'],
            ])
            ->assertJsonCount(2, 'data.hospitals');
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function payload(array $changes = []): array
    {
        return $changes + [
            'national_id' => '1',
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-10',
            'full_name' => 'مريض تجريبي',
            'sex' => 'female',
            'diagnosis' => ['diagnosis' => 'ms'],
        ];
    }

    private function register(array $changes = []): array
    {
        return $this->postJson('/api/patients', $this->payload($changes))->assertCreated()->json('data');
    }

    /** ما ترسله الواجهة عند الحفظ: كل حقول العرض ما عدا الأقسام المستقلة. */
    private function formFrom(array $patient): array
    {
        return Arr::except($patient, ['id', 'history', 'diagnoses', 'created_at', 'updated_at']);
    }
}
