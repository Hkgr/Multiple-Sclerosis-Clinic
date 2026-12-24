<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 5.2 الرنين المغناطيسي
        Schema::create('mri_scans', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->unsignedBigInteger('relapse_id')->nullable();
            $table->date('scan_date');
            $table->enum('reason', [
                'diagnostic', 'pre_treatment', 'routine', 'relapse', 'suspected_progression', 'safety',
            ])->nullable()->comment('lookup:mri_reason');
            $table->enum('field_strength', ['1.5T', '3T'])->nullable()->comment('lookup:field_strength');
            $table->boolean('gd_injected')->nullable();
            $table->enum('t2_lesion_load', ['none', '1_9', '10_20', 'over_20'])->nullable()->comment('lookup:t2_lesion_load');
            $table->enum('new_t2_lesions', ['no', 'yes', 'no_comparison'])->nullable()->comment('lookup:new_t2_lesions');
            $table->unsignedSmallInteger('new_t2_count')->nullable();
            $table->enum('gd_lesions', ['no', 'yes', 'not_injected'])->nullable()->comment('lookup:gd_lesions');
            $table->unsignedSmallInteger('gd_count')->nullable();
            $table->enum('t1_black_holes', ['no', 'yes', 'not_available'])->nullable()->comment('lookup:no_yes_unavailable');
            $table->enum('spinal_lesions', ['no', 'old', 'new'])->nullable()->comment('lookup:spinal_lesions');
            $table->enum('brain_atrophy', ['none', 'mild', 'moderate', 'severe'])->nullable()->comment('lookup:brain_atrophy');
            $table->enum('radiological_activity', ['inactive', 'active', 'unclear'])->nullable()->comment('lookup:radiological_activity');
            $table->date('compared_to_date')->nullable();
            $table->text('conclusion')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_mri_patient');
            $table->index(['patient_id', 'scan_date'], 'idx_mri_date');
            $table->foreign('patient_id', 'fk_mri_patient')->references('id')->on('patients');
            $table->foreign(['relapse_id', 'patient_id'], 'fk_mri_relapse')->references(['id', 'patient_id'])->on('relapses');
            $table->foreign('created_by', 'fk_mri_user')->references('id')->on('users');
        });
        DB::statement('ALTER TABLE mri_scans ADD CONSTRAINT ck_mri_compared CHECK (compared_to_date < scan_date)');

        Schema::create('mri_regions', function (Blueprint $table) {
            $table->unsignedBigInteger('mri_id');
            $table->enum('region', ['brain', 'cervical_cord', 'thoracic_cord', 'orbits'])->comment('lookup:mri_region');
            $table->primary(['mri_id', 'region']);
            $table->foreign('mri_id', 'fk_region_mri')->references('id')->on('mri_scans')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('mri_regions');
        Schema::dropIfExists('mri_scans');
    }
};
