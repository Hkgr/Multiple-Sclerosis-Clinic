<?php

namespace App\Http\Middleware;

use App\Support\Idempotency;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * يعيد جواب طلب إنشاء أُنجز سابقاً بالمفتاح نفسه، قبل التحقق من البيانات.
 * وإن رُفض الطلب في التحقق، يتأكد مرة ثانية: ربما أنجزته نسخة متزامنة منه في هذه الأثناء.
 */
class Idempotent
{
    public function handle(Request $request, Closure $next, string $type): Response
    {
        if ($replayed = Idempotency::replay($request, $type)) {
            return $replayed;
        }

        $response = $next($request);

        return $response->getStatusCode() === 422 ? (Idempotency::replayAfterRejection($request, $type) ?? $response) : $response;
    }
}
