<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

/**
 * القوائم والبيانات الأساسية التي يحتاجها النظام ليعمل.
 * يمكن تشغيله أكثر من مرة، وعلى السيرفر أيضاً:
 * php artisan db:seed --class=ReferenceDataSeeder --force
 */
class ReferenceDataSeeder extends Seeder
{
    public function run(): void
    {
        DB::transaction(function () {
            $this->seedLookupOptions();

            $data = require __DIR__.'/data/reference_data.php';
            $this->insertMissing('roles', 'code', $data['roles']);
            $this->insertMissing('hospitals', 'code', $data['hospitals']);
            $this->insertMissing('medications', 'name_en', $data['medications']);
            $this->insertMissing('lab_tests', 'code', $data['lab_tests']);
        });
    }

    /** التسميات مصدرها الكود، لذلك تُحدَّث في كل تشغيل. */
    private function seedLookupOptions(): void
    {
        $rows = [];

        foreach (require __DIR__.'/data/lookup_options.php' as $category => $options) {
            foreach ($options as $code => [$labelAr, $labelEn, $sortOrder]) {
                $rows[] = [
                    'category' => $category,
                    'code' => $code,
                    'label_ar' => $labelAr,
                    'label_en' => $labelEn,
                    'sort_order' => $sortOrder,
                ];
            }
        }

        DB::table('lookup_options')->upsert($rows, ['category', 'code'], ['label_ar', 'label_en', 'sort_order']);
    }

    /** يضيف الناقص فقط، حتى لا تضيع تعديلات العيادة على السجلات الموجودة. */
    private function insertMissing(string $table, string $key, array $rows): void
    {
        $existing = DB::table($table)->pluck($key)->all();

        DB::table($table)->insert(
            array_values(array_filter($rows, fn (array $row) => ! in_array($row[$key], $existing, true)))
        );
    }
}
