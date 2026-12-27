<?php

namespace App\Http\Middleware;

use App\Support\Idempotency;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** يعيد جواب طلب إنشاء أُنجز سابقاً بالمفتاح نفسه، قبل التحقق من البيانات. */
class Idempotent
{
    public function handle(Request $request, Closure $next, string $type): Response
    {
        return Idempotency::replay($request, $type) ?? $next($request);
    }
}
