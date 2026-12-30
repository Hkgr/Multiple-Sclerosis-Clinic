<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * 2.2 لقاح أخذه المريض: سطر لكل لقاح (المفتاح patient_id + vaccine). يُكتب عبر Audited::replaceList.
 * تاريخ آخر جرعة ورقمها والملاحظات تفاصيل تاريخية اختيارية تبقى مع اللقاح ما دام مختاراً.
 */
class PatientVaccine extends Model
{
    /** التفاصيل التي تبقى كما حُفظت إن لم يرسلها الطلب */
    public const DETAILS = ['last_dose_date', 'dose_number', 'reaction_notes'];

    protected $primaryKey = 'patient_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['vaccine', 'vaccine_other', 'last_dose_date', 'dose_number', 'reaction_notes'];

    /** قرار تغيير اسم «أخرى» المحفوظ بتفاصيل: تصحيح الاسم مع الاحتفاظ بها، أو لقاح مختلف تُزال تفاصيل سابقه */
    public const OTHER_CHANGES = ['rename', 'replace'];

    public function hasDetails(): bool
    {
        return collect(self::DETAILS)->contains(fn ($column) => $this->getAttribute($column) !== null);
    }

    /**
     * بصمة قائمة لقاحات المريض كما هي (أسطر محفوظة أو مرسلة): الحفظ يُقبل على البصمة التي رآها المستخدم فقط.
     *
     * @param  iterable<self|array<string, mixed>>  $rows
     */
    public static function revision(iterable $rows): string
    {
        $columns = (new self)->getFillable();
        $normalized = collect($rows)
            ->map(fn ($row) => $row instanceof self ? $row->attributesToArray() : $row)
            ->map(fn (array $row) => array_map(fn ($column) => isset($row[$column]) ? (string) $row[$column] : null, $columns))
            ->sortBy(fn (array $row) => $row[0])
            ->values()
            ->all();

        return hash('sha256', json_encode($normalized, JSON_UNESCAPED_UNICODE));
    }
}
