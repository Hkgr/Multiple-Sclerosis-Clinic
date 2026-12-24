<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1.5 التقييم العصبي و EDSS  (الأساسي، الزيارات، التسريبات، الانتكاسات)
        Schema::create('neuro_assessments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('patient_id');
            $table->date('assessment_date');
            $table->enum('context', ['baseline', 'visit', 'infusion', 'relapse', 'other'])->comment('lookup:assessment_context');
            $table->unsignedBigInteger('visit_id')->nullable();
            $table->unsignedBigInteger('infusion_id')->nullable();
            $table->unsignedBigInteger('relapse_id')->nullable();
            $table->unsignedBigInteger('assessed_by')->nullable();
            $table->unsignedTinyInteger('fs_pyramidal')->nullable()->comment('0-6');
            $table->unsignedTinyInteger('fs_cerebellar')->nullable()->comment('0-5');
            $table->unsignedTinyInteger('fs_brainstem')->nullable()->comment('0-5');
            $table->unsignedTinyInteger('fs_sensory')->nullable()->comment('0-6');
            $table->unsignedTinyInteger('fs_bowel_bladder')->nullable()->comment('0-6');
            $table->unsignedTinyInteger('fs_visual')->nullable()->comment('0-6');
            $table->unsignedTinyInteger('fs_cerebral')->nullable()->comment('0-5');
            $table->decimal('edss', 3, 1)->nullable()->comment('0 ثم 1.0 إلى 10 بخطوة 0.5');
            $table->unsignedSmallInteger('walking_distance_m')->nullable()->comment('أقصى مسافة بلا راحة أو مساعدة');
            $table->enum('walking_aid', [
                'none', 'cane', 'bilateral_walker', 'wheelchair_self', 'wheelchair_bedridden',
            ])->nullable()->comment('lookup:walking_aid');
            $table->unsignedTinyInteger('power_upper_right')->nullable();
            $table->unsignedTinyInteger('power_upper_left')->nullable();
            $table->unsignedTinyInteger('power_lower_right')->nullable();
            $table->unsignedTinyInteger('power_lower_left')->nullable();
            $table->decimal('visual_acuity_right', 3, 2)->unsigned()->nullable()->comment('كسر عشري، 1.0 = 6/6');
            $table->decimal('visual_acuity_left', 3, 2)->unsigned()->nullable();
            $table->boolean('rapd')->nullable();
            $table->enum('color_vision_right', ['normal', 'impaired'])->nullable()->comment('lookup:color_vision');
            $table->enum('color_vision_left', ['normal', 'impaired'])->nullable()->comment('lookup:color_vision');
            $table->unsignedSmallInteger('t25fw_steps')->nullable()->comment('عدد الخطوات حسب جواب العيادة');
            $table->decimal('t25fw_trial1_sec', 5, 1)->unsigned()->nullable()->comment('بالثواني كما في النموذج الورقي (بانتظار تأكيد العيادة)');
            $table->decimal('t25fw_trial2_sec', 5, 1)->unsigned()->nullable();
            $table->boolean('t25fw_unable')->default(false)->comment('غير قادر على الإجراء');
            $table->unsignedTinyInteger('sdmt_correct')->nullable();
            $table->enum('phq9_severity', [
                'minimal', 'mild', 'moderate', 'moderately_severe', 'severe',
            ])->nullable()->comment('lookup:phq9_severity');
            $table->text('notes')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->timestamps();
            $table->softDeletes();
            $table->index(['patient_id', 'assessment_date'], 'idx_assessment_date');
            $table->foreign('patient_id', 'fk_assess_patient')->references('id')->on('patients');
            $table->foreign(['visit_id', 'patient_id'], 'fk_assess_visit')->references(['id', 'patient_id'])->on('visits');
            $table->foreign(['infusion_id', 'patient_id'], 'fk_assess_infusion')->references(['id', 'patient_id'])->on('infusions');
            $table->foreign(['relapse_id', 'patient_id'], 'fk_assess_relapse')->references(['id', 'patient_id'])->on('relapses');
            $table->foreign('assessed_by', 'fk_assess_by')->references('id')->on('users');
            $table->foreign('created_by', 'fk_assess_user')->references('id')->on('users');
        });
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_assess_edss CHECK (edss = 0 OR (edss BETWEEN 1 AND 10 AND MOD(edss * 10, 5) = 0))');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_pyramidal CHECK (fs_pyramidal <= 6)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_cerebellar CHECK (fs_cerebellar <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_brainstem CHECK (fs_brainstem <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_sensory CHECK (fs_sensory <= 6)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_bowel_bladder CHECK (fs_bowel_bladder <= 6)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_visual CHECK (fs_visual <= 6)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_fs_cerebral CHECK (fs_cerebral <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_power_ur CHECK (power_upper_right <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_power_ul CHECK (power_upper_left <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_power_lr CHECK (power_lower_right <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_power_ll CHECK (power_lower_left <= 5)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_sdmt CHECK (sdmt_correct <= 110)');
        DB::statement('ALTER TABLE neuro_assessments ADD CONSTRAINT ck_t25fw_unable CHECK (t25fw_unable = 0 OR (t25fw_steps IS NULL AND t25fw_trial1_sec IS NULL AND t25fw_trial2_sec IS NULL))');
    }

    public function down(): void
    {
        Schema::dropIfExists('neuro_assessments');
    }
};
