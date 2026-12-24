<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 5.1 الانتكاسات
        Schema::create('relapses', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->date('onset_date');
            $table->date('assessment_date')->nullable();
            $table->text('new_symptoms')->nullable();
            $table->text('objective_signs')->nullable();
            $table->enum('lasted_24h', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->enum('pseudo_relapse', ['yes', 'no', 'unclear'])->nullable()->comment('lookup:yes_no_unclear');
            $table->enum('severity', ['mild', 'moderate', 'severe'])->nullable()->comment('lookup:severity');
            $table->boolean('affected_daily_activities')->nullable();
            $table->boolean('hospitalized')->nullable();
            $table->unsignedBigInteger('treatment_id')->nullable()->comment('العلاج المعدل وقت الانتكاسة');
            $table->enum('treatment_response', ['complete', 'partial', 'none'])->nullable()->comment('lookup:relapse_response');
            $table->enum('sequelae_3m', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->date('improvement_date')->nullable();
            $table->date('recovery_date')->nullable();
            $table->decimal('edss_before', 3, 1)->nullable()->comment('لقطة. EDSS أثناء الانتكاسة في neuro_assessments (context=relapse)، وبعدها يُسجَّل في الزيارة');
            $table->boolean('mri_done')->nullable();
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_relapse_patient');
            $table->index(['patient_id', 'onset_date'], 'idx_relapse_onset');
            $table->foreign('patient_id', 'fk_relapse_patient')->references('id')->on('patients');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_relapse_treatment')->references(['id', 'patient_id'])->on('treatments');
            $table->foreign('created_by', 'fk_relapse_user')->references('id')->on('users');
        });
        DB::statement('ALTER TABLE relapses ADD CONSTRAINT ck_relapse_edss CHECK (edss_before = 0 OR (edss_before BETWEEN 1 AND 10 AND MOD(edss_before * 10, 5) = 0))');
        DB::statement('ALTER TABLE relapses ADD CONSTRAINT ck_relapse_improvement CHECK (improvement_date >= onset_date)');
        DB::statement('ALTER TABLE relapses ADD CONSTRAINT ck_relapse_recovery CHECK (recovery_date >= onset_date)');

        Schema::create('relapse_systems', function (Blueprint $table) {
            $table->unsignedBigInteger('relapse_id');
            $table->enum('neuro_system', [
                'visual', 'sensory', 'motor_pyramidal', 'brainstem', 'cerebellar', 'spinal_sphincter',
                'cognitive_psychiatric', 'other',
            ])->comment('lookup:neuro_system');
            $table->string('details', 255)->nullable();
            $table->primary(['relapse_id', 'neuro_system']);
            $table->foreign('relapse_id', 'fk_relapse_system')->references('id')->on('relapses')->cascadeOnDelete();
        });

        Schema::create('relapse_triggers', function (Blueprint $table) {
            $table->unsignedBigInteger('relapse_id');
            $table->enum('trigger_factor', [
                'none', 'infection_fever', 'postpartum', 'treatment_stop', 'vaccine', 'severe_stress',
                'other',
            ])->comment('lookup:relapse_trigger');
            $table->string('details', 255)->nullable();
            $table->primary(['relapse_id', 'trigger_factor']);
            $table->foreign('relapse_id', 'fk_relapse_trigger')->references('id')->on('relapses')->cascadeOnDelete();
        });

        Schema::create('relapse_treatments', function (Blueprint $table) {
            $table->unsignedBigInteger('relapse_id');
            $table->enum('therapy', [
                'none', 'iv_methylprednisolone', 'oral_steroid', 'plex', 'ivig', 'other',
            ])->comment('lookup:relapse_therapy');
            $table->decimal('dose_mg_per_day', 8, 1)->unsigned()->nullable();
            $table->unsignedSmallInteger('duration_days')->nullable();
            $table->string('details', 255)->nullable();
            $table->primary(['relapse_id', 'therapy']);
            $table->foreign('relapse_id', 'fk_relapse_therapy')->references('id')->on('relapses')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('relapse_treatments');
        Schema::dropIfExists('relapse_triggers');
        Schema::dropIfExists('relapse_systems');
        Schema::dropIfExists('relapses');
    }
};
