<?php

namespace Tests\Feature;

use App\Models\Alert;
use App\Models\Role;
use App\Models\User;
use App\Services\AlertService;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AlertTest extends TestCase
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

    public function test_a_well_followed_patient_has_no_alerts(): void
    {
        $this->treatment('Rituximab');
        $this->insert('mri_scans', ['scan_date' => '2026-01-01']);
        $this->insert('appointments', ['appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15']);
        $this->insert('relapses', ['onset_date' => '2026-06-01', 'assessment_date' => '2026-06-02']);

        $this->assertAlerts([]);
    }

    public function test_mri_overdue(): void
    {
        $old = $this->patient(['registration_date' => '2025-06-14']);
        $this->patient(['registration_date' => '2025-06-15']); // 12 شهراً تماماً: ليس متأخراً
        $this->assertAlerts(['mri_overdue:none' => 'warning'], $old);
        $this->assertSame(1, Alert::count());
        $this->assertStringContainsString('لا يوجد MRI', $this->alerts()[0]['message']);

        // فحص قديم ثم حديث
        $this->insert('mri_scans', ['scan_date' => '2025-01-01'], $old);
        $this->assertAlerts(['mri_overdue:2025-01-01' => 'warning'], $old);
        $this->insert('mri_scans', ['scan_date' => '2026-05-01'], $old);
        $this->assertAlerts([], $old);
    }

    public function test_mri_overdue_counts_from_the_end_of_a_partial_registration_date(): void
    {
        // اليوم 2026-06-15 والحد 12 شهراً: التسجيل «حزيران 2025» قد يكون في 30 حزيران، فلم يتأكد التأخر بعد
        $month = $this->patient(['registration_date' => '2025-06-01', 'registration_date_precision' => 'month']);
        $exactDay = $this->patient(['registration_date' => '2025-06-01']);
        $year = $this->patient(['registration_date' => '2025-01-01', 'registration_date_precision' => 'year']);
        $oldYear = $this->patient(['registration_date' => '2024-01-01', 'registration_date_precision' => 'year']);

        $this->assertAlerts([], $month);
        $this->assertAlerts(['mri_overdue:none' => 'warning'], $exactDay);
        $this->assertAlerts([], $year);
        $this->assertAlerts(['mri_overdue:none' => 'warning'], $oldYear);
    }

    public function test_infusion_needs_a_recent_cbc(): void
    {
        $treatment = $this->treatment('Rituximab');
        $soon = $this->insert('appointments', ['appointment_type' => 'infusion', 'appointment_date' => '2026-06-22']);
        $this->insert('appointments', ['appointment_type' => 'infusion', 'appointment_date' => '2026-06-23']);
        $this->lab('WBC', 5, '2026-05-22');
        $this->assertAlerts(["infusion_labs_missing:$soon" => 'warning']);

        $this->lab('WBC', 5, '2026-05-23');
        $this->assertAlerts([]);
    }

    public function test_infusion_booked_after_a_stop_decision(): void
    {
        $treatment = $this->treatment('Rituximab');
        DB::table('rituximab_profiles')->insert(['treatment_id' => $treatment, 'patient_id' => $this->patient, 'target_disease' => 'ms']);
        $this->lab('WBC', 5, '2026-06-10');
        $appointment = $this->insert('appointments', ['appointment_type' => 'infusion', 'appointment_date' => '2026-06-20']);
        $this->insert('infusions', ['treatment_id' => $treatment, 'infusion_date' => '2025-12-01', 'next_dose_decision' => 'stop']);
        $this->assertAlerts(["infusion_stopped:$appointment" => 'critical']);

        // جرعة أحدث بقرار آخر تلغي القديم
        $this->insert('infusions', ['treatment_id' => $treatment, 'infusion_date' => '2026-01-01', 'next_dose_decision' => 'give']);
        $this->assertAlerts([]);
    }

    public function test_missed_appointment_until_rebooked_or_seen(): void
    {
        $this->insert('appointments', ['appointment_type' => 'follow_up', 'appointment_date' => '2026-05-01', 'status' => 'missed']);
        $last = $this->insert('appointments', ['appointment_type' => 'follow_up', 'appointment_date' => '2026-06-14']);
        $this->assertAlerts(["appointment_missed:$last" => 'warning']);

        $new = $this->insert('appointments', ['appointment_type' => 'follow_up', 'appointment_date' => '2026-07-01']);
        $this->assertAlerts([]);

        DB::table('appointments')->where('id', $new)->update(['status' => 'cancelled']);
        $this->assertAlerts(["appointment_missed:$last" => 'warning']);

        $this->insert('visits', ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-14', 'visit_type' => 'follow_up']);
        $this->assertAlerts([]);
    }

    public function test_relapse_waiting_for_assessment(): void
    {
        $relapse = $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $this->insert('relapses', ['onset_date' => '2026-06-01', 'pseudo_relapse' => 'yes']);
        $this->insert('relapses', ['onset_date' => '2020-06-01']);

        $this->assertAlerts(["relapse_unassessed:$relapse" => 'warning']);
    }

    public function test_lab_limits_are_off_until_the_clinic_sets_them(): void
    {
        $this->treatment('Fingolimod');
        $panel = $this->lab('ALC', 0.4, '2026-06-01');
        $this->assertAlerts([]);

        // أرقام للاختبار فقط
        config(['alerts.lab_limits' => [
            ['test' => 'ALC', 'below' => 0.8, 'level' => 'warning'],
            ['test' => 'ALC', 'below' => 0.5, 'level' => 'critical', 'medications' => ['Fingolimod']],
            ['test' => 'IGG', 'below' => 5, 'level' => 'warning'],
        ]]);
        $this->assertAlerts(["lab_limit:$panel:ALC" => 'critical']);
        $this->assertStringContainsString('0.4 ×10³/µL بتاريخ 2026-06-01، على Fingolimod', $this->alerts()[0]['message']);

        // آخر نتيجة هي المعتمدة، ومساواة الحد ليست خارجه
        $this->lab('ALC', 0.8, '2026-06-05');
        $this->assertAlerts([]);
    }

    public function test_pregnancy_alert_follows_the_patient_form_and_returns_when_worse(): void
    {
        $this->treatment('Teriflunomide');
        $form = Arr::except($this->getJson("/api/patients/$this->patient")->json('data'), ['id', 'history', 'diagnoses']);
        // كل حفظ من نموذج فُتح للتو: تغيير الحالة يرسل بصمتها كما هي الآن
        $seen = fn () => $this->getJson("/api/patients/$this->patient")->json('data.reproductive_revision');
        $save = fn (?string $status) => $this->putJson("/api/patients/$this->patient", ['reproductive_status' => $status, 'reproductive_revision' => $seen()] + $form)->assertOk();

        $save('planning');
        $alert = Alert::sole();
        $this->assertSame('info', $alert->level);
        $this->putJson("/api/alerts/$alert->id/handled")->assertOk();
        $this->postJson('/api/alerts/read')->assertNoContent();

        $save('planning');
        $this->assertCount(0, $this->alerts(), 'المُراجَع لا يعود ما دام السبب نفسه');

        $save('pregnant');
        $this->assertSame(['critical', false, null], array_values(Arr::only($this->alerts()[0], ['level', 'is_read', 'handled'])));

        $save('not_pregnant');
        $this->assertCount(0, $this->alerts());
    }

    public function test_untracked_patients_have_no_alerts(): void
    {
        $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $this->assertCount(1, $this->alerts());

        DB::table('patients')->update(['follow_up_status' => 'transferred']);
        $this->assertAlerts([]);

        DB::table('patients')->update(['follow_up_status' => 'active', 'deleted_at' => now()]);
        $this->assertAlerts([]);
    }

    public function test_reading_is_personal_and_handling_is_shared_and_audited(): void
    {
        $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $id = $this->alerts()[0]['id'];
        $this->getJson('/api/alerts/summary')->assertExactJson(['data' => [
            'open' => 1, 'unread' => 1,
            'levels' => ['critical' => 0, 'warning' => 1, 'info' => 0],
            'rules' => [['rule' => 'relapse_unassessed', 'level' => 'warning', 'count' => 1]],
        ]]);

        $this->postJson('/api/alerts/read', ['ids' => []])->assertNoContent();
        $this->getJson('/api/alerts/summary')->assertJsonPath('data.unread', 1);
        $this->postJson('/api/alerts/read', ['ids' => [$id]])->assertNoContent();
        $this->getJson('/api/alerts/summary')->assertJsonPath('data.unread', 0)->assertJsonPath('data.open', 1);

        $this->actingAsRole('doctor');
        $this->getJson('/api/alerts/summary')->assertJsonPath('data.unread', 1);
        $this->putJson("/api/alerts/$id/handled", ['note' => 'اتصلنا بالمريض'])->assertOk()
            ->assertJsonPath('data.handled.note', 'اتصلنا بالمريض')
            ->assertJsonPath('data.handled.by', auth()->user()->name);
        $this->assertDatabaseHas('audit_logs', ['action' => 'update', 'table_name' => 'alerts', 'record_id' => $id]);
        $this->getJson('/api/alerts')->assertJsonCount(0, 'data');
        $this->getJson('/api/alerts?status=handled')->assertJsonCount(1, 'data');

        $this->deleteJson("/api/alerts/$id/handled")->assertOk()->assertJsonPath('data.handled', null);
        $this->getJson('/api/alerts')->assertJsonCount(1, 'data');
    }

    public function test_critical_needs_a_note_and_resolved_cannot_be_handled(): void
    {
        $alert = Alert::create(['patient_id' => $this->patient, 'rule' => 'infusion_stopped', 'subject' => '1', 'level' => 'critical', 'details' => ['date' => '2026-06-20', 'reason' => null]]);
        $this->putJson("/api/alerts/$alert->id/handled")->assertJsonValidationErrors('note');

        $alert->update(['resolved_at' => now()]);
        $this->putJson("/api/alerts/$alert->id/handled", ['note' => 'x'])->assertConflict();
    }

    public function test_critical_comes_first_and_filters_work(): void
    {
        $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $this->treatment('Fingolimod');
        DB::table('patients')->where('id', $this->patient)->update(['reproductive_status' => 'pregnant']);

        $this->assertSame(['critical', 'warning'], array_column($this->alerts(), 'level'));
        $this->getJson('/api/alerts?rule=relapse_unassessed')->assertJsonCount(1, 'data');
        $this->getJson('/api/alerts?level=critical')->assertJsonCount(1, 'data');
        $this->getJson('/api/alerts?patient_id=999')->assertJsonCount(0, 'data');
        $this->getJson('/api/alerts?level=x')->assertJsonValidationErrors('level');
    }

    public function test_recalculates_on_request_only_after_the_interval(): void
    {
        $this->getJson('/api/alerts')->assertJsonCount(0, 'data');
        $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $this->getJson('/api/alerts')->assertJsonCount(0, 'data');
        $this->travel(11)->minutes();
        $this->getJson('/api/alerts')->assertJsonCount(1, 'data');
    }

    public function test_permissions_per_role(): void
    {
        $this->insert('relapses', ['onset_date' => '2026-06-01']);
        $id = $this->alerts()[0]['id'];

        foreach (['admin' => [200, 200], 'doctor' => [200, 200], 'nurse' => [200, 403], 'data_entry' => [200, 403], 'researcher' => [403, 403]] as $role => $expected) {
            $this->actingAsRole($role);
            $this->assertSame($expected, [
                $this->getJson('/api/alerts')->status(),
                $this->putJson("/api/alerts/$id/handled")->status(),
            ], $role);
        }
    }

    public function test_patient_code_is_shown_and_searchable(): void
    {
        $code = sprintf('MS-%04d', $this->patient);
        $this->patient();

        $this->getJson("/api/patients/$this->patient")->assertJsonPath('data.code', $code);
        $this->getJson('/api/patients?search='.strtolower($code))->assertJsonCount(1, 'data')->assertJsonPath('data.0.code', $code);
    }

    /** المفتوح لمريض بعد إعادة الحساب: "القاعدة:ما يخصه" => المستوى */
    private function assertAlerts(array $expected, ?int $patient = null): void
    {
        app(AlertService::class)->refresh();
        $open = Alert::open()->where('patient_id', $patient ?? $this->patient)->get();
        $this->assertEquals($expected, $open->mapWithKeys(fn ($a) => ["$a->rule:$a->subject" => $a->level])->all());
    }

    private function alerts(): array
    {
        Cache::forget('alerts-fresh');

        return $this->getJson('/api/alerts')->assertOk()->json('data');
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }

    private function patient(array $values = []): int
    {
        return DB::table('patients')->insertGetId($values + [
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة تجريبية', 'sex' => 'female',
        ]);
    }

    private function insert(string $table, array $values, ?int $patient = null): int
    {
        return DB::table($table)->insertGetId($values + ['patient_id' => $patient ?? $this->patient]);
    }

    private function treatment(string $medication): int
    {
        return $this->insert('treatments', ['medication_id' => DB::table('medications')->where('name_en', $medication)->value('id')]);
    }

    private function lab(string $test, float $value, string $date): int
    {
        $panel = $this->insert('lab_panels', ['panel_date' => $date, 'context' => 'routine']);
        DB::table('lab_results')->insert(['panel_id' => $panel, 'test_id' => DB::table('lab_tests')->where('code', $test)->value('id'), 'numeric_value' => $value]);

        return $panel;
    }
}
