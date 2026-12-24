<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 4 الزيارات 3.1 العلاج المعدل لسير المرض (قبل الزيارات لأن الزيارة تشير إليه)
        Schema::create('treatments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->unsignedBigInteger('medication_id');
            $table->string('medication_other', 150)->nullable()->comment('اسم الدواء عند اختيار Other');
            $table->unsignedTinyInteger('line_number')->nullable()->comment('الخط العلاجي');
            $table->string('dose_regimen', 150)->nullable();
            $table->date('start_date')->nullable();
            $table->enum('drug_source', ['free', 'organization', 'patient_paid'])->nullable()->comment('lookup:drug_source');
            $table->enum('start_reason', [
                'new_diagnosis', 'previous_failure', 'previous_side_effect', 'preventive_escalation',
                'pregnancy', 'unavailability', 'other',
            ])->nullable()->comment('lookup:start_reason');
            $table->unsignedSmallInteger('relapses_1y_before')->nullable();
            $table->unsignedSmallInteger('relapses_2y_before')->nullable();
            $table->decimal('edss_at_start', 3, 1)->nullable()->comment('لقطة تاريخية، قد تسبق التسجيل في العيادة');
            $table->enum('gd_lesions_before', ['no', 'yes', 'not_available'])->nullable()->comment('lookup:no_yes_unavailable');
            $table->enum('adherence', ['good', 'partial', 'poor'])->nullable()->comment('lookup:adherence');
            $table->enum('effectiveness', [
                'effective', 'partial', 'ineffective', 'not_assessed',
            ])->nullable()->comment('lookup:effectiveness');
            $table->enum('main_side_effect', [
                'none', 'gastrointestinal', 'hepatic', 'hematologic', 'infusion', 'flu_like', 'infection',
                'cardiac', 'other',
            ])->nullable()->comment('lookup:main_side_effect');
            $table->boolean('is_current')->default(true);
            $table->date('stop_date')->nullable();
            $table->enum('stop_reason', [
                'clinical_activity', 'radiological_activity', 'disability_progression', 'side_effect',
                'pregnancy', 'unavailable_cost', 'patient_wish', 'infection', 'escalation_deescalation',
                'other',
            ])->nullable()->comment('lookup:stop_reason');
            $table->enum('switch_type', [
                'escalation', 'lateral', 'deescalation', 'no_replacement',
            ])->nullable()->comment('lookup:switch_type');
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_treatment_patient');
            $table->index(['patient_id', 'is_current'], 'idx_treatment_current');
            $table->foreign('patient_id', 'fk_treatment_patient')->references('id')->on('patients');
            $table->foreign('medication_id', 'fk_treatment_medication')->references('id')->on('medications');
            $table->foreign('created_by', 'fk_treatment_user')->references('id')->on('users');
        });
        DB::statement('ALTER TABLE treatments ADD CONSTRAINT ck_treatment_edss CHECK (edss_at_start = 0 OR (edss_at_start BETWEEN 1 AND 10 AND MOD(edss_at_start * 10, 5) = 0))');
        DB::statement('ALTER TABLE treatments ADD CONSTRAINT ck_treatment_dates CHECK (stop_date >= start_date)');
        DB::statement('ALTER TABLE treatments ADD CONSTRAINT ck_treatment_current CHECK (is_current = 0 OR stop_date IS NULL)');
        DB::statement('ALTER TABLE treatments ADD CONSTRAINT ck_treatment_relapses CHECK (relapses_1y_before <= relapses_2y_before)');
    }

    public function down(): void
    {
        Schema::dropIfExists('treatments');
    }
};
