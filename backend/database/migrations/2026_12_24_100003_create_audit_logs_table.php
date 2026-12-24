<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('user_id')->nullable();
            $table->enum('action', [
                'view', 'create', 'update', 'delete', 'restore', 'login', 'export', 'print',
            ])->comment('lookup:audit_action');
            $table->string('table_name', 64)->nullable();
            $table->unsignedBigInteger('record_id')->nullable();
            $table->longText('old_values')->nullable()->comment('JSON');
            $table->longText('new_values')->nullable()->comment('JSON');
            $table->string('ip_address', 45)->nullable();
            $table->timestamp('created_at')->useCurrent();
            $table->index(['table_name', 'record_id'], 'idx_audit_record');
            $table->index('created_at', 'idx_audit_date');
            $table->foreign('user_id', 'fk_audit_user')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('audit_logs');
    }
};
