<?php

use App\Models\IdempotencyKey;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// مفاتيح إعادة المحاولة (idempotency_keys) أقدم من أسبوع لا حاجة لها. يحتاج cron لـ schedule:run
Schedule::command('model:prune', ['--model' => [IdempotencyKey::class]])->daily();
