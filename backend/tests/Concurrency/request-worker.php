<?php

/*
 * عامل اختبار التزامن الحقيقي: عملية PHP مستقلة، باتصال قاعدة بيانات خاص بها.
 * يُشغّله RealConcurrencyTest عدة مرات في وقت واحد. كل عامل يجهّز Laravel، ثم ينتظر
 * لحظة البدء المشتركة، ثم يرسل طلباً واحداً حقيقياً عبر HTTP Kernel، ويطبع النتيجة JSON.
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

$request = Request::create($spec['uri'], 'POST', $spec['body'], [], $files, [
    'HTTP_ACCEPT' => 'application/json',
    'HTTP_IDEMPOTENCY_KEY' => $spec['key'],
]);

// المستخدم بعد ربط الطلب: حارس Sanctum يُبنى عليه
$app->instance('request', $request);
$app['auth']->guard('sanctum')->setUser(User::findOrFail($spec['user_id']));
$connectionId = DB::selectOne('SELECT CONNECTION_ID() AS id')->id;

// حاجز البدء: كل العمال يرسلون في اللحظة نفسها
while (microtime(true) < $spec['start_at']) {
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
    'started' => $started,
    'ended' => $ended,
], JSON_UNESCAPED_UNICODE).PHP_EOL;
