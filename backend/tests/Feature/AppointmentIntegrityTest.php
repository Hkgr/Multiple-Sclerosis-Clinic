<?php

namespace Tests\Feature;

use App\Models\Appointment;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * سلامة بيانات المواعيد بين أكثر من محطة: بصمة النسخة (revision) لكل تعديل أو تغيير حالة،
 * ومفتاح المحاولة (Idempotency-Key) للحجز، و«تم» لا يُضبط يدوياً.
 */
class AppointmentIntegrityTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    private User $reception;

    private User $doctor;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->reception = $this->user('nurse');
        $this->doctor = $this->user('doctor');
        $this->actingAs($this->doctor);
        $this->patient = DB::table('patients')->insertGetId([
            'national_id' => '0700000001', 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة مواعيد اصطناعية', 'sex' => 'female',
        ]);
    }

    public function test_the_revision_follows_the_saved_editable_state_and_status(): void
    {
        $created = $this->book();
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $created['revision']);
        $listed = $this->getJson('/api/appointments')->assertOk()->json('data.0');
        $this->assertSame($created['revision'], $listed['revision'], 'the same saved state has the same revision');

        $edited = $this->edit($created, ['notes' => 'ملاحظة'])->assertOk()->json('data');
        $this->assertNotSame($created['revision'], $edited['revision']);
        $waiting = $this->changeStatus($edited, 'waiting')->assertOk()->json('data');
        $this->assertNotSame($edited['revision'], $waiting['revision']);
    }

    public function test_edits_and_status_changes_need_the_revision_they_were_based_on(): void
    {
        $appointment = $this->book();
        $this->putJson("/api/appointments/$appointment[id]/status", ['status' => 'waiting'])->assertJsonValidationErrors('revision');
        $this->putJson("/api/appointments/$appointment[id]", $this->body($appointment))->assertJsonValidationErrors('revision');
        $this->assertDatabaseHas('appointments', ['id' => $appointment['id'], 'status' => 'scheduled']);
    }

    public function test_two_staff_editing_the_same_appointment_one_reschedules_while_the_other_edits_notes(): void
    {
        $opened = $this->book(['appointment_date' => '2026-06-20']);

        // موظف الاستقبال ينقل الموعد أولاً
        $this->actingAs($this->reception);
        $this->edit($opened, ['appointment_date' => '2026-06-22'])->assertOk();

        // الطبيب يحفظ ملاحظة على النسخة التي فتحها: يُرفض ولا يُكتب شيء
        $this->actingAs($this->doctor);
        $this->edit($opened, ['notes' => 'ملاحظة على نسخة قديمة'])->assertConflict()->assertJsonPath('reason', 'appointment_changed')
            ->assertJsonPath('message', 'عُدّل هذا الموعد أو تغيّرت حالته من محطة أخرى بعد أن فتحته، فلم يُحفظ ما أرسلته. راجع آخر نسخة ثم أعد المحاولة.');
        $this->assertDatabaseHas('appointments', ['id' => $opened['id'], 'appointment_date' => '2026-06-22', 'notes' => null]);

        // بالنسخة الأخيرة يُحفظ
        $latest = $this->getJson("/api/appointments?patient_id=$this->patient")->json('data.0');
        $this->edit($latest, ['notes' => 'ملاحظة بعد المراجعة'])->assertOk()->assertJsonPath('data.appointment_date', '2026-06-22');
    }

    public function test_reception_acting_on_an_outdated_status_is_refused(): void
    {
        $seen = $this->book();
        $this->actingAs($this->doctor);
        $this->changeStatus($seen, 'waiting')->assertOk();

        $this->actingAs($this->reception);
        $this->changeStatus($seen, 'missed')->assertConflict()->assertJsonPath('reason', 'appointment_changed');
        $this->assertDatabaseHas('appointments', ['id' => $seen['id'], 'status' => 'waiting']);
    }

    public function test_a_cancellation_by_another_user_is_not_overwritten_by_an_open_form(): void
    {
        $opened = $this->book(['appointment_date' => '2026-06-20']);
        $this->actingAs($this->reception);
        $this->changeStatus($opened, 'cancelled')->assertOk();

        $this->actingAs($this->doctor);
        $this->edit($opened, ['appointment_time' => '09:00'])->assertConflict()->assertJsonPath('reason', 'appointment_changed');
        $this->changeStatus($opened, 'scheduled')->assertConflict();
        $this->assertDatabaseHas('appointments', ['id' => $opened['id'], 'status' => 'cancelled', 'appointment_time' => null]);
    }

    public function test_an_appointment_completed_by_a_visit_is_reported_as_done_not_as_changed(): void
    {
        $opened = $this->book();
        $this->postJson("/api/patients/$this->patient/visits", ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-15', 'visit_type' => 'follow_up'])->assertCreated();

        // نسخة قديمة أو حديثة: الموعد تمّ بزيارة، وهذا ما يقال
        $this->edit($opened, ['notes' => 'متأخرة'])->assertConflict()->assertJsonPath('reason', 'appointment_done');
        $latest = $this->getJson("/api/appointments?patient_id=$this->patient")->json('data.0');
        $this->changeStatus($latest, 'waiting')->assertConflict()->assertJsonPath('reason', 'appointment_done');
        $this->assertDatabaseHas('appointments', ['id' => $opened['id'], 'status' => 'completed', 'notes' => null]);
    }

    public function test_completion_is_never_set_by_hand(): void
    {
        $appointment = $this->book();
        $this->changeStatus($appointment, 'completed')
            ->assertJsonValidationErrors(['status' => 'يكتمل الموعد بتسجيل زيارة أو تسريبة له، لا بتغيير حالته يدوياً.']);
        $this->assertDatabaseHas('appointments', ['id' => $appointment['id'], 'status' => 'scheduled', 'visit_id' => null]);

        // الإكمال بالزيارة يبقى كما هو
        $visit = $this->postJson("/api/patients/$this->patient/visits", ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-15', 'visit_type' => 'follow_up'])
            ->assertCreated()->json('data.id');
        $this->assertDatabaseHas('appointments', ['id' => $appointment['id'], 'status' => 'completed', 'visit_id' => $visit]);
    }

    public function test_a_resent_booking_attempt_returns_the_saved_appointment_instead_of_a_second_one(): void
    {
        $body = ['patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => '2026-06-18', 'appointment_time' => '10:00', 'visit_type' => null, 'notes' => 'محاولة'];
        $first = $this->postJson('/api/appointments', $body, ['Idempotency-Key' => 'attempt-0000000000001'])->assertCreated();
        $first->assertHeaderMissing('Idempotent-Replayed');

        $again = $this->postJson('/api/appointments', $body, ['Idempotency-Key' => 'attempt-0000000000001'])->assertCreated()->assertHeader('Idempotent-Replayed', 'true');
        $this->assertSame($first->json('data.id'), $again->json('data.id'));
        $this->assertSame($first->json('data.revision'), $again->json('data.revision'));
        $this->assertArrayHasKey('infusion', $again->json('data'));
        $this->assertSame(1, Appointment::count());

        // المفتاح نفسه لبيانات أخرى: خطأ لا يُعيد سجلاً لا يطابقها
        $this->postJson('/api/appointments', ['notes' => 'أخرى'] + $body, ['Idempotency-Key' => 'attempt-0000000000001'])->assertJsonValidationErrors('idempotency_key');
    }

    public function test_a_booking_by_another_user_is_not_mistaken_for_this_attempt(): void
    {
        $this->actingAs($this->reception);
        $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-18', 'notes' => 'من الاستقبال'])->assertCreated();

        // محاولة الطبيب لم تصل من قبل: لا جواب «محفوظ»، بل رفض المكرر
        $this->actingAs($this->doctor);
        $this->postJson('/api/appointments', ['patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-18', 'notes' => 'من الطبيب'], ['Idempotency-Key' => 'attempt-0000000000002'])
            ->assertJsonValidationErrors('appointment_date')->assertHeaderMissing('Idempotent-Replayed');
        $this->assertSame(['من الاستقبال'], Appointment::pluck('notes')->all());
    }

    private function user(string $role): User
    {
        return User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh();
    }

    private function book(array $values = []): array
    {
        return $this->postJson('/api/appointments', $values + [
            'patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15',
        ])->assertCreated()->json('data');
    }

    /** الحقول كما يرسلها النموذج من نسخة الموعد التي فُتح عليها */
    private function body(array $appointment, array $changes = []): array
    {
        return $changes + [
            'appointment_type' => $appointment['appointment_type'], 'appointment_date' => $appointment['appointment_date'],
            'appointment_time' => $appointment['appointment_time'], 'visit_type' => $appointment['visit_type'], 'notes' => $appointment['notes'],
        ];
    }

    private function edit(array $appointment, array $changes)
    {
        return $this->putJson("/api/appointments/$appointment[id]", $this->body($appointment, $changes) + ['revision' => $appointment['revision'] ?? null]);
    }

    private function changeStatus(array $appointment, string $status)
    {
        return $this->putJson("/api/appointments/$appointment[id]/status", ['status' => $status, 'revision' => $appointment['revision'] ?? null]);
    }
}
