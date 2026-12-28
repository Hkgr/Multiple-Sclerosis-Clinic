<?php

/*
 * عامل اختبار التزامن الحقيقي: عملية PHP مستقلة، باتصال قاعدة بيانات خاص بها.
 * يُشغّله RealConcurrencyTest عدة مرات في وقت واحد. كل عامل يجهّز Laravel، ثم ينتظر عند الحاجز
 * حتى تجهز كل العمليات، ثم يرسل طلباً واحداً حقيقياً عبر HTTP Kernel في اللحظة المشتركة، ويطبع النتيجة JSON.
 *
 * php tests/Concurrency/request-worker.php <spec.json>
 *
 * لا يعمل إلا على قاعدة اختبار (اسمها ينتهي بـ _test).
 */

use App\Models\User;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;

$spec = json_decode(file_get_contents($argv[1] ?? ''), true, flags: JSON_THROW_ON_ERROR);

require __DIR__.'/../../vendor/autoload.php';
$app = require __DIR__.'/../../bootstrap/app.php';
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();

$database = DB::connection()->getDatabaseName();
if (! str_ends_with($database, '_test') || ! in_array(DB::connection()->getDriverName(), ['mysql', 'mariadb'], true)) {
    fwrite(STDERR, "Refusing to run outside an isolated MySQL/MariaDB *_test database ($database).\n");
    exit(2);
}

// الملفات في مجلد مؤقت خاص بالاختبار، لا في التخزين الحقيقي
config(['filesystems.disks.attachments.root' => $spec['disk_root']]);

$files = [];
if (isset($spec['file'])) {
    // نسخة لكل عامل، كما يصل كل طلب رفع بملفه المؤقت الخاص
    $copy = tempnam(sys_get_temp_dir(), 'ms-upload-');
    copy($spec['file']['path'], $copy);
    $files['file'] = new UploadedFile($copy, $spec['file']['name'], $spec['file']['mime'], null, true);
}

// POST بمفتاح محاولة، أو PUT (تصحيح) دونه
$request = Request::create($spec['uri'], $spec['method'] ?? 'POST', $spec['body'], [], $files, array_filter([
    'HTTP_ACCEPT' => 'application/json',
    'HTTP_IDEMPOTENCY_KEY' => $spec['key'] ?? null,
]));

// المستخدم بعد ربط الطلب: حارس Sanctum يُبنى عليه
$app->instance('request', $request);
$app['auth']->guard('sanctum')->setUser(User::findOrFail($spec['user_id']));
$connectionId = DB::selectOne('SELECT CONNECTION_ID() AS id')->id;

// للاختبار فقط: محاكاة عملية تُقلع ببطء على جهاز مشغول
if (($spec['boot_delay'] ?? 0) > 0) {
    usleep((int) ($spec['boot_delay'] * 1_000_000));
}

$readyAt = microtime(true);
$startAt = barrier($spec['barrier'], $spec['worker'], $spec['workers'], $spec['ready_timeout']) + $spec['offset'];

// كل العمال يرسلون في اللحظة المشتركة (مع إزاحة العامل في الاختبار المتدرج)
while (microtime(true) < $startAt) {
    usleep(200);
}

$started = microtime(true);
$response = $kernel->handle($request);
$ended = microtime(true);
$kernel->terminate($request, $response);

echo PHP_EOL.json_encode([
    'status' => $response->getStatusCode(),
    'replayed' => $response->headers->get('Idempotent-Replayed') === 'true',
    'body' => json_decode((string) $response->getContent(), true),
    'pid' => getmypid(),
    'connection_id' => (int) $connectionId,
    'ready_at' => $readyAt,
    'start_at' => $startAt,
    'started' => $started,
    'ended' => $ended,
], JSON_UNESCAPED_UNICODE).PHP_EOL;

/**
 * حاجز جاهزية: لحظة البدء تُحدَّد بعد أن تجهز كل العمليات، لا مسبقاً.
 * كل عامل يكتب ملف ready-{n}. أول من يرى كل الملفات ينشئ go حصرياً (fopen 'x': ينجح عامل واحد فقط)
 * ويكتب فيه لحظة قريبة في المستقبل، فيقرأ الجميع القيمة نفسها. بطء الإقلاع يؤخر السباق ولا يُفشله.
 */
function barrier(string $directory, int $worker, int $workers, float $timeout): float
{
    file_put_contents("$directory/ready-$worker", (string) microtime(true));
    $go = "$directory/go";
    $deadline = microtime(true) + $timeout;

    while (true) {
        // القيمة كاملة فقط بعد سطرها الأخير: لا قراءة لملف نصف مكتوب
        $value = is_file($go) ? (string) file_get_contents($go) : '';
        if (str_ends_with($value, "\n")) {
            return (float) $value;
        }
        if (microtime(true) > $deadline) {
            fwrite(STDERR, 'Barrier timeout: '.count(glob("$directory/ready-*")).' of '.$workers." workers became ready.\n");
            exit(3);
        }
        if (! is_file($go) && count(glob("$directory/ready-*")) === $workers && ($handle = @fopen($go, 'x'))) {
            fwrite($handle, sprintf("%.6F\n", microtime(true) + 0.3));
            fclose($handle);
        }
        usleep(500);
    }
}
