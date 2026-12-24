<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // مرفقات اختيارية. الملف نفسه يُحفظ في مجلد خاص غير متاح للعموم
        Schema::create('attachments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('category', ['mri', 'lab', 'research_consent', 'other'])->comment('lookup:attachment_category');
            $table->unsignedBigInteger('mri_id')->nullable();
            $table->unsignedBigInteger('lab_panel_id')->nullable();
            $table->string('original_name', 255);
            $table->string('file_path', 500);
            $table->string('mime_type', 100);
            $table->unsignedBigInteger('size_bytes');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->foreign('patient_id', 'fk_attachment_patient')->references('id')->on('patients');
            $table->foreign(['mri_id', 'patient_id'], 'fk_attachment_mri')->references(['id', 'patient_id'])->on('mri_scans');
            $table->foreign(['lab_panel_id', 'patient_id'], 'fk_attachment_lab')->references(['id', 'patient_id'])->on('lab_panels');
            $table->foreign('created_by', 'fk_attachment_user')->references('id')->on('users');
        });

        // موعد المتابعة القادمة (من الزيارة) والتسريب القادم المخطط (من التسريبة)
        Schema::create('appointments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('appointment_type', ['follow_up', 'infusion'])->comment('lookup:appointment_type');
            $table->date('appointment_date');
            $table->time('appointment_time')->nullable();
            $table->enum('status', [
                'scheduled', 'completed', 'missed', 'cancelled',
            ])->default('scheduled')->comment('lookup:appointment_status');
            $table->unsignedBigInteger('source_visit_id')->nullable();
            $table->unsignedBigInteger('source_infusion_id')->nullable();
            $table->string('notes', 500)->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->index(['appointment_date', 'status'], 'idx_appointment_day');
            $table->foreign('patient_id', 'fk_appointment_patient')->references('id')->on('patients');
            $table->foreign(['source_visit_id', 'patient_id'], 'fk_appointment_visit')->references(['id', 'patient_id'])->on('visits');
            $table->foreign(['source_infusion_id', 'patient_id'], 'fk_appointment_infusion')->references(['id', 'patient_id'])->on('infusions');
            $table->foreign('created_by', 'fk_appointment_user')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('appointments');
        Schema::dropIfExists('attachments');
    }
};
