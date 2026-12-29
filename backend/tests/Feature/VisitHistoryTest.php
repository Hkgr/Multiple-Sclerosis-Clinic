<?php

namespace Tests\Feature;

use App\Http\Resources\VisitResource;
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

/**
 * المرحلة 4C: سجل الزيارات، والتعديل الكامل بالبصمة (revision)، والحذف وآثاره.
 * ربط الزيارة بموعدها عند التعديل في VisitAppointmentTest، والتزامن الحقيقي في RealConcurrencyTest.
 */
class VisitHistoryTest extends TestCase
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

    public function test_the_list_is_newest_first_with_its_doctor_and_the_visit_edss(): void
    {
        $this->store(['visit_date' => '2026-05-01', 'assessment' => ['edss' => 0]]);
        $this->store(['visit_date' => '2026-06-10']);
        $this->store(['visit_date' => '2026-06-10', 'visit_type' => 'urgent', 'assessment' => ['edss' => 3.5]]);
        $this->store(['visit_date' => '2026-06-01'], $this->patient());

        $list = $this->getJson("/api/patients/$this->patient/visits")->assertOk()->json('data');
        $this->assertSame([['2026-06-10', 'urgent', 3.5], ['2026-06-10', 'follow_up', null], ['2026-05-01', 'follow_up', 0]],
            array_map(fn ($row) => [$row['visit_date'], $row['visit_type'], $row['edss']], $list), 'newest first, the later of one day first, zero kept');
        $this->assertSame(auth()->id(), $list[0]['doctor_id']);
        $this->assertArrayHasKey('doctor_name', $list[0]);
    }

    public function test_another_patients_visit_cannot_be_read_edited_or_deleted(): void
    {
        $other = $this->patient();
        $visit = $this->store([], $other);
        $form = $this->formOf($visit, $other);

        $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->assertNotFound();
        $this->putJson("/api/patients/$this->patient/visits/$visit[id]", $form)->assertNotFound();
        $this->actingAsRole('admin');
        $this->deleteJson("/api/patients/$this->patient/visits/$visit[id]?revision=$form[revision]")->assertNotFound();
        $this->assertSame(1, Visit::count());
    }

    public function test_saving_a_full_visit_unchanged_or_with_new_notes_keeps_every_other_value(): void
    {
        $visit = $this->store($this->full());
        $before = $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->json('data');

        // كما فُتح تماماً: لا شيء يتغير، ولا البصمة
        $same = $this->putJson("/api/patients/$this->patient/visits/$visit[id]", $this->formOf($visit))->assertOk()->json('data');
        $this->assertSame(Arr::except($before, ['updated_at']), Arr::except($same, ['updated_at']));

        $after = $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['clinical_notes' => "سطر أول\nسطر ثانٍ معدّل"] + $this->formOf($visit))
            ->assertOk()->json('data');
        $this->assertNotSame($before['revision'], $after['revision']);
        $this->assertSame("سطر أول\nسطر ثانٍ معدّل", $after['clinical_notes']);
        $keep = fn (array $data) => Arr::except($data, ['clinical_notes', 'revision', 'updated_at']);
        $this->assertSame($keep($before), $keep($after), 'zeros, negative answers, conditional details, lists, assessment and next appointment are kept');
        $this->assertSame(0, $after['assessment']['edss']);
        $this->assertSame(['other', 'متابعة بجرعة أقل'], [$after['treatment_decision'], $after['treatment_decision_other']]);
        $this->assertSame(1, Appointment::count(), 'the next appointment is not repeated');
    }

    /** الموعد القادم كما حددته الزيارة وتغيرت حالته بعدها: ما الذي يقبله تعديل الزيارة وما الذي يرفضه */
    #[DataProvider('nextAppointments')]
    public function test_editing_a_visit_never_reopens_moves_or_repeats_its_next_appointment(string $status, ?string $sent, int $expected, ?string $error = null): void
    {
        $visit = $this->store(['next_appointment' => ['appointment_date' => '2026-07-15', 'appointment_time' => '09:30']]);
        $next = Appointment::where('source_visit_id', $visit['id'])->sole();
        DB::table('appointments')->where('id', $next->id)->update(['status' => $status]);
        $before = $next->fresh()->revision();
        $body = match ($sent) {
            'same' => ['appointment_date' => '2026-07-15', 'appointment_time' => '09:30'],
            'moved' => ['appointment_date' => '2026-07-20', 'appointment_time' => '09:30'],
            default => null,
        };

        $response = $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['clinical_notes' => 'تعديل', 'next_appointment' => $body] + $this->formOf($visit))
            ->assertStatus($expected);
        if ($error) {
            $response->assertJsonValidationErrors(['next_appointment.appointment_date' => $error]);
            $this->assertNull(Visit::find($visit['id'])->clinical_notes, 'a refused edit writes nothing');
        }
        if ($sent !== 'moved' || $status !== 'scheduled') {
            $this->assertSame($before, $next->fresh()->revision(), 'the existing next appointment is untouched');
        }
        $this->assertSame(1, Appointment::count(), 'never a second appointment');
        if ($sent === 'moved' && $status === 'scheduled') {
            $this->assertSame('2026-07-20', $next->fresh()->appointment_date->toDateString(), 'a scheduled next appointment moves with the visit');
        }
    }

    public static function nextAppointments(): array
    {
        return [
            'scheduled, sent as it is' => ['scheduled', 'same', 200],
            'scheduled, moved' => ['scheduled', 'moved', 200],
            'waiting, sent as it is' => ['waiting', 'same', 200],
            'waiting, moved' => ['waiting', 'moved', 422, 'يحضره المريض الآن'],
            'with the doctor, cleared' => ['with_doctor', null, 422, 'يحضره المريض الآن'],
            'completed, cleared' => ['completed', null, 200],
            'completed, sent as it is' => ['completed', 'same', 200],
            'missed, cleared' => ['missed', null, 200],
            'missed, sent as it is' => ['missed', 'same', 200],
            'cancelled, cleared' => ['cancelled', null, 200],
        ];
    }

    public function test_a_stale_edit_or_delete_is_refused_and_writes_nothing(): void
    {
        $visit = $this->store($this->full());
        $opened = $this->formOf($visit);
        $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['clinical_notes' => 'تعديل المحطة الأولى'] + $opened)->assertOk();
        $saved = $this->snapshot($visit['id']);

        $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['clinical_notes' => 'تعديل قديم', 'assessment' => null, 'next_appointment' => null] + $opened)
            ->assertConflict()->assertJsonPath('reason', 'visit_changed');
        $this->actingAsRole('admin');
        $this->deleteJson("/api/patients/$this->patient/visits/$visit[id]?revision=$opened[revision]")->assertConflict()->assertJsonPath('reason', 'visit_changed');
        $this->deleteJson("/api/patients/$this->patient/visits/$visit[id]")->assertUnprocessable()->assertJsonValidationErrors('revision');

        $this->assertSame($saved, $this->snapshot($visit['id']));
        $this->assertSame('تعديل المحطة الأولى', Visit::find($visit['id'])->clinical_notes);
    }

    public function test_a_next_appointment_moved_at_reception_makes_the_opened_visit_stale(): void
    {
        $visit = $this->store(['next_appointment' => ['appointment_date' => '2026-07-15', 'appointment_time' => '09:30']]);
        $opened = $this->formOf($visit);
        $next = Appointment::where('source_visit_id', $visit['id'])->sole();
        $this->putJson("/api/appointments/$next->id", [
            'appointment_type' => 'follow_up', 'appointment_date' => '2026-07-22', 'appointment_time' => '11:00', 'visit_type' => 'follow_up',
            'notes' => 'نقله الاستقبال', 'revision' => $next->revision(),
        ])->assertOk();

        // النموذج المفتوح ما زال يحمل 07-15: لا يُكتب فوق ما نقله الاستقبال
        $this->putJson("/api/patients/$this->patient/visits/$visit[id]", ['clinical_notes' => 'تعديل'] + $opened)
            ->assertConflict()->assertJsonPath('reason', 'visit_changed');
        $this->assertSame(['2026-07-22', '11:00'], [$next->fresh()->appointment_date->toDateString(), substr($next->fresh()->getRawOriginal('appointment_time'), 0, 5)]);
        $this->assertNull(Visit::find($visit['id'])->clinical_notes);
    }

    /** الحالة التي قد يحملها المورد إن قُرئت الزيارة (ربط المسار أو حفظ انتهت معاملته) ثم كُتبت قبل بناء الاستجابة */
    public function test_the_returned_visit_and_its_revision_are_one_version_even_after_a_concurrent_write(): void
    {
        $visit = $this->store($this->full());
        $loaded = Visit::with([...Visit::LISTS, 'assessment', 'appointment', 'nextAppointment', 'doctor'])->find($visit['id']);
        $before = $loaded->revision();

        DB::table('visits')->where('id', $visit['id'])->update(['clinical_notes' => 'كتابة متزامنة']);
        DB::table('visit_symptoms')->where('visit_id', $visit['id'])->where('symptom', 'pain')->update(['score' => 2]);
        DB::table('appointments')->where('source_visit_id', $visit['id'])->update(['appointment_date' => '2026-07-22']);

        $data = (new VisitResource($loaded))->resolve(request());
        $now = Visit::find($visit['id'])->revision();
        $this->assertNotSame($before, $now);
        $this->assertSame($now, $data['revision']);
        $this->assertSame(['كتابة متزامنة', 2, '2026-07-22'], [
            $data['clinical_notes'],
            collect($data['symptoms'])->firstWhere('symptom', 'pain')['score'],
            substr($data['next_appointment']['appointment_date'], 0, 10),
        ], 'the data is the version the revision names, not the one loaded before the write');
        $this->assertSame($now, $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->json('data.revision'));
    }

    public function test_delete_removes_only_what_the_visit_owns(): void
    {
        $linked = $this->appointment(['status' => 'with_doctor']);
        $visit = $this->store(['assessment' => ['edss' => 2], 'appointment_id' => $linked, 'appointment_revision' => Appointment::find($linked)->revision(),
            'next_appointment' => ['appointment_date' => '2026-07-15']]);
        $other = $this->store(['visit_date' => '2026-06-01', 'assessment' => ['edss' => 1], 'next_appointment' => ['appointment_date' => '2026-08-01']]);
        $independent = $this->postJson("/api/patients/$this->patient/assessments", ['assessment_date' => '2026-06-02', 'context' => 'other', 'edss' => 1.5])
            ->assertCreated()->json('data.id');
        $infusion = $this->appointment(['appointment_type' => 'infusion', 'appointment_date' => '2026-07-15']);
        $untouched = fn () => [
            NeuroAssessment::where('visit_id', $other['id'])->sole()->only(['id', 'edss']),
            NeuroAssessment::find($independent)->only(['id', 'edss']),
            Appointment::where('source_visit_id', $other['id'])->sole()->revision(),
            Appointment::find($infusion)->revision(),
        ];
        $before = $untouched();

        $this->deleteVisit($visit)->assertNoContent();

        $this->assertSoftDeleted('visits', ['id' => $visit['id']]);
        $this->assertSame(0, NeuroAssessment::where('visit_id', $visit['id'])->count(), 'its own assessment is removed');
        $this->assertSame(['scheduled', null], array_values(Appointment::find($linked)->only(['status', 'visit_id'])), 'the appointment it completed is open again');
        $this->assertSame('cancelled', Appointment::where('source_visit_id', $visit['id'])->sole()->status, 'its open next appointment is cancelled');
        $this->assertSame($before, $untouched(), 'other visits, independent assessments and infusions are untouched');
        $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->assertNotFound();
    }

    #[DataProvider('finishedNext')]
    public function test_delete_leaves_a_next_appointment_that_already_happened(string $status): void
    {
        $visit = $this->store(['next_appointment' => ['appointment_date' => '2026-07-15']]);
        $next = Appointment::where('source_visit_id', $visit['id'])->sole();
        DB::table('appointments')->where('id', $next->id)->update(['status' => $status]);
        $before = $next->fresh()->revision();

        $this->deleteVisit($visit)->assertNoContent();
        $this->assertSame($before, $next->fresh()->revision());
    }

    public static function finishedNext(): array
    {
        return ['completed' => ['completed'], 'missed' => ['missed']];
    }

    /** المريض حاضر الآن لموعد المتابعة الذي حددته الزيارة: الحذف كله مرفوض، ولا يتغير الموعد ولا الزيارة ولا التقييم */
    #[DataProvider('attendedNext')]
    public function test_delete_is_refused_while_the_patient_attends_its_next_appointment(string $status): void
    {
        $visit = $this->store(['assessment' => ['edss' => 2], 'next_appointment' => ['appointment_date' => '2026-07-15']]);
        DB::table('appointments')->where('source_visit_id', $visit['id'])->update(['status' => $status]);
        $snapshot = $this->snapshot($visit['id']);

        $this->deleteVisit($visit)->assertConflict()
            ->assertJsonPath('reason', 'next_appointment_in_progress')
            ->assertJsonPath('message', fn (string $message) => str_contains($message, 'المريض حاضر الآن'));
        $this->assertSame($snapshot, $this->snapshot($visit['id']), 'nothing was deleted or cancelled');
        $this->assertNotSoftDeleted('visits', ['id' => $visit['id']]);
    }

    public static function attendedNext(): array
    {
        return ['waiting' => ['waiting'], 'with doctor' => ['with_doctor']];
    }

    public function test_delete_that_would_reopen_a_second_active_appointment_is_refused_whole(): void
    {
        $linked = $this->appointment(['status' => 'with_doctor']);
        $visit = $this->store(['assessment' => ['edss' => 2], 'appointment_id' => $linked, 'appointment_revision' => Appointment::find($linked)->revision(),
            'next_appointment' => ['appointment_date' => '2026-07-15']]);
        // بعد اكتمال موعد اليوم حجز الاستقبال للمريض موعد متابعة آخر في اليوم نفسه
        $this->appointment(['appointment_time' => '13:00']);
        $snapshot = $this->snapshot($visit['id']);

        $this->deleteVisit($visit)->assertConflict()->assertJsonPath('reason', 'appointment_reopen_conflict');
        $this->assertSame($snapshot, $this->snapshot($visit['id']), 'nothing was deleted, cancelled or reopened');
        $this->assertNotSoftDeleted('visits', ['id' => $visit['id']]);
    }

    public function test_read_edit_and_delete_follow_the_server_permissions(): void
    {
        $visit = $this->store();
        $form = $this->formOf($visit);
        $url = "/api/patients/$this->patient/visits/$visit[id]";

        $this->actingAsRole('researcher');
        $this->getJson("/api/patients/$this->patient/visits")->assertForbidden();
        $this->getJson($url)->assertForbidden();

        $this->actingAsRole('nurse');
        $this->getJson("/api/patients/$this->patient/visits")->assertOk();
        $this->getJson($url)->assertOk();
        $this->putJson($url, $form)->assertForbidden();
        $this->deleteJson("$url?revision=$form[revision]")->assertForbidden();

        $this->actingAsRole('doctor');
        $this->putJson($url, ['clinical_notes' => 'طبيب'] + $form)->assertOk();
        $this->deleteJson("$url?revision=$form[revision]")->assertForbidden();

        $this->actingAsRole('admin');
        $this->deleteVisit($visit)->assertNoContent();
    }

    /* ───────────── أدوات ───────────── */

    private function store(array $values = [], ?int $patient = null): array
    {
        $patient ??= $this->patient;

        return $this->postJson("/api/patients/$patient/visits", $values + $this->minimal())->assertCreated()->json('data');
    }

    /** ما يرسله نموذج التعديل: الزيارة كما أعادها الخادم الآن، دون حقول العرض */
    private function formOf(array $visit, ?int $patient = null): array
    {
        $patient ??= $this->patient;
        $data = $this->getJson("/api/patients/$patient/visits/$visit[id]")->assertOk()->json('data');
        $form = Arr::except($data, ['id', 'doctor_name', 'created_at', 'updated_at', 'appointment']);
        $form['assessment'] = $data['assessment'] ? Arr::except($data['assessment'], ['id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']) : null;
        $form['next_appointment'] = $data['next_appointment'] ? Arr::only($data['next_appointment'], ['appointment_date', 'appointment_time']) : null;
        if ($form['next_appointment']) {
            $form['next_appointment']['appointment_time'] = $form['next_appointment']['appointment_time'] ? substr($form['next_appointment']['appointment_time'], 0, 5) : null;
        }

        return $form;
    }

    private function deleteVisit(array $visit)
    {
        $this->actingAsRole('admin');
        $revision = $this->getJson("/api/patients/$this->patient/visits/$visit[id]")->json('data.revision');

        return $this->deleteJson("/api/patients/$this->patient/visits/$visit[id]?revision=$revision");
    }

    /** كل ما قد تكتبه عملية على الزيارة: صفها وتقييمها ومواعيدها */
    private function snapshot(int $visit): array
    {
        return [
            (array) DB::table('visits')->find($visit),
            DB::table('neuro_assessments')->where('visit_id', $visit)->get()->map(fn ($row) => (array) $row)->all(),
            DB::table('appointments')->orderBy('id')->get()->map(fn ($row) => (array) $row)->all(),
            DB::table('visit_symptoms')->where('visit_id', $visit)->orderBy('symptom')->get()->map(fn ($row) => (array) $row)->all(),
        ];
    }

    private function minimal(): array
    {
        return ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => '2026-06-15', 'visit_type' => 'follow_up', 'appointment_id' => null];
    }

    /** زيارة كاملة: أصفار، وإجابة «لا»، وتفاصيل شرطية، وقوائم بتفاصيلها، وتقييم وموعد قادم */
    private function full(): array
    {
        return [
            'weight_kg' => 61.5, 'adherence' => 'good', 'employment_status' => 'employed', 'smoking_status' => 'never',
            'most_bothersome_symptom' => 'التعب', 'disease_status' => 'stable',
            'treatment_decision' => 'other', 'treatment_decision_other' => 'متابعة بجرعة أقل', 'clinical_notes' => 'سطر أول',
            'answers' => [['question' => 'new_mri', 'answer' => 'no', 'notes' => 'لا رنين'], ['question' => 'relapse_since_last', 'answer' => 'unknown']],
            'symptoms' => [['symptom' => 'fatigue', 'score' => 0], ['symptom' => 'pain', 'score' => 3]],
            'orders' => [['order_type' => 'mri', 'details' => 'دماغ']],
            'referrals' => [['specialty' => 'urology', 'details' => null]],
            'assessment' => ['edss' => 0, 'fs_pyramidal' => 0, 'fs_visual' => 1, 't25fw_steps' => 12, 't25fw_trial1_sec' => 6.2, 'rapd' => false, 'notes' => 'ملاحظة تقييم'],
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

    private function appointment(array $values = []): int
    {
        return DB::table('appointments')->insertGetId($values + [
            'patient_id' => $this->patient, 'appointment_type' => 'follow_up', 'appointment_date' => '2026-06-15', 'status' => 'scheduled',
        ]);
    }

    private function actingAsRole(string $role): void
    {
        $this->actingAs(User::factory()->create(['role_id' => Role::where('code', $role)->value('id')])->fresh());
    }
}
