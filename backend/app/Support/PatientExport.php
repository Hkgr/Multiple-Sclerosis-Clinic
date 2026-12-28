<?php

namespace App\Support;

use App\Models\Patient;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * تصدير قائمة المرضى CSV: نفس أعمدة الجدول في الواجهة، بالتسميات العربية.
 *
 * - UTF-8 مع BOM حتى يفتحه Excel بالعربية صحيحة.
 * - الرقم الوطني مخفي دائماً (آخر 3 محارف فقط): الملف يخرج من النظام.
 * - الخلايا التي تبدأ بـ = + - @ تُسبق بـ ' حتى لا يُنفّذها برنامج الجداول كصيغة.
 */
class PatientExport
{
    /** مفاتيح الأعمدة كما في الواجهة. المريض (الرمز والاسم وآخر الرقم الوطني) دائماً أولاً */
    public const COLUMNS = ['sex_age', 'diagnosis', 'hospital', 'registered', 'follow_up'];

    private const HEADINGS = [
        'patient' => ['رمز المريض', 'الاسم الكامل', 'الرقم الوطني (آخر 3)'],
        'sex_age' => ['الجنس', 'سنة الميلاد', 'العمر'],
        'diagnosis' => ['التشخيص', 'نمط التصلب المتعدد'],
        'hospital' => ['المستشفى'],
        'registered' => ['تاريخ التسجيل'],
        'follow_up' => ['حالة المتابعة'],
    ];

    public static function csv(Builder $query, array $columns, string $filename): StreamedResponse
    {
        $columns = ['patient', ...array_values(array_intersect(self::COLUMNS, $columns))];
        $labels = self::labels();
        $hospitals = DB::table('hospitals')->pluck('name_ar', 'id');
        $year = (int) Clinic::today()->format('Y');

        return response()->streamDownload(function () use ($query, $columns, $labels, $hospitals, $year) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, array_merge(...array_map(fn ($column) => self::HEADINGS[$column], $columns)), escape: '');

            foreach ($query->lazy(500) as $patient) {
                $row = [];
                foreach ($columns as $column) {
                    array_push($row, ...self::cells($column, $patient, $labels, $hospitals, $year));
                }
                fputcsv($out, array_map(self::safe(...), $row), escape: '');
            }

            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Cache-Control' => 'no-store, private',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private static function cells(string $column, Patient $patient, array $labels, $hospitals, int $year): array
    {
        $label = fn (string $category, ?string $code) => $code === null ? '' : ($labels[$category][$code] ?? $code);
        $diagnosis = $patient->currentDiagnosis;

        return match ($column) {
            'patient' => [$patient->code, $patient->full_name, $patient->nationalIdTail() ? '***'.$patient->nationalIdTail() : ''],
            'sex_age' => [$label('sex', $patient->sex), $patient->birth_year ?? '', $patient->birth_year ? $year - $patient->birth_year : ''],
            'diagnosis' => [
                $diagnosis ? ($diagnosis->diagnosis === 'other' ? ($diagnosis->diagnosis_other ?? $label('diagnosis', 'other')) : $label('diagnosis', $diagnosis->diagnosis)) : '',
                $diagnosis ? $label('phenotype', $diagnosis->phenotype) : '',
            ],
            'hospital' => [$hospitals[$patient->hospital_id] ?? ''],
            // بدقة التاريخ المعروفة: 2024-03-15، أو 2024-03، أو 2024
            'registered' => [match ($patient->registration_date_precision) {
                'year' => $patient->registration_date->format('Y'),
                'month' => $patient->registration_date->format('Y-m'),
                default => $patient->registration_date->toDateString(),
            }],
            'follow_up' => [$label('follow_up_status', $patient->follow_up_status)],
        };
    }

    /** @return array<string, array<string, string>> */
    private static function labels(): array
    {
        return DB::table('lookup_options')->whereIn('category', ['sex', 'diagnosis', 'phenotype', 'follow_up_status'])->get(['category', 'code', 'label_ar'])
            ->groupBy('category')->map(fn ($rows) => $rows->pluck('label_ar', 'code')->all())->all();
    }

    /** حماية من حقن الصيغ في Excel وما يشبهه */
    private static function safe(mixed $value): string
    {
        $text = (string) $value;

        return preg_match('/^[=+\-@\t\r]/', $text) ? "'".$text : $text;
    }
}
