<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            // قابل لـ NULL لأن الجدول قد يحوي حسابات سابقة. مستخدم بلا دور = بلا صلاحيات
            $table->foreignId('role_id')->nullable()->after('id')->constrained('roles', 'id', 'fk_users_role');
            $table->string('phone', 30)->nullable()->after('password');
            $table->boolean('is_active')->default(true)->after('phone');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropForeign('fk_users_role');
            $table->dropColumn(['role_id', 'phone', 'is_active']);
        });
    }
};
