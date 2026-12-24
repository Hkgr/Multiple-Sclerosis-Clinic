<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('visits', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->unsignedBigInteger('hospital_id');
            $table->unsignedBigInteger('doctor_id')->nullable();
            $table->date('visit_date');
            $table->enum('visit_type', ['first', 'follow_up', 'urgent'])->comment('lookup:visit_type');
            $table->unsignedBigInteger('treatment_id')->nullable()->comment('العلاج الحالي وقت الزيارة');
            $table->enum('adherence', ['good', 'partial', 'poor', 'no_treatment'])->nullable()->comment('lookup:visit_adherence');
            $table->decimal('weight_kg', 4, 1)->unsigned()->nullable();
            $table->enum('employment_status', [
                'employed', 'unemployed_disease', 'unemployed_other', 'student', 'housewife', 'retired',
            ])->nullable()->comment('lookup:employment_status');
            $table->enum('smoking_status', ['never', 'former', 'current'])->nullable()->comment('lookup:smoking_status');
            $table->string('most_bothersome_symptom', 255)->nullable();
            $table->enum('disease_status', [
                'stable', 'clinical_activity', 'radiological_activity', 'clinical_radiological_activity',
                'progressive', 'unclear',
            ])->nullable()->comment('lookup:disease_status');
            $table->enum('treatment_decision', [
                'continue', 'start', 'switch', 'stop', 'no_dmt', 'other',
            ])->nullable()->comment('lookup:treatment_decision');
            $table->string('treatment_decision_other', 255)->nullable();
            $table->text('clinical_notes')->nullable()->comment('خطة المتابعة والملاحظات');
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique(['id', 'patient_id'], 'uq_visit_patient');
            $table->index(['patient_id', 'visit_date'], 'idx_visit_date');
            $table->foreign('patient_id', 'fk_visit_patient')->references('id')->on('patients');
            $table->foreign('hospital_id', 'fk_visit_hospital')->references('id')->on('hospitals');
            $table->foreign('doctor_id', 'fk_visit_doctor')->references('id')->on('users');
            $table->foreign('created_by', 'fk_visit_user')->references('id')->on('users');
            $table->foreign(['treatment_id', 'patient_id'], 'fk_visit_treatment')->references(['id', 'patient_id'])->on('treatments');
        });

        Schema::create('visit_answers', function (Blueprint $table) {
            $table->unsignedBigInteger('visit_id');
            $table->enum('question', [
                'relapse_since_last', 'possible_pseudo_relapse', 'clinical_worsening', 'suspected_pira',
                'new_mri', 'dmt_changed', 'treatment_side_effect', 'vaccines_reviewed',
                'reproductive_relevant', 'recent_recurrent_infection',
            ])->comment('lookup:visit_question');
            $table->enum('answer', ['yes', 'no', 'unknown'])->comment('lookup:yes_no_unknown');
            $table->string('notes', 500)->nullable();
            $table->primary(['visit_id', 'question']);
            $table->foreign('visit_id', 'fk_answer_visit')->references('id')->on('visits')->cascadeOnDelete();
        });

        Schema::create('visit_symptoms', function (Blueprint $table) {
            $table->unsignedBigInteger('visit_id');
            $table->enum('symptom', [
                'fatigue', 'cognitive', 'pain', 'spasticity', 'bladder', 'bowel', 'sexual', 'depression',
                'anxiety', 'sleep', 'tremor', 'ataxia', 'dysphagia', 'dysarthria', 'vision', 'gait',
            ])->comment('lookup:symptom');
            $table->unsignedTinyInteger('score')->comment('0 غائب، 1 خفيف، 2 متوسط، 3 شديد');
            $table->primary(['visit_id', 'symptom']);
            $table->foreign('visit_id', 'fk_symptom_visit')->references('id')->on('visits')->cascadeOnDelete();
        });
        DB::statement('ALTER TABLE visit_symptoms ADD CONSTRAINT ck_symptom_score CHECK (score <= 3)');

        Schema::create('visit_orders', function (Blueprint $table) {
            $table->unsignedBigInteger('visit_id');
            $table->enum('order_type', ['mri', 'cbc', 'lft', 'infection_screen', 'other'])->comment('lookup:order_type');
            $table->string('details', 255)->nullable();
            $table->primary(['visit_id', 'order_type']);
            $table->foreign('visit_id', 'fk_order_visit')->references('id')->on('visits')->cascadeOnDelete();
        });

        Schema::create('visit_referrals', function (Blueprint $table) {
            $table->unsignedBigInteger('visit_id');
            $table->enum('specialty', [
                'rehabilitation', 'psychiatry', 'urology', 'ophthalmology', 'pain', 'obgyn', 'other',
            ])->comment('lookup:referral_specialty');
            $table->string('details', 255)->nullable();
            $table->primary(['visit_id', 'specialty']);
            $table->foreign('visit_id', 'fk_referral_visit')->references('id')->on('visits')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('visit_referrals');
        Schema::dropIfExists('visit_orders');
        Schema::dropIfExists('visit_symptoms');
        Schema::dropIfExists('visit_answers');
        Schema::dropIfExists('visits');
    }
};
