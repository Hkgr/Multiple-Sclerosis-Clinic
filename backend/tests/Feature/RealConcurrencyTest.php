<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Database\Seeders\ReferenceDataSeeder;
use Illuminate\Foundation\Testing\RefreshDatabaseState;
use Illuminate\Process\Pool;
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

    /* ───────────── أدوات ───────────── */

    /**
     * يشغّل WORKERS عملية في الوقت نفسه ويعيد نتائجها.
     * يتأكد أن العمليات منفصلة فعلاً، وأن اتصالاتها مختلفة، وأن طلباتها تداخلت في الزمن.
     *
     * @param  callable(int): array  $specFor
     * @return list<array>
     */
    private function race(callable $specFor, int $workers = self::WORKERS, int $staggerMs = 0): array
    {
        $startAt = microtime(true) + 8 + $workers * 0.3; // وقت كافٍ لإقلاع كل العمليات قبل الحاجز
        $specs = [];
        foreach (range(1, $workers) as $worker) {
            $spec = $specFor($worker) + [
                'user_id' => $this->doctor->id,
                'disk_root' => $this->workDir.'/disk',
                'start_at' => $startAt + ($worker - 1) * $staggerMs / 1000,
            ];
            $specs[$worker] = $this->workDir."/spec-$worker.json";
            File::put($specs[$worker], json_encode($spec, JSON_UNESCAPED_UNICODE));
        }

        $env = $this->workerEnvironment();
        $pool = Process::pool(function (Pool $pool) use ($specs, $env) {
            foreach ($specs as $worker => $spec) {
                $pool->as("w$worker")->path(base_path())->env($env)->timeout(120)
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
        foreach ($results as $index => $result) {
            $planned = $startAt + $index * $staggerMs / 1000;
            $this->assertLessThan(0.5, $result['started'] - $planned, 'every worker was ready before its start time');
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
