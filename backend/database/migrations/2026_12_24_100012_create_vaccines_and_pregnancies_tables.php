<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 2.2 اللقاحات   2.3 الحمل سطر لكل لقاح أخذه المريض (اختيار من قائمة)؛ التفاصيل اختيارية
        Schema::create('patient_vaccines', function (Blueprint $table) {
            $table->unsignedBigInteger('patient_id');
            $table->enum('vaccine', ['influenza', 'covid19', 'hepatitis_b', 'pneumococcal', 'vzv', 'other'])->comment('lookup:vaccine');
            $table->string('vaccine_other', 100)->nullable();
            $table->date('last_dose_date')->nullable();
            $table->unsignedTinyInteger('dose_number')->nullable();
            $table->string('reaction_notes', 500)->nullable();
            $table->primary(['patient_id', 'vaccine']);
            $table->foreign('patient_id', 'fk_vaccine_patient')->references('id')->on('patients');
        });
        DB::statement("ALTER TABLE patient_vaccines ADD CONSTRAINT ck_vaccine_other CHECK (vaccine <> 'other' OR vaccine_other IS NOT NULL)");

        Schema::create('pregnancies', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            // دائماً female. مع المفتاح (patient_id, patient_sex) يمنع تسجيل حمل لذكر، بلا trigger
            $table->enum('patient_sex', ['male', 'female'])->default('female')->comment('lookup:sex');
            $table->date('pregnancy_start_date')->nullable();
            $table->unsignedBigInteger('treatment_id')->nullable()->comment('العلاج وقت الحمل');
            $table->date('treatment_stop_date')->nullable();
            $table->boolean('exposure_trimester_1')->nullable()->comment('الثلاثة = 0 تعني: لا تعرض');
            $table->boolean('exposure_trimester_2')->nullable();
            $table->boolean('exposure_trimester_3')->nullable();
            $table->enum('outcome', [
                'live_birth', 'miscarriage', 'therapeutic_abortion', 'ectopic', 'stillbirth', 'ongoing',
            ])->nullable()->comment('lookup:pregnancy_outcome');
            $table->enum('relapse_12m_postpartum', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->date('treatment_resume_date')->nullable();
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->foreign(['patient_id', 'patient_sex'], 'fk_pregnancy_patient')->references(['id', 'sex'])->on('patients');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_pregnancy_treatment')->references(['id', 'patient_id'])->on('treatments');
            $table->foreign('created_by', 'fk_pregnancy_user')->references('id')->on('users');
        });
        DB::statement("ALTER TABLE pregnancies ADD CONSTRAINT ck_pregnancy_female CHECK (patient_sex = 'female')");
    }

    public function down(): void
    {
        Schema::dropIfExists('pregnancies');
        Schema::dropIfExists('patient_vaccines');
    }
};
