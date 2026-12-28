<?php

namespace Tests\Feature;

use App\Http\Requests\FormRules;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** ملف المريض السريري: الملخص (القسم 0)، وفاحص التقييمات، وصلاحيات المرفقات من الخادم. بيانات اصطناعية فقط. */
class PatientWorkspaceTest extends TestCase
{
    use RefreshDatabase;

    private User $doctor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(ReferenceDataSeeder::class);
        $this->doctor = $this->user('doctor');
        $this->actingAs($this->doctor);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_complete_summary_from_every_source(): void
    {
        // 2026-12-28 في دمشق، و2026-12-27 بتوقيت UTC: الحساب بيوم العيادة
        Carbon::setTestNow(Carbon::parse('2026-12-27 22:30:00', 'UTC'));
        $id = $this->register([
            'follow_up_status' => 'active',
            'diagnosis' => ['diagnosis' => 'ms', 'phenotype' => 'rrms', 'disease_activity' => 'active', 'diagnosis_date' => '2021-05-01', 'diagnosis_date_precision' => 'month'],
            'history' => ['first_symptom_year' => 2019, 'relapses_before_registration' => 3, 'relapses_12m_before_registration' => 0],
        ]);

        $this->assess($id, '2026-01-10', 2.0, 'baseline');
        $this->assess($id, '2026-06-01', 3.5);
        $this->assess($id, '2026-03-01', 3.0);
        // تقييم بلا EDSS لا يدخل المخطط ولا يُعدّ صفراً
        $this->postJson("/api/patients/$id/assessments", ['assessment_date' => '2026-07-01', 'context' => 'other', 'sdmt_correct' => 50])->assertCreated();

        $treatment = DB::table('treatments')->insertGetId(['patient_id' => $id, 'medication_id' => $this->medication('Fingolimod'), 'start_date' => '2025-02-01', 'dose_regimen' => '0.5 mg']);
        DB::table('treatments')->insert(['patient_id' => $id, 'medication_id' => $this->medication('Fingolimod'), 'start_date' => '2022-01-01', 'is_current' => false]);
        DB::table('relapses')->insert([
            ['patient_id' => $id, 'onset_date' => '2026-11-01', 'pseudo_relapse' => 'no'],
            ['patient_id' => $id, 'onset_date' => '2026-12-01', 'pseudo_relapse' => 'yes'], // كاذبة: لا تُعد
            ['patient_id' => $id, 'onset_date' => '2026-02-10', 'pseudo_relapse' => 'unclear'],
            ['patient_id' => $id, 'onset_date' => '2025-12-28', 'pseudo_relapse' => null], // قبل 12 شهراً بيوم العيادة
        ]);
        DB::table('mri_scans')->insert(['patient_id' => $id, 'scan_date' => '2026-10-05', 'radiological_activity' => 'inactive']);
        $panel = DB::table('lab_panels')->insertGetId(['patient_id' => $id, 'panel_date' => '2026-12-01', 'context' => 'routine']);
        DB::table('lab_results')->insert([
            ['panel_id' => $panel, 'test_id' => $this->labTest('WBC'), 'numeric_value' => 5.4, 'qualitative_result' => null],
            ['panel_id' => $panel, 'test_id' => $this->labTest('ALC'), 'numeric_value' => 0, 'qualitative_result' => null],
        ]);
        $visit = DB::table('visits')->insertGetId([
            'patient_id' => $id, 'hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-12-20',
            'disease_status' => 'stable', 'treatment_decision' => 'other', 'treatment_decision_other' => 'متابعة اصطناعية', 'clinical_notes' => 'ملاحظة اصطناعية',
        ]);
        DB::table('visit_orders')->insert([['visit_id' => $visit, 'order_type' => 'mri', 'details' => null], ['visit_id' => $visit, 'order_type' => 'other', 'details' => 'فحص اصطناعي']]);
        DB::table('visit_referrals')->insert(['visit_id' => $visit, 'specialty' => 'ophthalmology']);
        DB::table('education_records')->insert(['patient_id' => $id, 'education_date' => '2026-12-20']);
        DB::table('appointments')->insert([
            ['patient_id' => $id, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-12-27', 'appointment_time' => null, 'status' => 'scheduled'], // أمس في العيادة
            ['patient_id' => $id, 'appointment_type' => 'follow_up', 'appointment_date' => '2027-01-15', 'appointment_time' => '09:30:00', 'status' => 'scheduled'],
            ['patient_id' => $id, 'appointment_type' => 'infusion', 'appointment_date' => '2027-01-02', 'appointment_time' => null, 'status' => 'scheduled'],
        ]);

        $summary = $this->getJson("/api/patients/$id/summary")->assertOk()->json('data');

        $this->assertSame('2026-12-28', $summary['today']);
        $this->assertSame(['ms', 'rrms', 'active', '2021-05-01', 'month'], [
            $summary['diagnosis']['diagnosis'], $summary['diagnosis']['phenotype'], $summary['diagnosis']['disease_activity'],
            $summary['diagnosis']['diagnosis_date'], $summary['diagnosis']['diagnosis_date_precision'],
        ]);
        $this->assertSame(['2026-01-10', '2026-03-01', '2026-06-01'], array_column($summary['edss']['history'], 'date'), 'oldest first, without the assessment that has no EDSS');
        $this->assertEquals(3.5, $summary['edss']['current']['edss']);
        $this->assertSame('2026-03-01', $summary['edss']['previous']['date']);
        $this->assertEquals(0.5, $summary['edss']['change']);
        $this->assertSame('baseline', $summary['edss']['history'][0]['context']);

        $this->assertSame(['recorded_total' => 3, 'recorded_last_12m' => 2, 'last_onset_date' => '2026-11-01', 'before_registration' => 3, 'in_12m_before_registration' => 0], $summary['relapses']);
        $this->assertSame([['id' => $treatment, 'medication' => 'Fingolimod', 'dose_regimen' => '0.5 mg', 'start_date' => '2025-02-01']], $summary['treatment']['current']);
        $this->assertNull($summary['treatment']['last_infusion_date']);
        $this->assertSame(['last_scan_date' => '2026-10-05', 'radiological_activity' => 'inactive'], $summary['mri']);

        $labs = collect($summary['labs'])->keyBy('code');
        $this->assertSame(['WBC', 'HB', 'PLT', 'ALC'], array_column($summary['labs'], 'code'));
        $this->assertEquals(5.4, $labs['WBC']['value']);
        $this->assertSame('2026-12-01', $labs['WBC']['date']);
        $this->assertNotNull($labs['ALC']['value']);
        $this->assertEquals(0, $labs['ALC']['value'], 'zero stays zero');
        $this->assertNull($labs['HB']['value']);
        $this->assertNull($labs['HB']['date'], 'never recorded, not zero');

        $this->assertSame('stable', $summary['last_visit']['disease_status']);
        $this->assertSame('متابعة اصطناعية', $summary['last_visit']['treatment_decision_other']);
        $this->assertSame(['mri', 'other'], array_column($summary['last_visit']['requested_tests'], 'code'));
        $this->assertSame([['code' => 'ophthalmology', 'details' => null]], $summary['last_visit']['requested_referrals']);
        $this->assertSame(['date' => '2027-01-15', 'time' => '09:30'], $summary['next_follow_up'], 'the next follow-up by clinic day, not infusions');
        $this->assertSame('2026-12-20', $summary['last_education_date']);
        $this->assertArrayNotHasKey('national_id', $summary);
        $this->assertArrayNotHasKey('full_name', $summary);
    }

    public function test_empty_summary_says_nothing_was_recorded(): void
    {
        $id = $this->register(['diagnosis' => ['diagnosis' => 'cis', 'diagnosis_date' => '2020-01-01', 'diagnosis_date_precision' => 'year']]);

        $summary = $this->getJson("/api/patients/$id/summary")->assertOk()->json('data');

        $this->assertSame(['2020-01-01', 'year'], [$summary['diagnosis']['diagnosis_date'], $summary['diagnosis']['diagnosis_date_precision']]);
        $this->assertSame(['current' => null, 'previous' => null, 'change' => null, 'history' => []], $summary['edss']);
        $this->assertSame(['recorded_total' => 0, 'recorded_last_12m' => 0, 'last_onset_date' => null, 'before_registration' => null, 'in_12m_before_registration' => null], $summary['relapses']);
        $this->assertSame([], $summary['treatment']['current']);
        $this->assertSame([null, null, null, null], array_column($summary['labs'], 'value'));
        $this->assertNull($summary['last_visit']);
        $this->assertNull($summary['next_follow_up']);
        $this->assertNull($summary['last_education_date']);
    }

    public function test_summary_runs_a_fixed_number_of_queries(): void
    {
        $empty = $this->register(['national_id' => '2']);
        $id = $this->register();
        foreach (range(1, 12) as $month) {
            $this->assess($id, sprintf('2026-%02d-01', $month), 2.0);
        }

        $none = $this->queriesFor(fn () => $this->getJson("/api/patients/$empty/summary")->assertOk());
        $many = $this->queriesFor(fn () => $this->getJson("/api/patients/$id/summary")->assertOk()->assertJsonCount(12, 'data.edss.history'));

        $this->assertSame($none, $many, 'no query per assessment');
    }

    public function test_summary_access_and_missing_patients(): void
    {
        $id = $this->register();

        $this->getJson('/api/patients/999999/summary')->assertNotFound();
        $this->getJson('/api/patients/abc/summary')->assertNotFound();

        $this->actingAs($this->user('admin'))->deleteJson("/api/patients/$id")->assertNoContent();
        $this->actingAs($this->doctor);
        $this->getJson("/api/patients/$id/summary")->assertNotFound();

        $kept = $this->register(['national_id' => '3']);
        $this->actingAs($this->user('researcher'));
        $this->getJson("/api/patients/$kept/summary")->assertForbidden();
        $this->actingAs($this->user('nurse'));
        $this->getJson("/api/patients/$kept/summary")->assertOk();
    }

    public function test_summary_requires_a_session(): void
    {
        $id = $this->register();
        $this->app['auth']->forgetGuards();

        $this->getJson("/api/patients/$id/summary")->assertUnauthorized();
    }

    public function test_assessments_carry_the_assessor_and_whether_they_belong_to_another_record(): void
    {
        $id = $this->register();
        $this->postJson("/api/patients/$id/assessments", ['assessment_date' => '2026-02-01', 'context' => 'baseline', 'edss' => 0, 'assessed_by' => $this->doctor->id])->assertCreated();
        $visit = DB::table('visits')->insertGetId(['patient_id' => $id, 'hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-03-01']);
        $linked = DB::table('neuro_assessments')->insertGetId(['patient_id' => $id, 'assessment_date' => '2026-03-01', 'context' => 'visit', 'visit_id' => $visit, 'edss' => 1.5]);

        $list = $this->getJson("/api/patients/$id/assessments")->assertOk()->json('data');

        $this->assertSame([$linked, true, null], [$list[0]['id'], $list[0]['source_locked'], $list[0]['assessor']]);
        $this->assertSame([false, ['id' => $this->doctor->id, 'name' => $this->doctor->name]], [$list[1]['source_locked'], $list[1]['assessor']]);
        $this->assertNotNull($list[1]['edss'], 'EDSS 0 is a result, not missing');
        $this->assertEquals(0, $list[1]['edss']);

        // المرتبط بزيارة يُعدَّل ويُحذف من مصدره فقط
        $full = array_fill_keys(array_keys(FormRules::assessment()), null) + ['assessed_by' => null];
        $this->putJson("/api/patients/$id/assessments/$linked", ['assessment_date' => '2026-03-01', 'context' => 'other', 'edss' => 2, 't25fw_unable' => false] + $full)->assertStatus(409);
        $this->actingAs($this->user('admin'))->deleteJson("/api/patients/$id/assessments/$linked")->assertStatus(409);
        $this->assertDatabaseHas('neuro_assessments', ['id' => $linked, 'edss' => 1.5, 'deleted_at' => null]);
    }

    public function test_assessments_and_attachments_of_another_patient_are_not_reachable(): void
    {
        $mine = $this->register();
        $other = $this->register(['national_id' => '2']);
        $assessment = $this->assess($other, '2026-02-01', 2.0);

        $this->getJson("/api/patients/$mine/assessments/$assessment")->assertNotFound();
        $this->putJson("/api/patients/$mine/assessments/$assessment", ['assessment_date' => '2026-02-01', 'context' => 'other', 'edss' => 3])->assertNotFound();
        $this->deleteJson("/api/patients/$mine/assessments/$assessment")->assertNotFound();
        $this->assertSame([], $this->getJson("/api/patients/$mine/assessments")->json('data'));
        $this->assertDatabaseHas('neuro_assessments', ['id' => $assessment, 'edss' => 2.0, 'deleted_at' => null]);
    }

    public function test_assessment_list_does_not_query_per_assessor(): void
    {
        $id = $this->register();
        $empty = $this->queriesFor(fn () => $this->getJson("/api/patients/$id/assessments")->assertOk());

        foreach (range(1, 8) as $day) {
            $this->postJson("/api/patients/$id/assessments", ['assessment_date' => "2026-02-0$day", 'context' => 'other', 'edss' => 1, 'assessed_by' => $this->user('doctor')->id])->assertCreated();
        }
        $many = $this->queriesFor(fn () => $this->getJson("/api/patients/$id/assessments")->assertOk()->assertJsonCount(8, 'data'));

        $this->assertLessThanOrEqual($empty + 1, $many, 'assessors are loaded together');
    }

    public function test_a_retried_new_diagnosis_is_recorded_once_and_the_old_one_stays_in_history(): void
    {
        $id = $this->register(['diagnosis' => ['diagnosis' => 'cis', 'diagnosis_date' => '2019-01-01', 'diagnosis_date_precision' => 'year']]);
        $body = ['diagnosis' => 'ms', 'phenotype' => 'rrms', 'diagnosis_date' => '2021-05-01', 'diagnosis_date_precision' => 'month'];
        $key = ['Idempotency-Key' => 'new-diagnosis-attempt-0001'];

        $first = $this->postJson("/api/patients/$id/diagnoses", $body, $key)->assertCreated();
        $again = $this->postJson("/api/patients/$id/diagnoses", $body, $key)->assertCreated()->assertHeader('Idempotent-Replayed', 'true');

        $this->assertSame($first->json('data.diagnoses'), $again->json('data.diagnoses'));
        $this->assertSame(['ms', 'cis'], array_column($again->json('data.diagnoses'), 'diagnosis'));
        $this->assertSame([true, false], array_column($again->json('data.diagnoses'), 'is_current'));
        $this->assertSame(2, DB::table('diagnoses')->where('patient_id', $id)->count());
        $this->assertSame('2019-01-01', $again->json('data.diagnoses.1.diagnosis_date'), 'the earlier diagnosis is kept unchanged');

        // مفتاح جديد = تشخيص جديد مشروع
        $this->postJson("/api/patients/$id/diagnoses", ['diagnosis' => 'ms', 'phenotype' => 'spms'], ['Idempotency-Key' => 'new-diagnosis-attempt-0002'])->assertCreated();
        $this->assertSame(3, DB::table('diagnoses')->where('patient_id', $id)->count());
        $this->assertSame(1, DB::table('diagnoses')->where('patient_id', $id)->where('is_current', true)->count());
    }

    public function test_a_retried_diagnostic_test_is_saved_once_and_a_positive_one_is_not_repeated(): void
    {
        $id = $this->register();
        $body = ['test_type' => 'aqp4_igg', 'result' => 'positive', 'method' => 'cba', 'test_date' => '2026-03-01'];
        $key = ['Idempotency-Key' => 'diagnostic-test-attempt-01'];

        $first = $this->postJson("/api/patients/$id/diagnostic-tests", $body, $key)->assertCreated()->json('data.id');
        $this->postJson("/api/patients/$id/diagnostic-tests", $body, $key)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->assertJsonPath('data.id', $first);
        $this->assertSame(1, DB::table('diagnostic_tests')->where('patient_id', $id)->count());

        // محاولة جديدة لفحص نتيجته إيجابية: مرفوضة، والتصحيح بتعديل السجل الموجود
        $this->postJson("/api/patients/$id/diagnostic-tests", ['test_type' => 'aqp4_igg', 'result' => 'negative'], ['Idempotency-Key' => 'diagnostic-test-attempt-02'])
            ->assertJsonValidationErrors('test_type');
        $this->assertSame(0, DB::table('idempotency_keys')->where('idempotency_key', 'diagnostic-test-attempt-02')->count(), 'a refused attempt keeps no key');
        $this->putJson("/api/patients/$id/diagnostic-tests/$first", [...array_fill_keys(['test_date', 'result', 'method', 'kflc_index', 'rnfl_right_um', 'rnfl_left_um', 'notes'], null), 'test_type' => 'aqp4_igg', 'result' => 'negative'])
            ->assertOk()->assertJsonPath('data.result', 'negative');
    }

    public function test_lookups_carry_the_attachment_permissions(): void
    {
        $this->getJson('/api/lookups')->assertOk()->assertJsonPath('data.attachments.manage', [
            'research_consent' => 'patients.manage',
            'other' => 'patients.manage',
            'mri' => 'clinical.manage',
            'lab' => 'care.manage',
        ]);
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

    private function user(string $role): User
    {
        return User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh();
    }

    private function register(array $changes = []): int
    {
        return $this->postJson('/api/patients', $changes + [
            'national_id' => '1',
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-10',
            'full_name' => 'مريض ملخص اصطناعي',
            'sex' => 'female',
            'diagnosis' => ['diagnosis' => 'ms'],
        ])->assertCreated()->json('data.id');
    }

    private function assess(int $patient, string $date, float $edss, string $context = 'other'): int
    {
        return $this->postJson("/api/patients/$patient/assessments", ['assessment_date' => $date, 'context' => $context, 'edss' => $edss])
            ->assertCreated()->json('data.id');
    }

    private function medication(string $name): int
    {
        return DB::table('medications')->where('name_en', $name)->value('id');
    }

    private function labTest(string $code): int
    {
        return DB::table('lab_tests')->where('code', $code)->value('id');
    }
}
