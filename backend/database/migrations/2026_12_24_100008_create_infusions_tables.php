<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 3.2 و 3.3 Rituximab والتسريبات (Rituximab فقط، ويلزم ملف 3.2 قبل أول تسريبة) تاريخ البدء في treatments
        Schema::create('rituximab_profiles', function (Blueprint $table) {
            $table->unsignedBigInteger('treatment_id')->primary();
            $table->unsignedBigInteger('patient_id');
            $table->enum('target_disease', ['ms', 'nmosd', 'mogad', 'other'])->comment('lookup:rituximab_target');
            $table->unsignedBigInteger('previous_treatment_id')->nullable();
            $table->decimal('weight_at_start_kg', 4, 1)->unsigned()->nullable();
            $table->enum('start_reason', [
                'no_alternative', 'high_activity', 'previous_failure', 'previous_side_effect',
                'cost_availability', 'diagnosis_nmosd_mogad', 'other',
            ])->nullable()->comment('lookup:rituximab_reason');
            $table->enum('initial_regimen', ['1000x2', '500x2', '1000x1', '500x1', 'other'])->nullable()->comment('lookup:rituximab_regimen');
            $table->string('initial_regimen_other', 150)->nullable();
            $table->enum('hbv_prophylaxis', ['yes', 'no', 'not_applicable'])->nullable()->comment('lookup:yes_no_na');
            $table->unique(['treatment_id', 'patient_id'], 'uq_rtx_patient');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_rtx_treatment')->references(['id', 'patient_id'])->on('treatments');
            $table->foreign(['previous_treatment_id', 'patient_id'], 'fk_rtx_previous')->references(['id', 'patient_id'])->on('treatments');
        });

        // EDSS يوم التسريب في neuro_assessments، والتحاليل في lab_panels
        Schema::create('infusions', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->unsignedBigInteger('treatment_id');
            $table->unsignedSmallInteger('cycle_number')->nullable();
            $table->date('infusion_date');
            $table->unsignedSmallInteger('dose_mg')->nullable()->comment('500 أو 1000');
            $table->enum('timing', ['on_time', 'late', 'early'])->nullable()->comment('lookup:infusion_timing');
            $table->unsignedSmallInteger('delay_days')->nullable();
            $table->enum('clinical_response', [
                'stable', 'improved', 'worsened', 'not_available',
            ])->nullable()->comment('lookup:clinical_response');
            $table->boolean('disease_activity_since_last')->nullable();
            $table->boolean('relapse_since_last')->nullable();
            $table->enum('new_mri_activity', ['no', 'yes', 'not_available'])->nullable()->comment('lookup:no_yes_unavailable');
            $table->enum('infection_screen', ['no_change', 'repeated'])->nullable()->comment('lookup:infection_screen');
            $table->boolean('recent_infection')->nullable();
            $table->boolean('dose_completed')->nullable();
            $table->enum('incomplete_reason', [
                'reaction', 'unavailability', 'patient_decision', 'infection', 'other',
            ])->nullable()->comment('lookup:incomplete_reason');
            $table->boolean('had_reaction')->nullable();
            $table->enum('reaction_severity', ['mild', 'moderate', 'severe'])->nullable()->comment('lookup:severity');
            $table->boolean('was_stopped')->nullable();
            $table->boolean('was_resumed')->nullable();
            $table->boolean('post_infusion_effects')->nullable();
            $table->string('post_infusion_effects_details', 500)->nullable()->comment('غير إلزامي');
            $table->enum('next_dose_decision', ['give', 'postpone', 'stop'])->nullable()->comment('lookup:next_dose_decision');
            $table->string('postpone_stop_reason', 255)->nullable();
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_infusion_patient');
            $table->index(['patient_id', 'infusion_date'], 'idx_infusion_date');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_infusion_rituximab')->references(['treatment_id', 'patient_id'])->on('rituximab_profiles');
            $table->foreign('created_by', 'fk_infusion_user')->references('id')->on('users');
        });
        DB::statement('ALTER TABLE infusions ADD CONSTRAINT ck_infusion_dose CHECK (dose_mg IN (500, 1000))');

        Schema::create('infusion_premedications', function (Blueprint $table) {
            $table->unsignedBigInteger('infusion_id');
            $table->enum('premedication', ['steroid', 'antihistamine', 'paracetamol', 'other'])->comment('lookup:premedication');
            $table->string('details', 255)->nullable();
            $table->primary(['infusion_id', 'premedication']);
            $table->foreign('infusion_id', 'fk_premed_infusion')->references('id')->on('infusions')->cascadeOnDelete();
        });

        Schema::create('infusion_reactions', function (Blueprint $table) {
            $table->unsignedBigInteger('infusion_id');
            $table->enum('reaction', [
                'fever', 'rash', 'dyspnea', 'hypotension', 'headache', 'nausea', 'other',
            ])->comment('lookup:infusion_reaction');
            $table->string('details', 255)->nullable();
            $table->primary(['infusion_id', 'reaction']);
            $table->foreign('infusion_id', 'fk_reaction_infusion')->references('id')->on('infusions')->cascadeOnDelete();
        });

        Schema::create('infusion_reaction_actions', function (Blueprint $table) {
            $table->unsignedBigInteger('infusion_id');
            $table->enum('action', ['slow_rate', 'temporary_stop', 'medication', 'permanent_stop'])->comment('lookup:reaction_action');
            $table->primary(['infusion_id', 'action']);
            $table->foreign('infusion_id', 'fk_action_infusion')->references('id')->on('infusions')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('infusion_reaction_actions');
        Schema::dropIfExists('infusion_reactions');
        Schema::dropIfExists('infusion_premedications');
        Schema::dropIfExists('infusions');
        Schema::dropIfExists('rituximab_profiles');
    }
};
