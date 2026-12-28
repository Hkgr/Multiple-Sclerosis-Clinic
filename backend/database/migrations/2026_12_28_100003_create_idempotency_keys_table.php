<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * مفتاح يرسله المتصفح مع كل طلب إنشاء (Idempotency-Key). إعادة الطلب نفسه بعد انقطاع الاتصال
 * تعيد السجل الذي أُنشئ أول مرة بدل إنشاء نسخة ثانية. يُحفظ مع السجل في المعاملة نفسها.
 * لا تُحفظ بيانات الطلب هنا: بصمته فقط.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('idempotency_keys', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id');
            $table->string('scope', 60)->comment('نوع الطلب، مثل patients أو assessments:12');
            $table->string('idempotency_key', 100);
            $table->char('request_hash', 64)->comment('SHA-256 لمحتوى الطلب');
            $table->string('resource_type', 60);
            $table->unsignedBigInteger('resource_id')->nullable();
            $table->timestamp('created_at')->useCurrent();
            $table->unique(['user_id', 'scope', 'idempotency_key'], 'uq_idempotency_key');
            $table->index('created_at', 'idx_idempotency_created');
            $table->foreign('user_id', 'fk_idempotency_user')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('idempotency_keys');
    }
};
