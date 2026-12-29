<?php

namespace Tests\Feature;

use App\Models\Appointment;
use App\Models\Infusion;
use App\Models\NeuroAssessment;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** 3.3 ربط جلسة التسريب بموعدها الصحيح (كما في الزيارات 4B و4C)، والموعد القادم الذي تحدده */
class InfusionAppointmentTest extends TestCase
{
    use RefreshDatabase;

    private int $patient;

    private int $treatment;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2026-06-15 12:00:00');
        $this->seed(ReferenceDataSeeder::class);
        $this->patient = DB::table('patients')->insertGetId([
            'national_id' => '0900000001', 'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-01-01', 'full_name' => 'مريض اصطناعي', 'sex' => 'male',
        ]);
        $this->actingAsRole('doctor');
        $this->treatment = $this->postJson($this->url('treatments'), [
            'medication_id' => DB::table('medications')->where('name_en', 'Rituximab')->value('id'), 'is_current' => true, 'start_date' => '2026-01-01', 'rituximab' => ['target_disease' => 'ms'],
        ])->assertCreated()->json('data.id');
        $this->actingAsRole('nurse');
    }

    public function test_the_chosen_appointment_alone_is_completed_and_a_same_day_follow_up_is_untouched(): void
    {
        $followUp = $this->appointment(['appointment_type' => 'follow_up', 'visit_type' => 'follow_up', 'status' => 'waiting']);
        $first = $this->appointment(['status' => 'cancelled']);
        $chosen = $this->appointment(['appointment_time' => '11:00', 'status' => 'with_doctor']);

        $infusion = $this->infusion(['appointment_id' => $chosen, 'appointment_revision' => $this->revisionOf($chosen), 'assessment' => ['edss' => 3]]);

        $this->assertDatabaseHas('appointments', ['id' => $chosen, 'status' => 'completed', 'infusion_id' => $infusion['id']]);
        $this->assertDatabaseHas('appointments', ['id' => $followUp, 'status' => 'waiting', 'infusion_id' => null, 'visit_id' => null]);
        $this->assertDatabaseHas('appointments', ['id' => $first, 'status' => 'cancelled', 'infusion_id' => null]);
        $this->assertSame(['id' => $chosen, 'appointment_date' => '2026-06-15', 'appointment_time' => '11:00', 'status' => 'completed'], $infusion['appointment']);
    }

    public function test_an_explicit_standalone_session_completes_nothing_and_an_old_client_keeps_the_documented_behaviour(): void
    {
        $booked = $this->appointment(['status' => 'waiting']);
        $standalone = $this->infusion(['appointment_id' => null]);
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'waiting', 'infusion_id' => null]);
        $this->assertNull($standalone['appointment']);

        // تعديل الجلسة المستقلة لا يربطها بموعد يومها
        $this->putJson($this->url("infusions/$standalone[id]"), ['notes' => 'تعديل'] + $this->form($standalone))->assertOk()->assertJsonPath('data.appointment', null);
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'waiting', 'infusion_id' => null]);

        // عميل أقدم لا يرسل appointment_id: موعد تسريب ذلك اليوم كما وُثّق
        $older = $this->appointment(['appointment_date' => '2026-06-10']);
        $legacy = $this->infusion(['infusion_date' => '2026-06-10']);
        $this->assertDatabaseHas('appointments', ['id' => $older, 'status' => 'completed', 'infusion_id' => $legacy['id']]);
    }

    public function test_appointment_conflicts_save_nothing(): void
    {
        $assertNothingSaved = fn () => $this->assertSame([0, 0, 0], [Infusion::count(), NeuroAssessment::count(), Appointment::whereNotNull('source_infusion_id')->count()]);
        $body = ['assessment' => ['edss' => 2], 'next_appointment' => ['appointment_date' => '2026-12-15']];

        $changed = $this->appointment();
        $seen = $this->revisionOf($changed);
        Appointment::whereKey($changed)->update(['appointment_time' => '13:00']); // الاستقبال غيّر الموعد بعد فتح النموذج
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $changed, 'appointment_revision' => $seen]))->assertConflict()->assertJsonPath('reason', 'appointment_changed');
        $assertNothingSaved();

        Appointment::whereKey($changed)->update(['status' => 'cancelled']);
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $changed, 'appointment_revision' => $this->revisionOf($changed)]))->assertConflict()->assertJsonPath('reason', 'appointment_unavailable');

        $done = $this->appointment();
        $this->infusion(['infusion_date' => '2026-06-14', 'appointment_id' => null]);
        Appointment::whereKey($done)->update(['infusion_id' => Infusion::value('id'), 'status' => 'completed']);
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $done, 'appointment_revision' => $this->revisionOf($done)]))->assertConflict()->assertJsonPath('reason', 'appointment_done');

        $otherDay = $this->appointment(['appointment_date' => '2026-06-20']);
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $otherDay, 'appointment_revision' => $this->revisionOf($otherDay)]))->assertJsonValidationErrors('infusion_date');

        $followUp = $this->appointment(['appointment_type' => 'follow_up', 'visit_type' => 'follow_up']);
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $followUp, 'appointment_revision' => $this->revisionOf($followUp)]))->assertJsonValidationErrors('appointment_id');
        $this->postJson($this->url('infusions'), $body + $this->base(['appointment_id' => $changed]))->assertJsonValidationErrors('appointment_revision');
        $this->assertSame(1, Infusion::count(), 'only the standalone helper session exists');
        $this->assertSame(0, Appointment::whereNotNull('source_infusion_id')->count());
    }

    public function test_editing_keeps_the_link_and_refuses_moving_a_linked_session_to_another_day(): void
    {
        $booked = $this->appointment();
        $infusion = $this->infusion(['appointment_id' => $booked, 'appointment_revision' => $this->revisionOf($booked)]);
        $this->putJson($this->url("infusions/$infusion[id]"), ['appointment_id' => $booked] + $this->form($infusion))->assertJsonValidationErrors('appointment_id');

        $this->putJson($this->url("infusions/$infusion[id]"), ['infusion_date' => '2026-06-14'] + $this->form($infusion))->assertConflict()->assertJsonPath('reason', 'appointment_linked');
        $this->assertSame('2026-06-15', Infusion::find($infusion['id'])->infusion_date->toDateString());
        $this->putJson($this->url("infusions/$infusion[id]"), ['dose_mg' => 500] + $this->form($infusion))->assertOk()->assertJsonPath('data.appointment.id', $booked);
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'status' => 'completed', 'infusion_id' => $infusion['id']]);

        // الجلسة المستقلة يتغير تاريخها بحرية، ولا تأخذ موعد يومها الجديد
        $other = $this->appointment(['appointment_date' => '2026-06-12']);
        $standalone = $this->infusion(['infusion_date' => '2026-06-10', 'appointment_id' => null]);
        $this->putJson($this->url("infusions/$standalone[id]"), ['infusion_date' => '2026-06-12'] + $this->form($standalone))->assertOk();
        $this->assertDatabaseHas('appointments', ['id' => $other, 'status' => 'scheduled', 'infusion_id' => null]);
    }

    public function test_the_next_appointment_is_never_duplicated_taken_over_or_moved_while_attended(): void
    {
        $infusion = $this->infusion(['appointment_id' => null, 'next_dose_decision' => 'give', 'next_appointment' => ['appointment_date' => '2026-12-15', 'appointment_time' => '09:00']]);
        $next = Appointment::where('source_infusion_id', $infusion['id'])->sole();
        $this->assertSame(['infusion', null, 'scheduled'], [$next->appointment_type, $next->visit_type, $next->status]);

        // إعادة الحفظ كما هو لا تكرر الموعد، ونقل التاريخ يعدّل الموعد نفسه
        $this->putJson($this->url("infusions/$infusion[id]"), $this->form($infusion))->assertOk();
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->putJson($this->url("infusions/$infusion[id]"), ['next_appointment' => ['appointment_date' => '2026-12-20', 'appointment_time' => '09:00']] + $this->form($opened))->assertOk();
        $this->assertSame([$next->id], Appointment::where('source_infusion_id', $infusion['id'])->pluck('id')->all());
        $this->assertSame('2026-12-20', $next->fresh()->appointment_date->toDateString());

        // موعد تسريب محجوز مسبقاً في التاريخ المطلوب: 422 دون كتابة، ولا يُستولى عليه
        $booked = $this->appointment(['appointment_date' => '2026-12-27']);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'لا يُحفظ', 'next_appointment' => ['appointment_date' => '2026-12-27']] + $this->form($opened))
            ->assertJsonValidationErrors('next_appointment.appointment_date');
        $this->assertDatabaseHas('appointments', ['id' => $booked, 'source_infusion_id' => null]);
        $this->assertNull(Infusion::find($infusion['id'])->notes);
        $this->postJson($this->url('infusions'), $this->base(['infusion_date' => '2026-06-14', 'appointment_id' => null, 'next_appointment' => ['appointment_date' => '2026-12-27']]))
            ->assertJsonValidationErrors('next_appointment.appointment_date');

        // المريض حاضر للموعد القادم: لا يُنقل ولا يُلغى من تعديل الجلسة، وإرساله كما هو مقبول
        $next->update(['status' => 'waiting']);
        $opened = $this->getJson($this->url("infusions/$infusion[id]"))->json('data');
        $this->putJson($this->url("infusions/$infusion[id]"), ['next_appointment' => null, 'next_dose_decision' => 'stop'] + $this->form($opened))->assertJsonValidationErrors('next_appointment.appointment_date');
        $this->putJson($this->url("infusions/$infusion[id]"), ['notes' => 'تعديل مقبول'] + $this->form($opened))->assertOk();
        $this->assertSame('waiting', $next->fresh()->status);

        // قرار الإيقاف لا يغيّر العلاج الدوائي
        $plain = $this->infusion(['infusion_date' => '2026-06-01', 'appointment_id' => null, 'next_dose_decision' => 'stop', 'postpone_stop_reason' => 'سبب اصطناعي']);
        $this->assertSame('stop', $plain['next_dose_decision']);
        $this->assertTrue((bool) DB::table('treatments')->where('id', $this->treatment)->value('is_current'));
    }

    public function test_a_retry_of_the_same_attempt_returns_the_session_even_after_it_completed_the_appointment(): void
    {
        $booked = $this->appointment(['status' => 'waiting']);
        $body = $this->base(['appointment_id' => $booked, 'appointment_revision' => $this->revisionOf($booked), 'assessment' => ['edss' => 2], 'lab_results' => [['code' => 'WBC', 'value' => 5]]]);
        $key = ['Idempotency-Key' => 'infusion-retry-000001'];
        $first = $this->postJson($this->url('infusions'), $body, $key)->assertCreated()->json('data.id');
        $this->postJson($this->url('infusions'), $body, $key)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->assertJsonPath('data.id', $first);

        // محاولة أخرى (مفتاح آخر) لليوم نفسه: تُرفض جلسةً ثانيةً في اليوم، ولا تُكتب
        $this->postJson($this->url('infusions'), $body, ['Idempotency-Key' => 'infusion-retry-000002'])->assertJsonValidationErrors('infusion_date');
        $this->assertSame([1, 1, 1], [Infusion::count(), NeuroAssessment::count(), DB::table('lab_panels')->count()]);
    }

    /* ───────────── أدوات ───────────── */

    private function base(array $values = []): array
    {
        return $values + ['treatment_id' => $this->treatment, 'infusion_date' => '2026-06-15'];
    }

    private function infusion(array $values = []): array
    {
        return $this->postJson($this->url('infusions'), $this->base($values))->assertCreated()->json('data');
    }

    /** موعد كما يحجزه الاستقبال، بحالته (يُدرج مباشرة: الحجز يمنع موعدين نشطين من النوع نفسه في اليوم نفسه) */
    private function appointment(array $values = []): int
    {
        return DB::table('appointments')->insertGetId($values + [
            'patient_id' => $this->patient, 'appointment_type' => 'infusion', 'appointment_date' => '2026-06-15', 'status' => 'scheduled',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function revisionOf(int $appointment): string
    {
        return Appointment::findOrFail($appointment)->revision();
    }

    private function form(array $record): array
    {
        $form = Arr::except($record, ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id']);
        $form['assessment'] = $record['assessment'] ? Arr::only($record['assessment'], ['edss']) : null;
        $form['next_appointment'] = $record['next_appointment'] ? Arr::only($record['next_appointment'], ['appointment_date', 'appointment_time']) : null;

        return $form;
    }

    private function url(string $path): string
    {
        return "/api/patients/{$this->patient}/$path";
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }
}
