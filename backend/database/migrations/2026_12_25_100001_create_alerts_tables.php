<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // تنبيهات السلامة والمتابعة. يملؤها النظام فقط (App\Services\AlertService)
        Schema::create('alerts', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('rule', [
                'lab_limit', 'infusion_stopped', 'infusion_labs_missing', 'mri_overdue',
                'appointment_missed', 'relapse_unassessed', 'pregnancy_treatment',
            ])->comment('lookup:alert_rule');
            $table->string('subject', 40)->comment('ما يخصه التنبيه ضمن القاعدة، مثل رقم الموعد. يمنع التكرار');
            $table->enum('level', ['critical', 'warning', 'info'])->comment('lookup:alert_level');
            $table->longText('details')->comment('JSON');
            $table->timestamp('raised_at')->useCurrent();
            $table->timestamp('resolved_at')->nullable()->comment('زال السبب تلقائياً');
            $table->timestamp('handled_at')->nullable()->comment('راجعه مستخدم');
            $table->unsignedBigInteger('handled_by')->nullable();
            $table->string('handled_note', 500)->nullable();
            $table->unique(['patient_id', 'rule', 'subject'], 'uq_alert');
            $table->index(['resolved_at', 'handled_at', 'level'], 'idx_alert_open');
            $table->foreign('patient_id', 'fk_alert_patient')->references('id')->on('patients');
            $table->foreign('handled_by', 'fk_alert_user')->references('id')->on('users');
        });

        // من قرأ التنبيه في جرس الإشعارات. القراءة لا تعني المراجعة
        Schema::create('alert_reads', function (Blueprint $table) {
            $table->unsignedBigInteger('alert_id');
            $table->unsignedBigInteger('user_id');
            $table->primary(['alert_id', 'user_id']);
            $table->foreign('alert_id', 'fk_read_alert')->references('id')->on('alerts')->cascadeOnDelete();
            $table->foreign('user_id', 'fk_read_user')->references('id')->on('users')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('alert_reads');
        Schema::dropIfExists('alerts');
    }
};
