<?php

namespace Tests\Feature;

use App\Models\Appointment;
use App\Models\Role;
use App\Models\User;
use App\Support\Clinic;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabaseState;
use Illuminate\Process\Pool;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * تزامن حقيقي، لا محاكاة: عدة عمليات PHP منفصلة (tests/Concurrency/request-worker.php)،
 * لكل منها اتصالها الخاص بقاعدة MariaDB/MySQL معزولة، تبدأ طلباتها في اللحظة نفسها.
 *
 * البيانات هنا يجب أن تكون محفوظة فعلاً لتراها العمليات الأخرى، فلا تُستخدم معاملة RefreshDatabase.
 * لذلك تُفرَّغ الجداول قبل كل اختبار وبعده، فتبقى القاعدة كما تتركها migrate:fresh لبقية الاختبارات.
 *
 * اختبارات «التزامن» في PatientRegistrationTest تحاكي حالة القاعدة المتعارضة في عملية واحدة،
 * وتبقى لأنها تثبّت كل فرع بعينه. هذه تثبت أن الفروع تعمل تحت تنافس حقيقي.
 */
class RealConcurrencyTest extends TestCase
{
    private const WORKERS = 6;

    /** أقصى انتظار لإقلاع كل العمليات عند الحاجز (ثانية). البطء يؤخر السباق فقط */
    private const READY_TIMEOUT = 120;

    private string $workDir;

    private User $doctor;

    protected function setUp(): void
    {
        parent::setUp();

        $connection = DB::connection();
        if (! in_array($connection->getDriverName(), ['mysql', 'mariadb'], true)) {
            $this->markTestSkipped('Real concurrency needs MySQL/MariaDB with separate connections.');
        }
        if (! str_ends_with($connection->getDatabaseName(), '_test')) {
            $this->fail('Refusing to commit test data outside a *_test database.');
        }

        if (! RefreshDatabaseState::$migrated) {
            $this->artisan('migrate:fresh');
            RefreshDatabaseState::$migrated = true;
        }

        $this->truncateTables();
        $this->seed(ReferenceDataSeeder::class);
        $this->doctor = User::factory()->create(['role_id' => Role::where('code', 'doctor')->value('id')])->fresh();
        $this->workDir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'ms-concurrency-'.Str::random(10);
        File::ensureDirectoryExists($this->workDir.'/disk');
    }

    protected function tearDown(): void
    {
        if (isset($this->workDir)) {
            $this->truncateTables();
            File::deleteDirectory($this->workDir);
        }

        parent::tearDown();
    }

    public function test_same_national_id_with_different_attempt_keys_keeps_exactly_one_patient(): void
    {
        $results = $this->race(fn () => ['uri' => '/api/patients', 'body' => $this->patient('100200300'), 'key' => (string) Str::uuid()]);

        $this->assertSame([201 => 1, 422 => self::WORKERS - 1], $this->statusCounts($results));
        foreach ($results as $result) {
            if ($result['status'] === 422) {
                $this->assertArrayHasKey('national_id', $result['body']['errors'], 'a losing request is told the national ID is taken');
            }
        }
        $this->assertSame(1, DB::table('patients')->where('national_id', '100200300')->count());
        $this->assertSame(1, DB::table('idempotency_keys')->count(), 'refused requests leave no attempt key behind');
        $this->assertSame(1, DB::table('diagnoses')->count());
    }

    public function test_same_national_id_with_the_same_attempt_key_returns_one_patient_to_every_retry(): void
    {
        $key = (string) Str::uuid();
        $results = $this->race(fn () => ['uri' => '/api/patients', 'body' => $this->patient('400500600'), 'key' => $key]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'every retry of the same submission succeeds');
        $this->assertCount(1, array_unique(array_map(fn ($r) => $r['body']['data']['id'], $results)), 'all retries get the same patient');
        $this->assertSame(self::WORKERS - 1, count(array_filter($results, fn ($r) => $r['replayed'])));
        $this->assertSame(1, DB::table('patients')->count());
        $this->assertSame(1, DB::table('diagnoses')->count());
        $this->assertSame(1, DB::table('idempotency_keys')->count());
    }

    public function test_a_slow_starting_worker_delays_the_race_instead_of_failing_it(): void
    {
        // كان السبب في فشل متقطع: لحظة بدء ثابتة تسبق إقلاع عملية بطيئة. الحاجز الآن ينتظر آخر عملية
        $key = (string) Str::uuid();
        $results = $this->race(fn (int $worker) => [
            'uri' => '/api/patients',
            'body' => $this->patient('300400500'),
            'key' => $key,
            'boot_delay' => $worker === 1 ? 2.0 : 0,
        ], workers: 3);

        $readyAt = array_column($results, 'ready_at');
        $this->assertGreaterThan(1.9, $readyAt[0] - max(array_slice($readyAt, 1)), 'the first worker really was late');
        $this->assertGreaterThan($readyAt[0], $results[1]['start_at'], 'the others waited for it');
        $this->assertSame([201 => 3], $this->statusCounts($results));
        $this->assertSame(1, DB::table('patients')->count());
    }

    public function test_retries_arriving_before_during_and_after_the_first_commit_all_get_the_same_patient(): void
    {
        // 10 عمليات بفاصل 80 م.ث: بعضها يصل قبل أن ينتهي الطلب الذي حفظ المريض، وبعضها بعده
        $key = (string) Str::uuid();
        $results = $this->race(fn () => ['uri' => '/api/patients', 'body' => $this->patient('700800900'), 'key' => $key], workers: 10, staggerMs: 80);

        $this->assertSame([201 => 10], $this->statusCounts($results), 'no retry is told its own national ID is taken');
        $creators = array_values(array_filter($results, fn ($r) => ! $r['replayed']));
        $this->assertCount(1, $creators, 'exactly one request created the patient');
        $committed = $creators[0]['ended'];
        $retries = array_filter($results, fn ($r) => $r['replayed']);
        $this->assertNotEmpty(array_filter($retries, fn ($r) => $r['started'] < $committed), 'some retries started before the creating request finished');
        $this->assertNotEmpty(array_filter($retries, fn ($r) => $r['started'] > $committed), 'some retries started after it finished');
        $this->assertCount(1, array_unique(array_map(fn ($r) => $r['body']['data']['id'], $results)));
        $this->assertSame(1, DB::table('patients')->count());
        $this->assertSame(1, DB::table('idempotency_keys')->count());
    }

    public function test_concurrent_baseline_assessment_retries_save_one_assessment(): void
    {
        $patientId = $this->registerPatient(['research_consent' => false]);
        $key = (string) Str::uuid();
        $body = ['context' => 'baseline', 'assessment_date' => now('Asia/Damascus')->toDateString(), 'edss' => 2.5, 't25fw_unable' => true];

        $results = $this->race(fn () => ['uri' => "/api/patients/$patientId/assessments", 'body' => $body, 'key' => $key]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results));
        $this->assertCount(1, array_unique(array_map(fn ($r) => $r['body']['data']['id'], $results)));
        $this->assertSame(1, DB::table('neuro_assessments')->where('patient_id', $patientId)->count());
        $this->assertSame(1, DB::table('patients')->count(), 'the patient is never registered again');
    }

    public function test_concurrent_attachment_retries_keep_one_record_and_no_orphaned_files(): void
    {
        $patientId = $this->registerPatient(['research_consent' => true, 'consent_date' => now('Asia/Damascus')->toDateString()]);
        $pdf = $this->workDir.'/consent.pdf';
        File::put($pdf, "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n");
        $key = (string) Str::uuid();

        $results = $this->race(fn () => [
            'uri' => "/api/patients/$patientId/attachments",
            'body' => ['category' => 'research_consent'],
            'key' => $key,
            'file' => ['path' => $pdf, 'name' => 'consent.pdf', 'mime' => 'application/pdf'],
        ]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results));
        $this->assertCount(1, array_unique(array_map(fn ($r) => $r['body']['data']['id'], $results)));
        $this->assertSame(1, DB::table('attachments')->count());

        // كل عامل خزّن ملفه قبل أن يعرف أنه خاسر؛ الخاسرون يحذفون ملفاتهم
        $files = File::allFiles($this->workDir.'/disk');
        $this->assertCount(1, $files, 'exactly one file remains on disk');
        $this->assertSame(
            str_replace('\\', '/', DB::table('attachments')->value('file_path')),
            str_replace('\\', '/', $files[0]->getRelativePathname()),
        );
    }

    public function test_concurrent_uploads_of_different_files_each_keep_their_own_file(): void
    {
        $patientId = $this->registerPatient(['research_consent' => true]);

        $results = $this->race(function (int $worker) use ($patientId) {
            $pdf = $this->workDir."/scan-$worker.pdf";
            File::put($pdf, "%PDF-1.4\n% worker $worker\n%%EOF\n");

            return [
                'uri' => "/api/patients/$patientId/attachments",
                'body' => ['category' => 'mri'],
                'key' => (string) Str::uuid(),
                'file' => ['path' => $pdf, 'name' => "scan-$worker.pdf", 'mime' => 'application/pdf'],
            ];
        });

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results));
        $this->assertSame(self::WORKERS, DB::table('attachments')->where('patient_id', $patientId)->count());
        $stored = DB::table('attachments')->pluck('file_path')->map(fn ($path) => str_replace('\\', '/', $path))->sort()->values()->all();
        $onDisk = collect(File::allFiles($this->workDir.'/disk'))->map(fn ($file) => str_replace('\\', '/', $file->getRelativePathname()))->sort()->values()->all();
        $this->assertSame($stored, $onDisk, 'every record has its file and no file lacks a record');
    }

    public function test_concurrent_new_diagnoses_keep_every_one_in_history_and_exactly_one_current(): void
    {
        $patient = $this->registerPatient(['diagnosis' => ['diagnosis' => 'cis']]);
        $results = $this->race(fn (int $worker) => [
            'uri' => "/api/patients/$patient/diagnoses",
            'body' => ['diagnosis' => 'ms', 'phenotype' => 'rrms', 'notes' => "تشخيص متزامن $worker"],
            'key' => (string) Str::uuid(),
        ]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'each legitimate new diagnosis is recorded');
        $this->assertSame(self::WORKERS + 1, DB::table('diagnoses')->where('patient_id', $patient)->count(), 'no diagnosis is overwritten');
        $this->assertSame(1, DB::table('diagnoses')->where('patient_id', $patient)->where('is_current', true)->count());
        $this->assertSame('cis', DB::table('diagnoses')->where('patient_id', $patient)->orderBy('id')->value('diagnosis'), 'the first diagnosis stays in the history');
    }

    public function test_simultaneous_corrections_of_one_diagnosis_save_exactly_one_and_refuse_the_rest(): void
    {
        $patient = $this->registerPatient(['diagnosis' => ['diagnosis' => 'ms', 'phenotype' => 'rrms', 'notes' => 'أصل اصطناعي']]);
        $opened = $this->diagnosisAsOpened($patient);
        $results = $this->race(fn (int $worker) => [
            'method' => 'PUT',
            'uri' => "/api/patients/$patient/diagnoses/$opened[id]",
            'body' => ['notes' => "تصحيح متزامن $worker"] + $opened,
        ]);

        $this->assertSame([200 => 1, 409 => self::WORKERS - 1], $this->statusCounts($results), 'one correction wins, the others are refused');
        $winner = collect($results)->firstWhere('status', 200)['body']['data']['diagnoses'][0]['notes'];
        $this->assertSame($winner, DB::table('diagnoses')->where('id', $opened['id'])->value('notes'), 'nothing overwrote the saved correction');
        foreach (collect($results)->where('status', 409) as $refused) {
            $this->assertSame('diagnosis_changed', $refused['body']['reason']);
        }
        $this->assertSame(1, DB::table('diagnoses')->where('patient_id', $patient)->count());
    }

    public function test_simultaneous_new_diagnoses_and_corrections_keep_every_diagnosis_and_one_current(): void
    {
        $patient = $this->registerPatient(['diagnosis' => ['diagnosis' => 'cis', 'notes' => 'أصل اصطناعي']]);
        $opened = $this->diagnosisAsOpened($patient);
        // العمال الفرديون يسجّلون تشخيصاً جديداً، والزوجيون يصحّحون النسخة التي فُتحت
        $results = $this->race(fn (int $worker) => $worker % 2 === 1
            ? ['uri' => "/api/patients/$patient/diagnoses", 'body' => ['diagnosis' => 'ms', 'notes' => "جديد $worker"], 'key' => (string) Str::uuid()]
            : ['method' => 'PUT', 'uri' => "/api/patients/$patient/diagnoses/$opened[id]", 'body' => ['notes' => "تصحيح $worker"] + $opened]);

        $created = collect($results)->filter(fn ($result, $index) => $index % 2 === 0);
        $corrections = collect($results)->filter(fn ($result, $index) => $index % 2 === 1);
        $this->assertSame([201], $created->pluck('status')->unique()->values()->all(), 'every legitimate new diagnosis is recorded');
        $this->assertEmpty(array_diff($corrections->pluck('status')->unique()->all(), [200, 409]));
        $this->assertLessThanOrEqual(1, $corrections->where('status', 200)->count(), 'at most one correction of the opened version');

        $this->assertSame(1 + $created->count(), DB::table('diagnoses')->where('patient_id', $patient)->count(), 'no diagnosis was lost or overwritten');
        $this->assertSame(1, DB::table('diagnoses')->where('patient_id', $patient)->where('is_current', true)->count(), 'exactly one current diagnosis');
        $this->assertFalse((bool) DB::table('diagnoses')->where('id', $opened['id'])->value('is_current'), 'the corrected diagnosis never became current again');
        $this->assertSame('cis', DB::table('diagnoses')->where('id', $opened['id'])->value('diagnosis'));
        // التشخيص الذي فُتح: إما كما كان، أو بتصحيح الفائز وحده
        // (نتيجة العامل N في الموضع N-1)
        $winner = $corrections->filter(fn ($result) => $result['status'] === 200)->keys()->first();
        $this->assertSame($winner === null ? 'أصل اصطناعي' : 'تصحيح '.($winner + 1), DB::table('diagnoses')->where('id', $opened['id'])->value('notes'));
    }

    public function test_simultaneous_bookings_of_one_patient_day_and_type_keep_exactly_one_active_appointment(): void
    {
        $patient = $this->registerPatient([]);
        $day = Clinic::today()->addDays(3)->toDateString();
        $results = $this->race(fn (int $worker) => [
            'uri' => '/api/appointments',
            'body' => ['patient_id' => $patient, 'appointment_type' => 'follow_up', 'appointment_date' => $day, 'notes' => "حجز متزامن $worker"],
        ]);

        $this->assertSame([201 => 1, 422 => self::WORKERS - 1], $this->statusCounts($results), 'one booking wins, the others are refused as duplicates');
        foreach (collect($results)->where('status', 422) as $refused) {
            $this->assertArrayHasKey('appointment_date', $refused['body']['errors']);
        }
        $this->assertSame(1, DB::table('appointments')->where('patient_id', $patient)->count());
    }

    public function test_simultaneous_reactivation_of_cancelled_appointments_of_one_day_keeps_one_active(): void
    {
        $patient = $this->registerPatient([]);
        $today = Clinic::today()->toDateString();
        $ids = array_map(fn () => DB::table('appointments')->insertGetId([
            'patient_id' => $patient, 'appointment_type' => 'follow_up', 'appointment_date' => $today, 'status' => 'cancelled',
            'created_at' => now(), 'updated_at' => now(),
        ]), range(1, self::WORKERS));

        $results = $this->race(fn (int $worker) => ['method' => 'PUT', 'uri' => '/api/appointments/'.$ids[$worker - 1].'/status', 'body' => ['status' => 'waiting', 'revision' => Appointment::find($ids[$worker - 1])->revision()]]);

        $this->assertSame([200 => 1, 422 => self::WORKERS - 1], $this->statusCounts($results), 'one attendance is registered, the others would duplicate it');
        $this->assertSame(1, DB::table('appointments')->where('patient_id', $patient)->whereIn('status', Appointment::ACTIVE)->count());
    }

    public function test_status_changes_racing_a_visit_never_reopen_the_completed_appointment(): void
    {
        $patient = $this->registerPatient([]);
        $today = Clinic::today()->toDateString();
        $appointment = DB::table('appointments')->insertGetId([
            'patient_id' => $patient, 'appointment_type' => 'follow_up', 'appointment_date' => $today, 'status' => 'waiting',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        // العامل الأول يحفظ زيارة اليوم (فيكتمل الموعد)، والبقية يغيّرون حالة الموعد نفسه في اللحظة نفسها،
        // كلهم من النسخة نفسها التي رأوها قبل السباق
        $revision = Appointment::find($appointment)->revision();
        $results = $this->race(fn (int $worker) => $worker === 1
            ? ['uri' => "/api/patients/$patient/visits", 'body' => ['hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => $today, 'visit_type' => 'follow_up']]
            : ['method' => 'PUT', 'uri' => "/api/appointments/$appointment/status", 'body' => ['status' => $worker % 2 === 0 ? 'with_doctor' : 'waiting', 'revision' => $revision]]);

        $this->assertSame(201, $results[0]['status']);
        $statuses = array_slice($results, 1);
        $this->assertEmpty(array_diff(array_column($statuses, 'status'), [200, 409]));
        // «في الانتظار» لا يغيّر شيئاً (الموعد في الانتظار أصلاً) فتبقى البصمة. التغيير الفعلي (إلى الطبيب) يمر مرة واحدة على الأكثر
        $changed = array_filter($statuses, fn ($result, $index) => $result['status'] === 200 && ($index + 2) % 2 === 0, ARRAY_FILTER_USE_BOTH);
        $this->assertLessThanOrEqual(1, count($changed), 'at most one real change from the same revision');
        $row = DB::table('appointments')->find($appointment);
        $this->assertSame($results[0]['body']['data']['id'], $row->visit_id);
        $this->assertSame('completed', $row->status, 'a status change that lost the race did not overwrite the completion');
    }

    public function test_simultaneous_writes_from_one_stale_revision_let_exactly_one_through(): void
    {
        $patient = $this->registerPatient([]);
        $day = Clinic::today()->addDays(5)->toDateString();
        $opened = $this->actingAs($this->doctor)->postJson('/api/appointments', ['patient_id' => $patient, 'appointment_type' => 'follow_up', 'appointment_date' => $day])
            ->assertCreated()->json('data');

        // ست محطات فتحت الموعد نفسه: نصفها يعدّل الملاحظة، ونصفها يلغيه
        $results = $this->race(fn (int $worker) => $worker % 2 === 0
            ? ['method' => 'PUT', 'uri' => "/api/appointments/$opened[id]", 'body' => [
                'appointment_type' => 'follow_up', 'appointment_date' => $day, 'appointment_time' => null, 'visit_type' => null,
                'notes' => "تعديل $worker", 'revision' => $opened['revision'],
            ]]
            : ['method' => 'PUT', 'uri' => "/api/appointments/$opened[id]/status", 'body' => ['status' => 'cancelled', 'revision' => $opened['revision']]]);

        $this->assertSame([200 => 1, 409 => self::WORKERS - 1], $this->statusCounts($results), 'one write wins, the others see a changed appointment');
        foreach (collect($results)->where('status', 409) as $refused) {
            $this->assertSame('appointment_changed', $refused['body']['reason']);
        }
        $winner = collect($results)->search(fn ($result) => $result['status'] === 200) + 1;
        $row = DB::table('appointments')->find($opened['id']);
        $this->assertSame($winner % 2 === 0 ? ["تعديل $winner", 'scheduled'] : [null, 'cancelled'], [$row->notes, $row->status], 'the saved state is exactly the winner\'s');
    }

    public function test_one_booking_attempt_sent_several_times_at_once_creates_one_appointment(): void
    {
        $patient = $this->registerPatient([]);
        $day = Clinic::today()->addDays(4)->toDateString();
        $key = 'appointment-attempt-'.Str::random(12);
        $results = $this->race(fn () => [
            'uri' => '/api/appointments', 'key' => $key,
            'body' => ['patient_id' => $patient, 'appointment_type' => 'infusion', 'appointment_date' => $day, 'notes' => 'محاولة واحدة'],
        ]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'every copy of the attempt gets the saved appointment');
        $this->assertCount(1, array_unique(array_map(fn ($result) => $result['body']['data']['id'], $results)));
        $this->assertSame(self::WORKERS - 1, count(array_filter(array_column($results, 'replayed'))));
        $this->assertSame(1, DB::table('appointments')->where('patient_id', $patient)->count());
    }

    public function test_simultaneous_visits_for_one_appointment_save_one_visit_one_assessment_and_one_next_appointment(): void
    {
        [$patient, $appointment, $body] = $this->visitForAppointment();
        // ست محطات تحفظ زيارة الموعد نفسه معاً، كل منها بمحاولة مستقلة
        $results = $this->race(fn (int $worker) => [
            'uri' => "/api/patients/$patient/visits", 'key' => 'visit-attempt-'.Str::random(12), 'body' => ['clinical_notes' => "زيارة $worker"] + $body,
        ]);

        $this->assertSame([201 => 1, 422 => self::WORKERS - 1], $this->statusCounts($results), 'one visit wins, the others are refused as duplicates');
        foreach (collect($results)->where('status', 422) as $refused) {
            $this->assertArrayHasKey('visit_date', $refused['body']['errors']);
        }
        $this->assertVisitSavedOnce($patient, $appointment, collect($results)->firstWhere('status', 201)['body']['data']['id']);
        $this->assertSame(1, DB::table('idempotency_keys')->count(), 'refused attempts leave no key behind');
    }

    public function test_one_visit_attempt_sent_several_times_at_once_returns_the_same_visit(): void
    {
        [$patient, $appointment, $body] = $this->visitForAppointment();
        $key = 'visit-attempt-'.Str::random(12);
        $results = $this->race(fn () => ['uri' => "/api/patients/$patient/visits", 'key' => $key, 'body' => $body]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'every copy of the attempt gets the saved visit');
        $ids = array_unique(array_map(fn ($result) => $result['body']['data']['id'], $results));
        $this->assertCount(1, $ids);
        $this->assertSame(self::WORKERS - 1, count(array_filter(array_column($results, 'replayed'))));
        $this->assertVisitSavedOnce($patient, $appointment, $ids[0]);
    }

    public function test_simultaneous_edits_and_deletes_of_one_opened_visit_let_exactly_one_through(): void
    {
        [$patient, $appointment, $body] = $this->visitForAppointment();
        $visit = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/visits", $body)->assertCreated()->json('data');
        $admin = User::factory()->create(['role_id' => Role::where('code', 'admin')->value('id')])->fresh();
        $form = Arr::except($visit, ['id', 'doctor_name', 'created_at', 'updated_at', 'appointment']);
        $form['assessment'] = Arr::except($visit['assessment'], ['id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']);
        $form['next_appointment'] = Arr::only($visit['next_appointment'], ['appointment_date']);

        // ست محطات فتحت الزيارة نفسها بالبصمة نفسها: نصفها يعدّل الملاحظات، ونصفها يحذفها
        $results = $this->race(fn (int $worker) => ['user_id' => $admin->id] + ($worker % 2 === 0
            ? ['method' => 'PUT', 'uri' => "/api/patients/$patient/visits/$visit[id]", 'body' => ['clinical_notes' => "تعديل $worker"] + $form]
            : ['method' => 'DELETE', 'uri' => "/api/patients/$patient/visits/$visit[id]", 'body' => ['revision' => $visit['revision']]]));

        $won = collect($results)->filter(fn ($result) => in_array($result['status'], [200, 204], true));
        $this->assertCount(1, $won, 'one write wins: '.json_encode($this->statusCounts($results)));
        foreach (collect($results)->reject(fn ($result) => in_array($result['status'], [200, 204], true)) as $refused) {
            // بعد الفائز: الزيارة تغيّرت (409) أو حُذفت (404)، ولا شيء آخر
            $this->assertContains($refused['status'], [404, 409]);
        }
        $row = DB::table('visits')->find($visit['id']);
        $linked = DB::table('appointments')->find($appointment);
        if ($won->first()['status'] === 204) {
            $this->assertNotNull($row->deleted_at);
            $this->assertNull($row->clinical_notes, 'no edit landed before or after the delete');
            $this->assertSame([null, 'scheduled'], [$linked->visit_id, $linked->status]);
            $this->assertSame(0, DB::table('neuro_assessments')->where('visit_id', $visit['id'])->whereNull('deleted_at')->count());
        } else {
            $this->assertNull($row->deleted_at);
            $this->assertMatchesRegularExpression('/^تعديل \\d$/u', $row->clinical_notes);
            $this->assertSame([$visit['id'], 'completed'], [$linked->visit_id, $linked->status]);
        }
        $this->assertSame(1, DB::table('appointments')->where('source_visit_id', $visit['id'])->count(), 'one next appointment, never repeated');
    }

    public function test_the_same_current_treatment_from_several_stations_is_saved_once(): void
    {
        $patient = $this->registerPatient([]);
        $body = ['medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true];
        $results = $this->race(fn () => ['uri' => "/api/patients/$patient/treatments", 'body' => $body, 'key' => (string) Str::uuid()]);

        $this->assertSame([201 => 1, 422 => self::WORKERS - 1], $this->statusCounts($results));
        $this->assertSame(1, DB::table('treatments')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('idempotency_keys')->count(), 'refused attempts leave no key behind');
    }

    public function test_one_treatment_attempt_sent_several_times_at_once_returns_the_same_treatment(): void
    {
        $patient = $this->registerPatient([]);
        $body = ['medication_id' => DB::table('medications')->where('name_en', 'Rituximab')->value('id'), 'is_current' => true, 'rituximab' => ['target_disease' => 'ms']];
        $key = 'treatment-attempt-'.Str::random(12);
        $results = $this->race(fn () => ['uri' => "/api/patients/$patient/treatments", 'key' => $key, 'body' => $body]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'every copy of the attempt gets the saved treatment');
        $this->assertCount(1, array_unique(array_map(fn ($result) => $result['body']['data']['id'], $results)));
        $this->assertSame([1, 1], [DB::table('treatments')->where('patient_id', $patient)->count(), DB::table('rituximab_profiles')->count()]);
    }

    public function test_simultaneous_edits_stops_and_deletes_of_one_opened_treatment_let_exactly_one_through(): void
    {
        $patient = $this->registerPatient([]);
        $treatment = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/treatments", [
            'medication_id' => DB::table('medications')->where('name_en', 'Fingolimod')->value('id'), 'is_current' => true, 'start_date' => '2025-01-01',
        ])->assertCreated()->json('data');
        $admin = User::factory()->create(['role_id' => Role::where('code', 'admin')->value('id')])->fresh();
        $form = Arr::except($treatment, ['id', 'medication_name', 'infusions_count', 'medication_locked', 'created_at', 'updated_at']);
        $today = Clinic::today()->toDateString();

        // ست محطات فتحت العلاج نفسه: اثنتان تعدّلان، واثنتان توقفانه، واثنتان تحذفانه
        $results = $this->race(fn (int $worker) => ['user_id' => $admin->id] + match ($worker % 3) {
            0 => ['method' => 'PUT', 'uri' => "/api/patients/$patient/treatments/$treatment[id]", 'body' => ['notes' => "تعديل $worker"] + $form],
            1 => ['method' => 'PUT', 'uri' => "/api/patients/$patient/treatments/$treatment[id]", 'body' => ['is_current' => false, 'stop_date' => $today, 'stop_reason' => 'side_effect'] + $form],
            default => ['method' => 'DELETE', 'uri' => "/api/patients/$patient/treatments/$treatment[id]", 'body' => ['revision' => $treatment['revision']]],
        });

        $won = collect($results)->filter(fn ($result) => in_array($result['status'], [200, 204], true));
        $this->assertCount(1, $won, 'one write wins: '.json_encode($this->statusCounts($results)));
        foreach (collect($results)->reject(fn ($result) => in_array($result['status'], [200, 204], true)) as $refused) {
            $this->assertContains($refused['status'], [404, 409]);
        }
        $row = DB::table('treatments')->find($treatment['id']);
        $this->assertSame(1, DB::table('treatments')->where('patient_id', $patient)->count(), 'no duplicate record');
        if ($won->first()['status'] === 204) {
            $this->assertNotNull($row->deleted_at);
            $this->assertSame([null, 1], [$row->notes, (int) $row->is_current], 'no edit or stop landed around the delete');
        } elseif ((int) $row->is_current === 0) {
            $this->assertSame([null, $today, null], [$row->notes, $row->stop_date, $row->deleted_at]);
        } else {
            $this->assertMatchesRegularExpression('/^تعديل \d$/u', $row->notes);
            $this->assertSame([null, null], [$row->stop_date, $row->deleted_at]);
        }
    }

    public function test_infusions_racing_a_treatment_delete_never_leave_an_infusion_on_a_deleted_treatment(): void
    {
        $patient = $this->registerPatient([]);
        $treatment = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/treatments", [
            'medication_id' => DB::table('medications')->where('name_en', 'Rituximab')->value('id'), 'is_current' => true, 'rituximab' => ['target_disease' => 'ms'],
        ])->assertCreated()->json('data');
        $admin = User::factory()->create(['role_id' => Role::where('code', 'admin')->value('id')])->fresh();
        $day = fn (int $worker) => Clinic::today()->subDays($worker)->toDateString();

        // نصف المحطات تسجّل تسريبات (في أيام مختلفة)، ونصفها تحذف العلاج بالبصمة التي فُتح عليها
        $results = $this->race(fn (int $worker) => ['user_id' => $admin->id] + ($worker % 2 === 0
            ? ['uri' => "/api/patients/$patient/infusions", 'body' => ['treatment_id' => $treatment['id'], 'infusion_date' => $day($worker)]]
            : ['method' => 'DELETE', 'uri' => "/api/patients/$patient/treatments/$treatment[id]", 'body' => ['revision' => $treatment['revision']]]));

        $deleted = DB::table('treatments')->where('id', $treatment['id'])->value('deleted_at') !== null;
        $infusions = DB::table('infusions')->where('treatment_id', $treatment['id'])->count();
        $this->assertFalse($deleted && $infusions > 0, 'a deleted treatment with infusions: '.json_encode($this->statusCounts($results)));
        $this->assertSame($deleted ? 0 : 3, $infusions, 'each infusion is either saved on the kept treatment or refused once it was deleted');
        foreach ($results as $result) {
            $this->assertContains($result['status'], [201, 204, 404, 409, 422], json_encode($result['body'], JSON_UNESCAPED_UNICODE));
        }
    }

    public function test_simultaneous_sessions_for_one_patient_day_save_exactly_one(): void
    {
        [$patient, $body] = $this->infusionForAppointment();
        // ست محطات تسجّل جلسة اليوم نفسه للموعد نفسه، كل منها بمحاولة مستقلة
        $results = $this->race(fn (int $worker) => [
            'uri' => "/api/patients/$patient/infusions", 'key' => 'infusion-attempt-'.Str::random(12), 'body' => ['notes' => "جلسة $worker"] + $body,
        ]);

        $this->assertSame(1, collect($results)->where('status', 201)->count(), 'one session wins: '.json_encode($this->statusCounts($results)));
        foreach (collect($results)->where('status', '<>', 201) as $refused) {
            $this->assertContains($refused['status'], [409, 422]);
        }
        $this->assertInfusionSavedOnce($patient, $body['appointment_id'], collect($results)->firstWhere('status', 201)['body']['data']['id']);
    }

    public function test_one_session_attempt_sent_several_times_at_once_returns_the_same_session(): void
    {
        [$patient, $body] = $this->infusionForAppointment();
        $key = 'infusion-attempt-'.Str::random(12);
        $results = $this->race(fn () => ['uri' => "/api/patients/$patient/infusions", 'key' => $key, 'body' => $body]);

        $this->assertSame([201 => self::WORKERS], $this->statusCounts($results), 'every copy of the attempt gets the saved session');
        $ids = array_unique(array_map(fn ($result) => $result['body']['data']['id'], $results));
        $this->assertCount(1, $ids);
        $this->assertInfusionSavedOnce($patient, $body['appointment_id'], $ids[0]);
    }

    public function test_simultaneous_edits_and_deletes_of_one_opened_session_let_exactly_one_through(): void
    {
        [$patient, $body] = $this->infusionForAppointment();
        $infusion = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/infusions", $body)->assertCreated()->json('data');
        $admin = User::factory()->create(['role_id' => Role::where('code', 'admin')->value('id')])->fresh();
        $form = Arr::except($infusion, ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id']);
        $form['assessment'] = Arr::except($infusion['assessment'], ['id', 'infusion_id', 'visit_id', 'relapse_id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']);
        $form['next_appointment'] = Arr::only($infusion['next_appointment'], ['appointment_date']);

        $results = $this->race(fn (int $worker) => ['user_id' => $admin->id] + ($worker % 2 === 0
            ? ['method' => 'PUT', 'uri' => "/api/patients/$patient/infusions/$infusion[id]", 'body' => ['notes' => "تعديل $worker"] + $form]
            : ['method' => 'DELETE', 'uri' => "/api/patients/$patient/infusions/$infusion[id]", 'body' => ['revision' => $infusion['revision']]]));

        $won = collect($results)->filter(fn ($result) => in_array($result['status'], [200, 204], true));
        $this->assertCount(1, $won, 'one write wins: '.json_encode($this->statusCounts($results)));
        foreach (collect($results)->reject(fn ($result) => in_array($result['status'], [200, 204], true)) as $refused) {
            $this->assertContains($refused['status'], [404, 409]);
        }
        $row = DB::table('infusions')->find($infusion['id']);
        $linked = DB::table('appointments')->find($body['appointment_id']);
        if ($won->first()['status'] === 204) {
            $this->assertNotNull($row->deleted_at);
            $this->assertNull($row->notes, 'no edit landed before or after the delete');
            $this->assertSame([null, 'scheduled'], [$linked->infusion_id, $linked->status]);
        } else {
            $this->assertNull($row->deleted_at);
            $this->assertMatchesRegularExpression('/^تعديل \d$/u', $row->notes);
            $this->assertSame([$infusion['id'], 'completed'], [$linked->infusion_id, $linked->status]);
        }
        $this->assertSame(1, DB::table('appointments')->where('source_infusion_id', $infusion['id'])->count(), 'one next appointment, never repeated');
        $this->assertSame(1, DB::table('lab_panels')->where('infusion_id', $infusion['id'])->count(), 'the lab panel is kept and never duplicated');
    }

    public function test_simultaneous_lab_and_session_edits_of_one_opened_cbc_let_exactly_one_through(): void
    {
        [$patient, $body] = $this->infusionForAppointment();
        $infusion = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/infusions", $body)->assertCreated()->json('data');
        $panel = $this->getJson("/api/patients/$patient/labs/$infusion[lab_panel_id]")->assertOk()->json('data');
        $labForm = Arr::except($panel, ['id', 'treatment', 'infusion', 'created_at', 'updated_at']);
        $form = Arr::except($infusion, ['id', 'created_at', 'updated_at', 'appointment', 'treatment', 'lab_panel_id', 'day_labs_ambiguous', 'linked_labs']);
        $form['assessment'] = Arr::except($infusion['assessment'], ['id', 'infusion_id', 'visit_id', 'relapse_id', 'context', 'assessment_date', 'assessed_by', 'assessor', 'source_locked', 'created_at', 'updated_at']);
        $form['next_appointment'] = Arr::only($infusion['next_appointment'], ['appointment_date']);

        // نصف المحطات تعدّل WBC من التحاليل، ونصفها من الجلسة، كلها من النسخة نفسها التي فُتحت
        $results = $this->race(fn (int $worker) => $worker % 2 === 0
            ? ['method' => 'PUT', 'uri' => "/api/patients/$patient/labs/$panel[id]", 'body' => ['results' => [['code' => 'WBC', 'value' => 6 + $worker / 10], ['code' => 'ALC', 'value' => 1.1]]] + $labForm]
            : ['method' => 'PUT', 'uri' => "/api/patients/$patient/infusions/$infusion[id]", 'body' => ['lab_results' => [['code' => 'WBC', 'value' => 6 + $worker / 10], ['code' => 'ALC', 'value' => 1.1]]] + $form]);

        $this->assertSame([200 => 1, 409 => self::WORKERS - 1], $this->statusCounts($results), 'one write wins');
        $won = collect($results)->firstWhere('status', 200);
        $wbc = collect($won['body']['data']['results'] ?? $won['body']['data']['lab_results'])->firstWhere('code', 'WBC')['value'];
        $saved = DB::table('lab_results')->where('panel_id', $panel['id'])->where('test_id', DB::table('lab_tests')->where('code', 'WBC')->value('id'))->value('numeric_value');
        $this->assertEquals($wbc, (float) $saved, 'the stored WBC is the winner\'s');
        $this->assertSame(1, DB::table('lab_panels')->where('infusion_id', $infusion['id'])->whereNull('deleted_at')->count(), 'one panel, never duplicated');
    }

    public function test_booking_the_next_infusion_day_while_a_session_sets_it_keeps_one_active_appointment(): void
    {
        [$patient, $body] = $this->infusionForAppointment();
        $day = $body['next_appointment']['appointment_date'];
        // محطة تحفظ الجلسة وتحدد موعدها القادم، وبقية المحطات تحجز تسريباً في اليوم نفسه من الاستقبال
        $results = $this->race(fn (int $worker) => $worker === 1
            ? ['uri' => "/api/patients/$patient/infusions", 'key' => 'infusion-attempt-'.Str::random(12), 'body' => $body]
            : ['uri' => '/api/appointments', 'key' => 'appointment-attempt-'.Str::random(12), 'body' => ['patient_id' => $patient, 'appointment_type' => 'infusion', 'appointment_date' => $day]]);

        foreach ($results as $result) {
            $this->assertContains($result['status'], [201, 409, 422], json_encode($result['body'], JSON_UNESCAPED_UNICODE));
        }
        $active = DB::table('appointments')->where(['patient_id' => $patient, 'appointment_type' => 'infusion', 'appointment_date' => $day])
            ->whereIn('status', Appointment::ACTIVE)->count();
        $this->assertSame(1, $active, 'exactly one active infusion appointment on that day: '.json_encode($this->statusCounts($results)));
        $this->assertLessThanOrEqual(1, DB::table('infusions')->where('patient_id', $patient)->count());
    }

    /* ───────────── أدوات ───────────── */

    /** مريض عند الطبيب بموعد متابعة اليوم، وزيارة كاملة تختار ذلك الموعد ببصمته */
    private function visitForAppointment(): array
    {
        $patient = $this->registerPatient([]);
        $today = Clinic::today()->toDateString();
        $appointment = DB::table('appointments')->insertGetId([
            'patient_id' => $patient, 'appointment_type' => 'follow_up', 'appointment_date' => $today, 'status' => 'with_doctor',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return [$patient, $appointment, [
            'hospital_id' => DB::table('hospitals')->value('id'), 'visit_date' => $today, 'visit_type' => 'follow_up',
            'appointment_id' => $appointment, 'appointment_revision' => Appointment::find($appointment)->revision(),
            'symptoms' => [['symptom' => 'fatigue', 'score' => 2]],
            'assessment' => ['edss' => 2.5],
            'next_appointment' => ['appointment_date' => Clinic::today()->addDays(30)->toDateString()],
        ]];
    }

    /** مريض في الانتظار بموعد تسريب اليوم، وعلاج Rituximab، وجلسة كاملة تختار ذلك الموعد ببصمته */
    private function infusionForAppointment(): array
    {
        $patient = $this->registerPatient([]);
        $treatment = $this->actingAs($this->doctor)->postJson("/api/patients/$patient/treatments", [
            'medication_id' => DB::table('medications')->where('name_en', 'Rituximab')->value('id'), 'is_current' => true, 'rituximab' => ['target_disease' => 'ms'],
        ])->assertCreated()->json('data.id');
        $today = Clinic::today()->toDateString();
        $appointment = DB::table('appointments')->insertGetId([
            'patient_id' => $patient, 'appointment_type' => 'infusion', 'appointment_date' => $today, 'status' => 'waiting',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return [$patient, [
            'treatment_id' => $treatment, 'infusion_date' => $today, 'dose_mg' => 1000, 'cycle_number' => 1,
            'appointment_id' => $appointment, 'appointment_revision' => Appointment::find($appointment)->revision(),
            'premedications' => [['premedication' => 'steroid']],
            'assessment' => ['edss' => 2.5],
            'lab_results' => [['code' => 'WBC', 'value' => 5.2], ['code' => 'ALC', 'value' => 1.1]],
            'next_dose_decision' => 'give', 'next_appointment' => ['appointment_date' => Clinic::today()->addDays(180)->toDateString()],
        ]];
    }

    private function assertInfusionSavedOnce(int $patient, int $appointment, int $infusion): void
    {
        $this->assertSame(1, DB::table('infusions')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('neuro_assessments')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('lab_panels')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('infusion_premedications')->where('infusion_id', $infusion)->count());
        $this->assertSame(1, DB::table('appointments')->where('source_infusion_id', $infusion)->count(), 'one next appointment');
        $row = DB::table('appointments')->find($appointment);
        $this->assertSame([$infusion, 'completed'], [$row->infusion_id, $row->status]);
    }

    private function assertVisitSavedOnce(int $patient, int $appointment, int $visit): void
    {
        $this->assertSame(1, DB::table('visits')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('neuro_assessments')->where('patient_id', $patient)->count());
        $this->assertSame(1, DB::table('visit_symptoms')->where('visit_id', $visit)->count());
        $this->assertSame(1, DB::table('appointments')->where('source_visit_id', $visit)->count(), 'one next appointment');
        $row = DB::table('appointments')->find($appointment);
        $this->assertSame([$visit, 'completed'], [$row->visit_id, $row->status]);
    }

    /** التشخيص الحالي كما يراه الطبيب عند فتح نموذج التصحيح، ببصمته */
    private function diagnosisAsOpened(int $patient): array
    {
        return $this->actingAs($this->doctor)->getJson("/api/patients/$patient")->assertOk()->json('data.diagnoses.0');
    }

    /**
     * يشغّل WORKERS عملية في الوقت نفسه ويعيد نتائجها.
     * يتأكد أن العمليات منفصلة فعلاً، وأن اتصالاتها مختلفة، وأن طلباتها تداخلت في الزمن.
     *
     * @param  callable(int): array  $specFor
     * @return list<array>
     */
    private function race(callable $specFor, int $workers = self::WORKERS, int $staggerMs = 0): array
    {
        // حاجز جاهزية لكل سباق: لحظة البدء تُحدَّد بعد إقلاع كل العمليات، لا بوقت ثابت مسبقاً
        $barrier = $this->workDir.'/barrier-'.Str::random(6);
        File::ensureDirectoryExists($barrier);
        $specs = [];
        foreach (range(1, $workers) as $worker) {
            $spec = $specFor($worker) + [
                'user_id' => $this->doctor->id,
                'disk_root' => $this->workDir.'/disk',
                'barrier' => $barrier,
                'worker' => $worker,
                'workers' => $workers,
                'offset' => ($worker - 1) * $staggerMs / 1000,
                'ready_timeout' => self::READY_TIMEOUT,
            ];
            $specs[$worker] = $this->workDir."/spec-$worker.json";
            File::put($specs[$worker], json_encode($spec, JSON_UNESCAPED_UNICODE));
        }

        $env = $this->workerEnvironment();
        $pool = Process::pool(function (Pool $pool) use ($specs, $env) {
            foreach ($specs as $worker => $spec) {
                $pool->as("w$worker")->path(base_path())->env($env)->timeout(self::READY_TIMEOUT + 60)
                    ->command([PHP_BINARY, 'tests/Concurrency/request-worker.php', $spec]);
            }
        })->start()->wait();

        $results = [];
        foreach ($specs as $worker => $spec) {
            $process = $pool["w$worker"];
            $this->assertTrue($process->successful(), "worker $worker failed: ".$process->errorOutput().$process->output());
            $lines = array_values(array_filter(explode("\n", trim($process->output()))));
            $result = json_decode((string) end($lines), true);
            $this->assertIsArray($result, "worker $worker printed no result: ".$process->output().$process->errorOutput());
            $results[] = $result;
        }

        $this->assertCount($workers, array_unique(array_column($results, 'pid')), 'each request ran in its own process');
        $this->assertCount($workers, array_unique(array_column($results, 'connection_id')), 'each process had its own database connection');
        // كل العمال اتفقوا على اللحظة نفسها، وكانوا جاهزين قبلها، وبدؤوا عندها
        $bases = array_map(fn ($result, $index) => round($result['start_at'] - $index * $staggerMs / 1000, 3), $results, array_keys($results));
        $this->assertCount(1, array_unique($bases), 'all workers shared one start time');
        foreach ($results as $index => $result) {
            $this->assertLessThan($result['start_at'], $result['ready_at'], "worker $index was ready before the start");
            $this->assertLessThan(0.25, $result['started'] - $result['start_at'], "worker $index started on time");
        }

        if ($staggerMs === 0) {
            $this->assertLessThan(min(array_column($results, 'ended')), max(array_column($results, 'started')), 'all requests were in flight at the same time');
        }

        return $results;
    }

    /** @return array<int, int> الحالة => العدد */
    private function statusCounts(array $results): array
    {
        $counts = array_count_values(array_column($results, 'status'));
        ksort($counts);

        return $counts;
    }

    private function patient(string $nationalId, array $changes = []): array
    {
        return $changes + [
            'national_id' => $nationalId,
            'hospital_id' => DB::table('hospitals')->value('id'),
            'registration_date' => '2026-12-10',
            'full_name' => 'مريض تزامن اصطناعي',
            'sex' => 'male',
            'diagnosis' => ['diagnosis' => 'ms'],
        ];
    }

    private function registerPatient(array $changes): int
    {
        return $this->actingAs($this->doctor)->postJson('/api/patients', $this->patient((string) random_int(10_000_000, 99_999_999), $changes))
            ->assertCreated()->json('data.id');
    }

    /** العمال يستخدمون قاعدة الاختبار نفسها، لا إعدادات .env */
    private function workerEnvironment(): array
    {
        $name = config('database.default');
        $config = config("database.connections.$name");

        return [
            'APP_ENV' => 'testing',
            'DB_CONNECTION' => $name,
            'DB_URL' => '',
            'DB_HOST' => (string) $config['host'],
            'DB_PORT' => (string) $config['port'],
            'DB_DATABASE' => (string) $config['database'],
            'DB_USERNAME' => (string) $config['username'],
            'DB_PASSWORD' => (string) ($config['password'] ?? ''),
            'CACHE_STORE' => 'array',
            'SESSION_DRIVER' => 'array',
            'QUEUE_CONNECTION' => 'sync',
            'BCRYPT_ROUNDS' => '4',
        ];
    }

    private function truncateTables(): void
    {
        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        foreach (DB::select("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'") as $row) {
            $table = array_values((array) $row)[0];
            if ($table !== 'migrations') {
                DB::table($table)->truncate();
            }
        }
        DB::statement('SET FOREIGN_KEY_CHECKS=1');
    }
}
