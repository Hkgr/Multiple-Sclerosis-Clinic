<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1.2 تاريخ المرض   (تاريخ التشخيص في diagnoses، وأول مراجعة = patients.registration_date)
        Schema::create('disease_history', function (Blueprint $table) {
            $table->unsignedBigInteger('patient_id')->primary();
            $table->unsignedSmallInteger('first_symptom_year')->nullable();
            $table->unsignedTinyInteger('first_symptom_month')->nullable();
            $table->enum('first_attack_severity', ['mild', 'moderate', 'severe', 'unknown'])->nullable()->comment('lookup:severity_unknown');
            $table->enum('first_attack_recovery', ['complete', 'partial', 'none', 'unknown'])->nullable()->comment('lookup:recovery');
            $table->enum('prior_dmt', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->unsignedSmallInteger('relapses_before_registration')->nullable();
            $table->unsignedSmallInteger('relapses_12m_before_registration')->nullable();
            $table->timestamps();
            $table->foreign('patient_id', 'fk_history_patient')->references('id')->on('patients');
        });
        DB::statement('ALTER TABLE disease_history ADD CONSTRAINT ck_history_symptom_year CHECK (first_symptom_year BETWEEN 1900 AND 2100)');
        DB::statement('ALTER TABLE disease_history ADD CONSTRAINT ck_history_symptom_month CHECK (first_symptom_month BETWEEN 1 AND 12 AND first_symptom_year IS NOT NULL)');
        DB::statement('ALTER TABLE disease_history ADD CONSTRAINT ck_history_relapses CHECK (relapses_12m_before_registration <= relapses_before_registration)');

        Schema::create('disease_history_symptoms', function (Blueprint $table) {
            $table->unsignedBigInteger('patient_id');
            $table->enum('neuro_system', [
                'visual', 'sensory', 'motor_pyramidal', 'brainstem', 'cerebellar', 'spinal_sphincter',
                'cognitive_psychiatric', 'other',
            ])->comment('lookup:neuro_system');
            $table->string('details', 255)->nullable();
            $table->primary(['patient_id', 'neuro_system']);
            $table->foreign('patient_id', 'fk_history_symptoms')->references('patient_id')->on('disease_history')->cascadeOnDelete();
        });

        // 1.3 و 1.4 التشخيص وأساسه (McDonald 2024) عند تعديل التشخيص يُضاف سطر جديد ويصبح القديم is_current = 0
        Schema::create('diagnoses', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('diagnosis', [
                'ms', 'cis', 'ris', 'nmosd', 'adem', 'mogad', 'isolated_optic_neuritis',
                'isolated_transverse_myelitis', 'other',
            ])->comment('lookup:diagnosis');
            $table->string('diagnosis_other', 150)->nullable();
            $table->date('diagnosis_date')->nullable();
            $table->enum('diagnosis_date_precision', ['day', 'month', 'year'])->default('day')->comment('lookup:date_precision');
            $table->enum('phenotype', ['rrms', 'spms', 'ppms', 'unclassified'])->nullable()->comment('lookup:phenotype');
            $table->enum('disease_activity', ['active', 'inactive', 'unknown'])->nullable()->comment('lookup:disease_activity');
            $table->enum('mcdonald_2024_met', ['yes', 'no', 'not_applicable'])->nullable()->comment('lookup:yes_no_na');
            $table->enum('diagnostic_pathway', [
                'typical_clinical', 'progressive', 'radiological_ris', 'other',
            ])->nullable()->comment('lookup:diagnostic_pathway');
            $table->boolean('dis_met')->nullable()->comment('الانتشار في المكان؛ عدد المناطق /5 يُحسب من diagnosis_findings');
            $table->enum('dit_met', ['yes', 'no', 'not_required'])->nullable()->comment('lookup:dit_met');
            $table->enum('alternatives_excluded', ['yes', 'no', 'incomplete'])->nullable()->comment('lookup:alternatives_excluded');
            $table->text('notes')->nullable();
            $table->boolean('is_current')->default(true);
            $table->unsignedBigInteger('current_patient_id')->virtualAs('IF(is_current = 1, patient_id, NULL)')->comment('يضمن تشخيصاً حالياً واحداً لكل مريض');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->unique('current_patient_id', 'uq_diagnosis_current');
            $table->index(['diagnosis', 'phenotype'], 'idx_diagnosis_type');
            $table->foreign('patient_id', 'fk_diagnosis_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_diagnosis_user')->references('id')->on('users');
        });
        DB::statement("ALTER TABLE diagnoses ADD CONSTRAINT ck_diagnosis_phenotype CHECK (phenotype IS NULL OR diagnosis = 'ms')");
        DB::statement("ALTER TABLE diagnoses ADD CONSTRAINT ck_diagnosis_other CHECK (diagnosis <> 'other' OR diagnosis_other IS NOT NULL)");

        // فحوص 1.4 مع تاريخ لكل فحص. القاعدة تسمح بالتكرار، والنظام ينبّه عند إعادة فحص نتيجته إيجابية
        Schema::create('diagnostic_tests', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->enum('test_type', ['csf_ocb', 'kflc', 'aqp4_igg', 'mog_igg', 'vep', 'oct'])->comment('lookup:diagnostic_test');
            $table->date('test_date')->nullable();
            $table->enum('result', [
                'present', 'absent', 'negative', 'positive', 'normal', 'abnormal', 'not_done',
            ])->nullable()->comment('lookup:diagnostic_test_result');
            $table->enum('method', ['cba', 'elisa', 'other'])->nullable()->comment('lookup:antibody_method');
            $table->decimal('kflc_index', 7, 2)->unsigned()->nullable();
            $table->decimal('rnfl_right_um', 5, 1)->unsigned()->nullable();
            $table->decimal('rnfl_left_um', 5, 1)->unsigned()->nullable();
            $table->string('notes', 500)->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['patient_id', 'test_type', 'test_date'], 'idx_dxtest');
            $table->foreign('patient_id', 'fk_dxtest_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_dxtest_user')->references('id')->on('users');
        });
        DB::statement("ALTER TABLE diagnostic_tests ADD CONSTRAINT ck_dxtest_result CHECK (result IS NULL OR result = 'not_done' OR (test_type = 'csf_ocb' AND result IN ('present','absent')) OR (test_type IN ('aqp4_igg','mog_igg') AND result IN ('negative','positive')) OR (test_type = 'vep' AND result IN ('normal','abnormal')))");
        DB::statement("ALTER TABLE diagnostic_tests ADD CONSTRAINT ck_dxtest_method CHECK (method IS NULL OR test_type IN ('aqp4_igg','mog_igg'))");
        DB::statement("ALTER TABLE diagnostic_tests ADD CONSTRAINT ck_dxtest_kflc CHECK (kflc_index IS NULL OR test_type = 'kflc')");
        DB::statement("ALTER TABLE diagnostic_tests ADD CONSTRAINT ck_dxtest_rnfl CHECK ((rnfl_right_um IS NULL AND rnfl_left_um IS NULL) OR test_type = 'oct')");

        // كل مربعات الاختيار المتعدد في 1.4
        Schema::create('diagnosis_findings', function (Blueprint $table) {
            $table->unsignedBigInteger('diagnosis_id');
            $table->string('category', 40);
            $table->string('code', 40);
            $table->string('details', 255)->nullable();
            $table->primary(['diagnosis_id', 'category', 'code']);
            $table->foreign('diagnosis_id', 'fk_finding_diagnosis')->references('id')->on('diagnoses')->cascadeOnDelete();
            $table->foreign(['category', 'code'], 'fk_finding_option')->references(['category', 'code'])->on('lookup_options');
        });
        DB::statement("ALTER TABLE diagnosis_findings ADD CONSTRAINT ck_finding_category CHECK (category IN ('dx_evidence','dis_region','dit_evidence','dx_supportive','exclusion_test'))");
    }

    public function down(): void
    {
        Schema::dropIfExists('diagnosis_findings');
        Schema::dropIfExists('diagnostic_tests');
        Schema::dropIfExists('diagnoses');
        Schema::dropIfExists('disease_history_symptoms');
        Schema::dropIfExists('disease_history');
    }
};
