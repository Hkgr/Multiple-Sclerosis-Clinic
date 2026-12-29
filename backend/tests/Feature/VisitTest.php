<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\Appointment;
use App\Models\NeuroAssessment;
use App\Models\Role;
use App\Models\User;
use App\Models\Visit;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class VisitTest extends TestCase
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

    public function test_doctor_records_a_full_visit(): void
    {
        $treatment = $this->treatment();
        $visit = $this->visit([
            'treatment_id' => $treatment, 'adherence' => 'good', 'weight_kg' => 61.5,
            'treatment_decision' => 'other', 'treatment_decision_other' => 'تأجيل', 'clinical_notes' => 'خطة',
            'answers' => [['question' => 'new_mri', 'answer' => 'no'], ['question' => 'suspected_pira', 'answer' => 'yes', 'notes' => 'مشي']],
            'symptoms' => [['symptom' => 'fatigue', 'score' => 2], ['symptom' => 'pain', 'score' => 0]],
            'orders' => [['order_type' => 'mri']],
            'referrals' => [['specialty' => 'other', 'details' => 'قلبية']],
            'assessment' => ['edss' => 2.5, 'fs_visual' => 1, 't25fw_trial1_sec' => 5.4],
            'next_appointment' => ['appointment_date' => '2026-09-15', 'appointment_time' => '09:30'],
        ]);

        $this->assertSame(auth()->id(), $visit['doctor_id']);
        $this->assertSame(auth()->user()->name, $visit['doctor_name']);
        $this->assertSame(61.5, $visit['weight_kg']);
        $this->assertSame([2, 2, 1, 1], array_map(fn ($list) => count($visit[$list]), Visit::LISTS));
        $this->assertSame([2.5, 'visit', '2026-06-15', auth()->id(), false], [$visit['assessment']['edss'], $visit['assessment']['context'], $visit['assessment']['assessment_date'], $visit['assessment']['assessed_by'], $visit['assessment']['t25fw_unable']]);
        $this->assertSame(['2026-09-15', '09:30', 'scheduled'], [$visit['next_appointment']['appointment_date'], $visit['next_appointment']['appointment_time'], $visit['next_appointment']['status']]);

        $this->getJson("/api/patients/$this->patient/visits")->assertJsonPath('data.0.edss', 2.5)->assertJsonPath('data.0.visit_date', '2026-06-15');
        $this->assertDatabaseHas('audit_logs', ['action' => 'create', 'table_name' => 'visits', 'record_id' => $visit['id']]);
    }

    #[DataProvider('invalidVisits')]
    public function test_invalid_visit_is_explained_and_saves_nothing(array $changes, string $field): void
    {
        $this->postJson("/api/patients/$this->patient/visits", $changes + $this->minimal())->assertJsonValidationErrors($field);
        $this->assertSame(0, Visit::count() + NeuroAssessment::count() + Appointment::count());
    }

    public static function invalidVisits(): array
    {
        return [
            'future' => [['visit_date' => '2026-06-20'], 'visit_date'],
            'no type' => [['visit_type' => null], 'visit_type'],
            'other decision without text' => [['treatment_decision' => 'other'], 'treatment_decision_other'],
            'text without other' => [['treatment_decision' => 'stop', 'treatment_decision_other' => 'x'], 'treatment_decision_other'],
            'symptom score' => [['symptoms' => [['symptom' => 'pain', 'score' => 4]]], 'symptoms.0.score'],
            'repeated symptom' => [['symptoms' => [['symptom' => 'pain', 'score' => 1], ['symptom' => 'pain', 'score' => 2]]], 'symptoms.0.symptom'],
            'unknown treatment' => [['treatment_id' => 999], 'treatment_id'],
            'edss 0.5' => [['assessment' => ['edss' => 0.5]], 'assessment.edss'],
            'edss 2.3' => [['assessment' => ['edss' => 2.3]], 'assessment.edss'],
            'edss 10.5' => [['assessment' => ['edss' => 10.5]], 'assessment.edss'],
            'functional score' => [['assessment' => ['fs_cerebral' => 6]], 'assessment.fs_cerebral'],
            'walk result while unable' => [['assessment' => ['t25fw_unable' => true, 't25fw_steps' => 20]], 'assessment.t25fw_steps'],
            'next before visit' => [['next_appointment' => ['appointment_date' => '2026-06-15']], 'next_appointment.appointment_date'],
        ];
    }

    public function test_update_needs_every_field_and_replaces_the_visit(): void
    {
        $visit = $this->visit([
            'symptoms' => [['symptom' => 'pain', 'score' => 1]],
            'assessment' => ['edss' => 2], 'next_appointment' => ['appointment_date' => '2026-09-15'],
        ]);
        $url = "/api/patients/$this->patient/visits/$visit[id]";
        $form = $this->formFrom($visit);

        $this->putJson($url, Arr::except($form, 'clinical_notes'))->assertJsonValidationErrors('clinical_notes');
        $this->putJson($url, ['assessment' => ['edss' => 3]] + $form)->assertJsonValidationErrors('assessment.fs_visual');

        // حفظ بلا تغيير لا يضيف شيئاً
        $audits = DB::table('audit_logs')->count();
        $this->putJson($url, $form)->assertOk();
        $this->assertSame($audits, DB::table('audit_logs')->count());

        $updated = $this->putJson($url, [
            'visit_date' => '2026-06-14', 'symptoms' => [['symptom' => 'gait', 'score' => 3]],
            'assessment' => ['edss' => 3] + $form['assessment'],
            'next_appointment' => ['appointment_date' => '2026-10-01', 'appointment_time' => null],
        ] + $form)->assertOk()->json('data');
        $this->assertSame([['symptom' => 'gait', 'score' => 3]], $updated['symptoms']);
        $this->assertEquals([3, '2026-06-14', $visit['assessment']['id']], [$updated['assessment']['edss'], $updated['assessment']['assessment_date'], $updated['assessment']['id']]);
        $this->assertSame([$visit['next_appointment']['id'], '2026-10-01'], [$updated['next_appointment']['id'], $updated['next_appointment']['appointment_date']]);

        // كل تعديل يغيّر البصمة: التعديل التالي ببصمة آخر نسخة
        $this->assertNotSame($form['revision'], $updated['revision']);
        $cleared = $this->putJson($url, ['assessment' => null, 'next_appointment' => null, 'revision' => $updated['revision']] + $form)->assertOk()->json('data');
        $this->assertNull($cleared['assessment']);
        $this->assertNull($cleared['next_appointment']);
        $this->assertSame('cancelled', Appointment::sole()->status);
    }

    public function test_an_empty_assessment_is_not_saved(): void
    {
        $this->visit(['assessment' => ['edss' => null, 'notes' => '', 't25fw_unable' => false]]);
        $this->assertSame(0, NeuroAssessment::count());

        $this->visit(['visit_type' => 'urgent', 'assessment' => ['t25fw_unable' => true]]);
        $this->assertSame(1, NeuroAssessment::count());
    }

    public function test_double_save_is_refused_but_another_type_is_not(): void
    {
        $this->visit();
        $this->postJson("/api/patients/$this->patient/visits", $this->minimal())->assertJsonValidationErrors('visit_date');
        $this->visit(['visit_type' => 'urgent']);
    }

    public function test_visit_completes_its_appointment_and_delete_undoes_it(): void
    {
        $appointment = $this->appointment(['appointment_date' => '2026-06-14']);
        $this->assertDatabaseHas('alerts', ['rule' => 'appointment_missed', 'resolved_at' => null]);

        $visit = $this->visit(['visit_date' => '2026-06-14', 'assessment' => ['edss' => 1], 'next_appointment' => ['appointment_date' => '2026-07-01']]);
        $this->assertDatabaseHas('appointments', ['id' => $appointment, 'status' => 'completed', 'visit_id' => $visit['id']]);
        $this->assertSame(0, Alert::open()->count());
        $this->putJson("/api/appointments/$appointment/status", ['status' => 'missed', 'revision' => $this->revisionOf($appointment)])->assertConflict();

        $url = "/api/patients/$this->patient/visits/$visit[id]?revision=".$this->getJson("/api/patients/$this->patient/visits/$visit[id]")->json('data.revision');
        $this->deleteJson($url)->assertForbidden();
        $this->actingAsRole('admin');
        $this->deleteJson($url)->assertNoContent();
        $this->assertDatabaseHas('appointments', ['id' => $appointment, 'status' => 'scheduled', 'visit_id' => null]);
        $this->assertSame([0, 0, 1], [Visit::count(), NeuroAssessment::count(), Appointment::where('status', 'cancelled')->count()]);
        $this->assertSame(1, Alert::open()->count());
    }

    public function test_moving_a_linked_visit_to_another_day_is_refused_and_keeps_its_appointment(): void
    {
        // تعديل الزيارة لا ينقل ربطها بصمت إلى موعد يوم آخر: 409 قابل للتصحيح، ولا يتغير شيء
        $first = $this->appointment(['appointment_date' => '2026-06-14']);
        $second = $this->appointment(['appointment_date' => '2026-06-15']);
        $visit = $this->visit();
        $before = $this->revisionOf($first);

        $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['visit_date' => '2026-06-14'] + $this->formFrom($visit))
            ->assertConflict()->assertJsonPath('reason', 'appointment_linked');
        $this->assertDatabaseHas('appointments', ['id' => $second, 'visit_id' => $visit['id'], 'status' => 'completed']);
        $this->assertSame($before, $this->revisionOf($first));
        $this->assertSame('2026-06-15', Visit::findOrFail($visit['id'])->visit_date->toDateString());
    }

    public function test_next_appointment_does_not_repeat_a_booked_one(): void
    {
        // موعد محجوز في ذلك اليوم: لا يُكرَّر ولا يُكتب فوق وقته بصمت، ولا تُحفظ الزيارة نصف حفظ
        $booked = $this->appointment(['appointment_date' => '2026-07-01', 'appointment_time' => '09:00']);
        $before = $this->revisionOf($booked);
        $this->postJson("/api/patients/$this->patient/visits", $this->minimal() + ['next_appointment' => ['appointment_date' => '2026-07-01', 'appointment_time' => '10:00']])
            ->assertUnprocessable()->assertJsonValidationErrors(['next_appointment.appointment_date' => 'للمريض موعد متابعة محجوز في هذا التاريخ']);
        $this->assertSame($before, $this->revisionOf($booked));
        $this->assertSame(1, Appointment::count());
        $this->assertDatabaseCount('visits', 0);
    }

    public function test_today_table(): void
    {
        $this->treatment();
        DB::table('diagnoses')->insert(['patient_id' => $this->patient, 'diagnosis' => 'ms', 'phenotype' => 'rrms', 'is_current' => true]);
        $this->assessment(['edss' => 3, 'assessment_date' => '2025-06-01']);
        $this->assessment(['edss' => 3.5, 'assessment_date' => '2026-06-01', 'context' => 'other']);
        $this->appointment(['appointment_time' => null, 'patient_id' => $this->patient()]);
        $this->appointment(['appointment_time' => '09:30', 'visit_type' => 'urgent']);
        $this->appointment(['appointment_date' => '2026-06-16']);

        $this->getJson('/api/appointments')->assertOk()->assertJsonCount(2, 'data')
            ->assertJsonPath('data.0.appointment_time', '09:30')
            ->assertJsonPath('data.0.visit_type', 'urgent')
            ->assertJsonPath('data.0.patient.edss', 3.5)
            ->assertJsonPath('data.0.patient.edss_change', 0.5)
            ->assertJsonPath('data.0.patient.treatment', 'Fingolimod')
            ->assertJsonPath('data.0.patient.diagnosis.phenotype', 'rrms')
            ->assertJsonPath('data.1.patient.edss', null);

        $this->getJson("/api/appointments?patient_id=$this->patient")->assertJsonCount(2, 'data');
        $this->getJson('/api/appointments?from=2026-06-16&to=2026-06-30')->assertJsonCount(1, 'data');
        $this->getJson('/api/appointments?from=2026-01-01&to=2026-12-31')->assertJsonValidationErrors('to');
    }

    public function test_waiting_room_statuses_and_rescheduling(): void
    {
        $today = $this->appointment();
        $this->putJson("/api/appointments/$today/status", ['status' => 'waiting', 'revision' => $this->revisionOf($today)])->assertJsonPath('data.status', 'waiting');
        $this->putJson("/api/appointments/$today/status", ['status' => 'with_doctor', 'revision' => $this->revisionOf($today)])->assertJsonPath('data.status', 'with_doctor');

        $future = $this->appointment(['appointment_date' => '2026-06-16']);
        $this->putJson("/api/appointments/$future/status", ['status' => 'waiting', 'revision' => $this->revisionOf($future)])->assertJsonValidationErrors('status');
        $this->putJson("/api/appointments/$future/status", ['status' => 'cancelled', 'revision' => $this->revisionOf($future)])->assertOk();

        $move = fn (string $date) => $this->putJson("/api/appointments/$future", ['appointment_type' => 'follow_up', 'appointment_date' => $date, 'appointment_time' => '08:00', 'visit_type' => null, 'notes' => null, 'revision' => $this->revisionOf($future)]);
        $move('2026-06-15')->assertJsonValidationErrors('appointment_date');
        $move('2026-06-20')->assertOk()->assertJsonPath('data.status', 'scheduled')->assertJsonPath('data.appointment_time', '08:00');
        $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-20'])->assertJsonValidationErrors('appointment_date');
    }

    public function test_a_cancelled_appointment_returns_only_if_its_day_has_no_other_active_one(): void
    {
        $first = $this->appointment();
        $this->putJson("/api/appointments/$first/status", ['status' => 'cancelled', 'revision' => $this->revisionOf($first)])->assertOk();
        $second = $this->appointment(['appointment_time' => '11:00']);

        $this->putJson("/api/appointments/$first/status", ['status' => 'waiting', 'revision' => $this->revisionOf($first)])->assertJsonValidationErrors(['status' => 'للمريض موعد من النوع نفسه في هذا اليوم.']);
        $this->putJson("/api/appointments/$first/status", ['status' => 'missed', 'revision' => $this->revisionOf($first)])->assertOk();
        // يبقى غير نشط في يومه: تعديل ملاحظته مسموح
        $this->putJson("/api/appointments/$first", ['appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15', 'appointment_time' => null, 'visit_type' => null, 'notes' => 'ملاحظة اصطناعية', 'revision' => $this->revisionOf($first)])
            ->assertOk()->assertJsonPath('data.status', 'missed');
        $this->putJson("/api/appointments/$second/status", ['status' => 'waiting', 'revision' => $this->revisionOf($second)])->assertOk();
        $this->putJson("/api/appointments/$second/status", ['status' => 'with_doctor', 'revision' => $this->revisionOf($second)])->assertOk();
        $this->putJson("/api/appointments/$second/status", ['status' => 'waiting', 'revision' => $this->revisionOf($second)])->assertOk(); // إعادة إلى الانتظار

        $this->putJson("/api/appointments/$second/status", ['status' => 'cancelled', 'revision' => $this->revisionOf($second)])->assertOk();
        $this->putJson("/api/appointments/$first/status", ['status' => 'waiting', 'revision' => $this->revisionOf($first)])->assertOk();
        $this->assertSame(1, Appointment::whereIn('status', Appointment::ACTIVE)->count());
    }

    public function test_appointments_of_a_deleted_patient_cannot_be_booked_or_changed(): void
    {
        $appointment = $this->appointment();
        DB::table('patients')->where('id', $this->patient)->update(['deleted_at' => now()]);

        $this->putJson("/api/appointments/$appointment/status", ['status' => 'waiting', 'revision' => $this->revisionOf($appointment)])->assertNotFound();
        $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => '2026-06-16'])
            ->assertJsonValidationErrors('patient_id');
        $this->getJson('/api/appointments')->assertJsonCount(0, 'data');
    }

    public function test_clinic_day_follows_damascus_time(): void
    {
        $this->appointment(['appointment_date' => '2026-06-16']);
        $this->travelTo('2026-06-15 22:00:00'); // 01:00 في دمشق
        $this->getJson('/api/appointments')->assertJsonCount(1, 'data');
        $this->visit(['visit_date' => '2026-06-16']);
    }

    public function test_standalone_assessments(): void
    {
        $url = "/api/patients/$this->patient/assessments";
        $this->postJson($url, ['assessment_date' => '2026-06-01', 'context' => 'baseline'])->assertJsonValidationErrors('edss');
        $this->postJson($url, ['assessment_date' => '2026-06-01', 'context' => 'visit', 'edss' => 1])->assertJsonValidationErrors('context');

        $baseline = $this->assessment(['edss' => 0]);
        $this->assertEquals(0, $baseline['edss']);
        $this->putJson("$url/$baseline[id]", ['edss' => 1.5] + Arr::except($baseline, 'id'))->assertOk()->assertJsonPath('data.edss', 1.5);

        // تقييم الزيارة يظهر في السجل، ويُعدَّل من الزيارة فقط
        $visit = $this->visit(['assessment' => ['edss' => 2]]);
        $this->getJson($url)->assertJsonCount(2, 'data')->assertJsonPath('data.0.visit_id', $visit['id']);
        $this->putJson("$url/{$visit['assessment']['id']}", ['context' => 'other'] + $visit['assessment'])->assertConflict();
    }

    public function test_records_of_another_patient_are_not_reachable(): void
    {
        $visit = $this->visit(['assessment' => ['edss' => 2]]);
        $other = $this->patient();
        $this->getJson("/api/patients/$other/visits/$visit[id]")->assertNotFound();
        $this->getJson("/api/patients/$other/assessments/{$visit['assessment']['id']}")->assertNotFound();
        $this->postJson("/api/patients/$other/visits", ['treatment_id' => $this->treatment()] + $this->minimal())->assertJsonValidationErrors('treatment_id');
    }

    public function test_permissions_per_role(): void
    {
        $visit = $this->visit();
        $appointment = $this->appointment(['appointment_date' => '2026-08-01']);

        foreach (['doctor' => [200, 422, 422, 200, 422], 'nurse' => [200, 403, 403, 200, 422], 'data_entry' => [200, 422, 422, 200, 422], 'researcher' => [403, 403, 403, 403, 403]] as $role => $expected) {
            $this->actingAsRole($role);
            $this->assertSame($expected, [
                $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->status(),
                $this->postJson("/api/patients/$this->patient/visits", [])->status(),
                $this->postJson("/api/patients/$this->patient/assessments", [])->status(),
                $this->getJson('/api/appointments')->status(),
                $this->putJson("/api/appointments/$appointment", [])->status(),
            ], $role);
        }
    }

    public function test_only_active_doctors_are_listed(): void
    {
        User::factory()->create(['role_id' => Role::where('code', 'nurse')->value('id')]);
        $this->getJson('/api/lookups')->assertJsonPath('data.doctors', [['id' => auth()->id(), 'name' => auth()->user()->name]]);
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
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
        return DB::table('treatments')->insertGetId(['patient_id' => $this->patient, 'medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id')]);
    }

    private function minimal(): array
    {
        return ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-15', 'visit_type' => 'follow_up'];
    }

    private function visit(array $values = []): array
    {
        return $this->postJson("/api/patients/$this->patient/visits", $values + $this->minimal())->assertCreated()->json('data');
    }

    private function assessment(array $values): array
    {
        return $this->postJson("/api/patients/$this->patient/assessments", $values + ['assessment_date' => '2026-06-01', 'context' => 'baseline'])->assertCreated()->json('data');
    }

    private function appointment(array $values = []): int
    {
        return $this->postJson('/api/appointments', $values + [
            'patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15',
        ])->assertCreated()->json('data.id');
    }

    /** ما ترسله الواجهة عند الحفظ */
    private function formFrom(array $visit): array
    {
        return Arr::except($visit, ['id', 'doctor_name', 'created_at', 'updated_at']);
    }

    /** بصمة الموعد كما هو محفوظ الآن، كما يرسلها النموذج المفتوح عليه */
    private function revisionOf(int $appointment): string
    {
        return Appointment::findOrFail($appointment)->revision();
    }
}
