<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const OLD = ['scheduled', 'completed', 'missed', 'cancelled'];

    public function up(): void
    {
        // جدول "زيارات اليوم": في الانتظار، مع الطبيب، ونوع الزيارة قبل حدوثها
        Schema::table('appointments', function (Blueprint $table) {
            $table->enum('status', [...self::OLD, 'waiting', 'with_doctor'])->default('scheduled')->comment('lookup:appointment_status')->change();
            $table->enum('visit_type', ['first', 'follow_up', 'urgent'])->nullable()->after('appointment_type')->comment('lookup:visit_type');
            $table->unsignedBigInteger('visit_id')->nullable()->after('status')->comment('الزيارة التي تمت في هذا الموعد');
            $table->unique('visit_id', 'uq_appointment_visit_done');
            $table->foreign(['visit_id', 'patient_id'], 'fk_appointment_visit_done')->references(['id', 'patient_id'])->on('visits');
        });
    }

    public function down(): void
    {
        DB::table('appointments')->whereNotIn('status', self::OLD)->update(['status' => 'scheduled']);
        Schema::table('appointments', function (Blueprint $table) {
            $table->dropForeign('fk_appointment_visit_done');
            $table->dropIndex('fk_appointment_visit_done'); // يبقى بعد حذف المفتاح ويمنع إعادة التشغيل
            $table->dropUnique('uq_appointment_visit_done');
        });
        Schema::table('appointments', function (Blueprint $table) {
            $table->dropColumn(['visit_type', 'visit_id']);
            $table->enum('status', self::OLD)->default('scheduled')->comment('lookup:appointment_status')->change();
        });
    }
};
