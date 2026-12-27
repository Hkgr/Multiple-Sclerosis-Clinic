<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * جواب العيادة: تاريخ التسجيل يكفي بالشهر والسنة. يُحفظ أول يوم من الشهر أو السنة مع الدقة،
 * كما في تاريخ التشخيص. السجلات الموجودة تبقى بتاريخ كامل (day).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('patients', function (Blueprint $table) {
            $table->enum('registration_date_precision', ['day', 'month', 'year'])
                ->default('day')->after('registration_date')->comment('lookup:date_precision');
        });

        DB::statement(<<<'SQL'
            ALTER TABLE patients ADD CONSTRAINT ck_patients_registration_precision CHECK (
              registration_date_precision = 'day'
              OR (registration_date_precision = 'month' AND DAYOFMONTH(registration_date) = 1)
              OR (registration_date_precision = 'year' AND DAYOFYEAR(registration_date) = 1)
            )
            SQL);
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE patients DROP CONSTRAINT ck_patients_registration_precision');

        Schema::table('patients', function (Blueprint $table) {
            $table->dropColumn('registration_date_precision');
        });
    }
};
