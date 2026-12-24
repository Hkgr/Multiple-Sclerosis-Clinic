<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 2.1 و 3.3 و 5.3 التحاليل المخبرية
        Schema::create('lab_panels', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->date('panel_date');
            $table->enum('context', ['pre_treatment', 'infusion', 'routine', 'other'])->comment('lookup:lab_context');
            $table->unsignedBigInteger('treatment_id')->nullable()->comment('العلاج الذي أُجريت الفحوص قبله');
            $table->unsignedBigInteger('infusion_id')->nullable();
            $table->boolean('recent_infection')->nullable()->comment('عدوى حديثة قبل بدء العلاج');
            $table->string('recent_infection_details', 255)->nullable();
            $table->text('other_tests')->nullable();
            $table->text('interpretation')->nullable()->comment('التفسير والإجراء');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_panel_patient');
            $table->index(['patient_id', 'panel_date'], 'idx_panel_date');
            $table->foreign('patient_id', 'fk_panel_patient')->references('id')->on('patients');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_panel_treatment')->references(['id', 'patient_id'])->on('treatments');
            $table->foreign(['infusion_id', 'patient_id'], 'fk_panel_infusion')->references(['id', 'patient_id'])->on('infusions');
            $table->foreign('created_by', 'fk_panel_user')->references('id')->on('users');
        });

        Schema::create('lab_results', function (Blueprint $table) {
            $table->unsignedBigInteger('panel_id');
            $table->unsignedBigInteger('test_id');
            $table->decimal('numeric_value', 10, 3)->nullable();
            $table->enum('qualitative_result', ['negative', 'positive', 'not_done'])->nullable()->comment('lookup:test_result');
            $table->string('text_value', 255)->nullable();
            $table->primary(['panel_id', 'test_id']);
            $table->foreign('panel_id', 'fk_result_panel')->references('id')->on('lab_panels')->cascadeOnDelete();
            $table->foreign('test_id', 'fk_result_test')->references('id')->on('lab_tests');
        });
        DB::statement('ALTER TABLE lab_results ADD CONSTRAINT ck_result_value CHECK (numeric_value IS NOT NULL OR qualitative_result IS NOT NULL OR text_value IS NOT NULL)');
        DB::statement('ALTER TABLE lab_results ADD CONSTRAINT ck_result_positive CHECK (numeric_value >= 0)');
        DB::statement("ALTER TABLE lab_results ADD CONSTRAINT ck_result_not_done CHECK (numeric_value IS NULL OR qualitative_result IS NULL OR qualitative_result <> 'not_done')");
    }

    public function down(): void
    {
        Schema::dropIfExists('lab_results');
        Schema::dropIfExists('lab_panels');
    }
};
