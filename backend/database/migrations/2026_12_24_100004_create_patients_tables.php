<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1.1 البيانات الأساسية
        Schema::create('patients', function (Blueprint $table) {
            $table->id();
            $table->string('national_id', 30)->comment('الرقم الوطني = كود المريض. العلاقات تستخدم id لذلك يمكن تصحيحه');
            $table->unsignedBigInteger('hospital_id');
            $table->date('registration_date');
            $table->string('full_name', 150);
            $table->string('phone', 30)->nullable();
            $table->string('relative_phone', 30)->nullable();
            $table->enum('governorate', [
                'damascus', 'rif_dimashq', 'aleppo', 'idlib', 'homs', 'hama', 'latakia', 'tartus',
                'deir_ez_zor', 'raqqa', 'hasakah', 'daraa', 'suwayda', 'quneitra',
            ])->nullable()->comment('lookup:governorate');
            $table->enum('area_type', ['city', 'countryside'])->nullable()->comment('lookup:area_type');
            $table->unsignedSmallInteger('birth_year')->nullable();
            $table->unsignedTinyInteger('birth_month')->nullable();
            $table->enum('sex', ['male', 'female'])->comment('lookup:sex');
            $table->enum('marital_status', ['single', 'married', 'divorced', 'widowed'])->nullable()->comment('lookup:marital_status');
            $table->enum('education_level', [
                'illiterate', 'primary', 'preparatory', 'secondary', 'university', 'postgraduate',
            ])->nullable()->comment('lookup:education_level');
            $table->string('occupation', 100)->nullable();
            $table->enum('employment_status', [
                'employed', 'unemployed_disease', 'unemployed_other', 'student', 'housewife', 'retired',
            ])->nullable()->comment('lookup:employment_status');
            $table->enum('smoking_status', ['never', 'former', 'current'])->nullable()->comment('lookup:smoking_status');
            $table->decimal('pack_years', 5, 1)->unsigned()->nullable();
            $table->decimal('height_cm', 4, 1)->unsigned()->nullable();
            $table->decimal('weight_kg', 4, 1)->unsigned()->nullable()->comment('عند التسجيل');
            $table->enum('ebv_history', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->enum('family_history_ms', ['yes', 'no', 'unknown'])->nullable()->comment('lookup:yes_no_unknown');
            $table->boolean('research_consent')->nullable();
            $table->date('consent_date')->nullable();
            $table->boolean('no_comorbidities')->nullable()->comment('1 = سُئل ولا يوجد أمراض مرافقة');
            $table->boolean('no_known_allergies')->nullable()->comment('1 = سُئل ولا توجد حساسية دوائية');
            $table->enum('reproductive_status', [
                'not_pregnant', 'planning', 'pregnant', 'breastfeeding',
            ])->nullable()->comment('lookup:reproductive_status');
            $table->enum('follow_up_status', [
                'active', 'lost_to_follow_up', 'transferred', 'deceased',
            ])->default('active')->comment('lookup:follow_up_status');
            $table->date('follow_up_status_date')->nullable();
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->unique('national_id', 'uq_patients_national_id');
            $table->unique(['id', 'sex'], 'uq_patients_sex'); // يستخدمه pregnancies
            $table->index('full_name', 'idx_patients_name');
            $table->index('phone', 'idx_patients_phone');
            $table->foreign('created_by', 'fk_patients_user')->references('id')->on('users');
            $table->foreign('hospital_id', 'fk_patients_hospital')->references('id')->on('hospitals');
        });
        DB::statement("ALTER TABLE patients ADD CONSTRAINT ck_patients_national_id CHECK (TRIM(national_id) <> '')");
        DB::statement('ALTER TABLE patients ADD CONSTRAINT ck_patients_birth_year CHECK (birth_year BETWEEN 1900 AND 2100)');
        DB::statement('ALTER TABLE patients ADD CONSTRAINT ck_patients_birth_month CHECK (birth_month BETWEEN 1 AND 12)');
        DB::statement("ALTER TABLE patients ADD CONSTRAINT ck_patients_reproductive CHECK (reproductive_status IS NULL OR sex = 'female')");

        Schema::create('patient_comorbidities', function (Blueprint $table) {
            $table->unsignedBigInteger('patient_id');
            $table->enum('comorbidity', [
                'hypertension', 'diabetes', 'thyroid', 'autoimmune_other', 'depression_anxiety',
                'epilepsy', 'migraine', 'cardiac', 'renal', 'hepatic', 'malignancy', 'obesity', 'other',
            ])->comment('lookup:comorbidity');
            $table->string('details', 255)->nullable();
            $table->primary(['patient_id', 'comorbidity']);
            $table->foreign('patient_id', 'fk_comorb_patient')->references('id')->on('patients');
        });

        Schema::create('patient_allergies', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->string('allergen', 150);
            $table->string('reaction', 255)->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->foreign('patient_id', 'fk_allergy_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_allergy_user')->references('id')->on('users');
        });

        // الأدوية الدائمة الأخرى (غير علاج التصلب المتعدد)
        Schema::create('patient_medications', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->string('drug_name', 150);
            $table->string('dose', 150)->nullable();
            $table->boolean('is_current')->default(true);
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->foreign('patient_id', 'fk_patient_med_patient')->references('id')->on('patients');
            $table->foreign('created_by', 'fk_patient_med_user')->references('id')->on('users');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('patient_medications');
        Schema::dropIfExists('patient_allergies');
        Schema::dropIfExists('patient_comorbidities');
        Schema::dropIfExists('patients');
    }
};
