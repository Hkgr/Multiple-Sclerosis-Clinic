<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('appointments', function (Blueprint $table) {
            $table->unsignedBigInteger('infusion_id')->nullable()->after('visit_id')->comment('التسريبة التي تمت في هذا الموعد');
            $table->unique('infusion_id', 'uq_appointment_infusion_done');
            $table->foreign(['infusion_id', 'patient_id'], 'fk_appointment_infusion_done')->references(['id', 'patient_id'])->on('infusions');
        });
    }

    public function down(): void
    {
        Schema::table('appointments', function (Blueprint $table) {
            $table->dropForeign('fk_appointment_infusion_done');
            $table->dropIndex('fk_appointment_infusion_done'); // يبقى بعد حذف المفتاح ويمنع إعادة التشغيل
            $table->dropUnique('uq_appointment_infusion_done');
        });
        Schema::table('appointments', fn (Blueprint $table) => $table->dropColumn('infusion_id'));
    }
};
