<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 5.4 الإنتانات والآثار الجانبية   5.5 التأهيل   5.6 التثقيف
        Schema::create('adverse_events', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->unsignedBigInteger('treatment_id')->nullable();
            $table->date('event_date');
            $table->enum('event_type', [
                'infection', 'side_effect', 'hospitalization', 'tumor', 'other_serious',
            ])->comment('lookup:adverse_event_type');
            $table->text('description')->nullable()->comment('الوصف / موقع الإنتان');
            $table->enum('severity', ['mild', 'moderate', 'severe', 'life_threatening'])->nullable()->comment('lookup:adverse_severity');
            $table->enum('relation_to_dmt', ['unrelated', 'possible', 'definite'])->nullable()->comment('lookup:relation_to_dmt');
            $table->enum('treatment_action', [
                'none', 'postponed', 'temporary_stop', 'permanent_stop',
            ])->nullable()->comment('lookup:adverse_action');
            $table->enum('outcome', [
                'recovered', 'recovered_with_sequelae', 'ongoing', 'death',
            ])->nullable()->comment('lookup:adverse_outcome');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['patient_id', 'event_date'], 'idx_adverse_date');
            $table->foreign('patient_id', 'fk_adverse_patient')->references('id')->on('patients');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_adverse_treatment')->references(['id', 'patient_id'])->on('treatments');
            $table->foreign('created_by', 'fk_adverse_user')->references('id')->on('users');
        });

        Schema::create('rehab_records', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('domain', [
                'mobility_physio', 'spasticity', 'bladder', 'bowel', 'fatigue', 'cognition',
                'psychological', 'speech_swallowing', 'pain', 'sexual',
            ])->comment('lookup:rehab_domain');
            $table->date('record_date');
            $table->text('intervention')->nullable()->comment('التقييم / التدخل والعلاج الدوائي العرضي');
            $table->boolean('referred')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['patient_id', 'domain', 'record_date'], 'idx_rehab');
            $table->foreign('patient_id', 'fk_rehab_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_rehab_user')->references('id')->on('users');
        });

        // وجود سطر = استلم المريض ملف التثقيف وفهم طبيعة مرضه وأسس الرعاية في هذا التاريخ
        Schema::create('education_records', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->date('education_date');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->foreign('patient_id', 'fk_education_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_education_user')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('education_records');
        Schema::dropIfExists('rehab_records');
        Schema::dropIfExists('adverse_events');
    }
};
