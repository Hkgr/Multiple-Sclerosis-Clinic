<?php

namespace Tests\Feature;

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

/** الزيارة تكمل الموعد الذي اختاره الطبيب تحديداً، بالبصمة التي رآها، مرة واحدة، أو لا تُحفظ أبداً */
class VisitAppointmentTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', 'doctor')->value('id')])->fresh());
        $this->patient = $this->patient();
    }

    public function test_the_chosen_appointment_is_completed_not_an_older_missed_one(): void
    {
        $missed = $this->appointment(['status' => 'missed']);
        $chosen = $this->appointment(['status' => 'with_doctor', 'appointment_time' => '11:00']);

        $visit = $this->store($this->full() + ['appointment_id' => $chosen, 'appointment_revision' => $this->revisionOf($chosen)])
            ->assertCreated()
            ->assertJsonPath('data.appointment.id', $chosen)
            ->assertJsonPath('data.appointment.status', 'completed')
            ->assertJsonPath('data.assessment.edss', 0)
            ->assertJsonPath('data.next_appointment.appointment_date', '2026-07-15')
            ->json('data');

        $this->assertSame($visit['id'], Appointment::find($chosen)->visit_id);
        $this->assertSame(['status' => 'missed', 'visit_id' => null], Appointment::find($missed)->only(['status', 'visit_id']));
        $this->assertSame('visit', NeuroAssessment::sole()->context);
        $this->assertSame(1, Appointment::where('source_visit_id', $visit['id'])->count());
    }

    public function test_without_a_choice_the_active_appointment_wins_over_a_missed_one(): void
    {
        $missed = $this->appointment(['status' => 'missed']);
        $active = $this->appointment();

        $this->store($this->minimal())->assertCreated()->assertJsonPath('data.appointment.id', $active);
        $this->assertNull(Appointment::find($missed)->visit_id);
    }

    public function test_an_independent_visit_completes_no_appointment(): void
    {
        $active = $this->appointment(['status' => 'with_doctor']);
        $before = $this->revisionOf($active);

        $this->store($this->minimal() + ['appointment_id' => null])->assertCreated()->assertJsonPath('data.appointment', null);
        $this->assertSame($before, $this->revisionOf($active));
    }

    /** @return array<string, array{0: string, 1: int, 2: string}> */
    public static function refusals(): array
    {
        return [
            'completed by another visit' => ['done', 409, 'appointment_done'],
            'changed since it was opened' => ['changed', 409, 'appointment_changed'],
            'cancelled' => ['cancelled', 409, 'appointment_unavailable'],
            'missed' => ['missed', 409, 'appointment_unavailable'],
            'on another day' => ['other_day', 422, 'visit_date'],
            'an infusion appointment' => ['infusion', 422, 'appointment_id'],
            'another patient\'s appointment' => ['other_patient', 422, 'appointment_id'],
            'without its revision' => ['no_revision', 422, 'appointment_revision'],
        ];
    }

    /** أي رفض: لا زيارة ولا تقييم ولا موعد قادم، والموعد كما هو */
    #[DataProvider('refusals')]
    public function test_a_refused_link_saves_nothing(string $case, int $status, string $reason): void
    {
        $id = match ($case) {
            'infusion' => $this->appointment(['appointment_type' => 'infusion']),
            'other_patient' => $this->appointment(['patient_id' => $this->patient()]),
            'other_day' => $this->appointment(['appointment_date' => '2026-06-14']),
            default => $this->appointment(['status' => 'with_doctor']),
        };
        $revision = $this->revisionOf($id);

        match ($case) {
            'done' => DB::table('appointments')->where('id', $id)->update(['status' => 'completed', 'visit_id' => Visit::create(['patient_id' => $this->patient, 'visit_type' => 'urgent'] + $this->minimal())->id]),
            'changed' => DB::table('appointments')->where('id', $id)->update(['appointment_time' => '13:00']),
            'cancelled', 'missed' => DB::table('appointments')->where('id', $id)->update(['status' => $case]),
            default => null,
        };
        $revision = in_array($case, ['cancelled', 'missed'], true) ? $this->revisionOf($id) : $revision;
        $stored = Appointment::find($id)->revision();
        $visits = Visit::count();

        $link = ['appointment_id' => $id] + ($case === 'no_revision' ? [] : ['appointment_revision' => $revision]);
        $response = $this->store($this->full() + $link)->assertStatus($status);
        $status === 409 ? $response->assertJsonPath('reason', $reason) : $response->assertJsonValidationErrors([$reason]);
        $this->assertStringNotContainsString('SQL', $response->getContent());

        $this->assertSame($visits, Visit::count());
        $this->assertSame(0, NeuroAssessment::count());
        $this->assertSame(0, Appointment::where('appointment_date', '2026-07-15')->count());
        $this->assertSame($stored, Appointment::find($id)->revision());
    }

    public function test_a_retry_with_the_same_key_returns_the_same_visit_and_repeats_nothing(): void
    {
        $chosen = $this->appointment(['status' => 'with_doctor']);
        $body = $this->full() + ['appointment_id' => $chosen, 'appointment_revision' => $this->revisionOf($chosen)];
        $key = ['Idempotency-Key' => 'visit-attempt-0000000001'];

        $first = $this->store($body, $key)->assertCreated()->json('data.id');
        $this->store($body, $key)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->assertJsonPath('data.id', $first);

        $this->assertSame(1, Visit::count());
        $this->assertSame(1, NeuroAssessment::count());
        $this->assertSame(1, Appointment::where('appointment_date', '2026-07-15')->count());
        $this->assertSame($first, Appointment::find($chosen)->visit_id);

        // المفتاح نفسه لمحتوى مختلف: خطأ في الواجهة، ولا يُعاد سجل لا يطابق ما أُرسل
        $this->store(['clinical_notes' => 'أخرى'] + $body, $key)->assertUnprocessable()->assertJsonValidationErrors(['idempotency_key']);
        // مفتاح جديد للمحتوى نفسه: زيارة مكررة في اليوم نفسه
        $this->store($body, ['Idempotency-Key' => 'visit-attempt-0000000002'])->assertUnprocessable()->assertJsonValidationErrors(['visit_date']);
        $this->assertSame(1, Visit::count());
    }

    public function test_the_link_is_set_only_when_the_visit_is_created(): void
    {
        $visit = $this->store($this->minimal())->assertCreated()->json('data');
        $this->putJson("/api/patients/$this->patient/visits/{$visit['id']}", $this->minimal() + ['appointment_id' => null])
            ->assertUnprocessable()->assertJsonValidationErrors(['appointment_id']);
    }

    public function test_editing_an_independent_visit_never_completes_an_appointment(): void
    {
        // موعد نشط في يوم الزيارة، والطبيب اختار «زيارة مستقلة»: تعديل الملاحظات لا يكمله
        $active = $this->appointment(['status' => 'with_doctor']);
        $before = $this->revisionOf($active);
        $visit = $this->store($this->full() + ['appointment_id' => null])->assertCreated()->json('data');

        $this->edit($visit, ['clinical_notes' => 'ملاحظة بعد التعديل'])->assertOk()
            ->assertJsonPath('data.clinical_notes', 'ملاحظة بعد التعديل')
            ->assertJsonPath('data.appointment', null);
        $this->assertSame($before, $this->revisionOf($active));

        // ولا نقلها إلى يوم فيه موعد نشط يربطها به
        $other = $this->appointment(['appointment_date' => '2026-06-14']);
        $this->edit($visit, ['visit_date' => '2026-06-14'])->assertOk()->assertJsonPath('data.appointment', null);
        $this->assertSame(['status' => 'scheduled', 'visit_id' => null], Appointment::find($other)->only(['status', 'visit_id']));
        $this->assertSame($before, $this->revisionOf($active));
    }

    public function test_editing_a_linked_visit_keeps_its_appointment(): void
    {
        $missed = $this->appointment(['status' => 'missed']);
        $chosen = $this->appointment(['status' => 'with_doctor']);
        $visit = $this->store($this->full() + ['appointment_id' => $chosen, 'appointment_revision' => $this->revisionOf($chosen)])->assertCreated()->json('data');

        $this->edit($visit, ['clinical_notes' => 'تعديل', 'visit_type' => 'urgent'])->assertOk()
            ->assertJsonPath('data.appointment.id', $chosen)
            ->assertJsonPath('data.appointment.status', 'completed');
        $this->assertSame($visit['id'], Appointment::find($chosen)->visit_id);
        $this->assertSame(['status' => 'missed', 'visit_id' => null], Appointment::find($missed)->only(['status', 'visit_id']));
    }

    public function test_an_incompatible_date_change_is_refused_and_changes_nothing(): void
    {
        $chosen = $this->appointment(['status' => 'with_doctor']);
        $other = $this->appointment(['appointment_date' => '2026-06-14']);
        $visit = $this->store($this->full() + ['appointment_id' => $chosen, 'appointment_revision' => $this->revisionOf($chosen)])->assertCreated()->json('data');
        $snapshot = fn () => [
            Visit::findOrFail($visit['id'])->only(['visit_date', 'visit_type', 'clinical_notes']),
            NeuroAssessment::sole()->only(['assessment_date', 'edss', 'pyramidal']),
            Appointment::orderBy('id')->get()->map->revision()->all(),
            Appointment::where('source_visit_id', $visit['id'])->pluck('appointment_date')->map->toDateString()->all(),
        ];
        $before = $snapshot();

        $this->edit($visit, [
            'visit_date' => '2026-06-14', 'clinical_notes' => 'لا تُحفظ', 'assessment' => ['edss' => 4],
            'next_appointment' => ['appointment_date' => '2026-08-01', 'appointment_time' => null],
        ])->assertConflict()->assertJsonPath('reason', 'appointment_linked')
            ->assertJsonPath('message', fn (string $message) => str_contains($message, '2026-06-15'));

        $this->assertEquals($before, $snapshot());
        $this->assertSame($visit['id'], Appointment::find($chosen)->visit_id);
        $this->assertNull(Appointment::find($other)->visit_id);
    }

    /** ما ترسله الواجهة عند التعديل: الزيارة كما أعادها الخادم، مع التغيير */
    private function edit(array $visit, array $changes)
    {
        $form = Arr::except($this->getJson("/api/patients/$this->patient/visits/{$visit['id']}")->json('data'), ['id', 'doctor_name', 'created_at', 'updated_at', 'appointment']);

        return $this->putJson("/api/patients/$this->patient/visits/{$visit['id']}", array_replace_recursive($form, $changes));
    }

    private function store(array $body, array $headers = [])
    {
        return $this->postJson("/api/patients/$this->patient/visits", $body, $headers);
    }

    private function minimal(): array
    {
        return ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-15', 'visit_type' => 'follow_up'];
    }

    private function full(): array
    {
        return $this->minimal() + [
            'answers' => [['question' => 'new_mri', 'answer' => 'unknown']],
            'symptoms' => [['symptom' => 'fatigue', 'score' => 0]],
            'assessment' => ['edss' => 0, 'pyramidal' => 0],
            'orders' => [['order_type' => 'mri', 'details' => 'دماغ']],
            'next_appointment' => ['appointment_date' => '2026-07-15', 'appointment_time' => '10:00'],
        ];
    }

    private function patient(): int
    {
        return DB::table('patients')->insertGetId([
            'national_id' => fake()->unique()->numerify('##########'), 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريضة تجريبية', 'sex' => 'female',
        ]);
    }

    /** يُكتب مباشرة: الحالات (لم يحضر، عند الطبيب) تُرتَّب هنا دون مسار الاستقبال */
    private function appointment(array $values = []): int
    {
        return DB::table('appointments')->insertGetId($values + [
            'patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15', 'status' => 'scheduled',
        ]);
    }

    private function revisionOf(int $appointment): string
    {
        return Appointment::findOrFail($appointment)->revision();
    }
}
