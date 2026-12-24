<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // النظام والقوائم المرجعية
        Schema::create('lookup_options', function (Blueprint $table) {
            $table->string('category', 40);
            $table->string('code', 40);
            $table->string('label_ar', 150);
            $table->string('label_en', 150);
            $table->unsignedSmallInteger('sort_order')->default(0);
            $table->primary(['category', 'code']);
        });

        Schema::create('roles', function (Blueprint $table) {
            $table->id();
            $table->string('code', 30)->unique();
            $table->string('name_ar', 60);
            $table->string('name_en', 60);
        });

        Schema::create('hospitals', function (Blueprint $table) {
            $table->id();
            $table->string('code', 30)->unique();
            $table->string('name_ar', 100);
            $table->string('name_en', 100);
        });

        Schema::create('medications', function (Blueprint $table) {
            $table->id();
            $table->string('name_en', 100)->unique();
            $table->string('name_ar', 100);
            $table->enum('route', ['oral', 'sc', 'im', 'iv', 'other'])->comment('lookup:medication_route');
            $table->boolean('is_active')->default(true);
        });

        Schema::create('lab_tests', function (Blueprint $table) {
            $table->id();
            $table->string('code', 30)->unique();
            $table->string('name_ar', 100);
            $table->string('name_en', 100);
            $table->string('unit', 20)->nullable();
            $table->enum('result_type', ['numeric', 'qualitative', 'text'])->comment('lookup:lab_result_type');
            $table->unsignedSmallInteger('sort_order')->default(0);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('lab_tests');
        Schema::dropIfExists('medications');
        Schema::dropIfExists('hospitals');
        Schema::dropIfExists('roles');
        Schema::dropIfExists('lookup_options');
    }
};
