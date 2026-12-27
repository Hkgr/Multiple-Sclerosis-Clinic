<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** القيد السابق كان يرفض كل تاريخ المرض إذا لم تُعرف سنة أول عرض. المطلوب: لا شهر بلا سنة. */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('ALTER TABLE disease_history DROP CONSTRAINT ck_history_symptom_month');
        DB::statement('ALTER TABLE disease_history ADD CONSTRAINT ck_history_symptom_month CHECK (first_symptom_month IS NULL OR (first_symptom_month BETWEEN 1 AND 12 AND first_symptom_year IS NOT NULL))');
    }

    public function down(): void
    {
        // القيد القديم خطأ، وإعادته تفشل مع السجلات التي حُفظت بلا سنة
    }
};
