<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Arr;

class Diagnosis extends Model
{
    use Audited, HasCreator;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'diagnosis_date' => 'date:Y-m-d',
            'dis_met' => 'boolean',
            'is_current' => 'boolean',
        ];
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class);
    }

    public function findings(): HasMany
    {
        return $this->hasMany(DiagnosisFinding::class);
    }

    /**
     * بصمة حالة التشخيص المحفوظة: حقوله وأسسه وكونه الحالي. أي تعديل أو تشخيص حالي جديد يغيّرها.
     * التصحيح (PUT) يرسل البصمة التي رآها عند فتح النموذج، فلا يكتب فوق تغيير لم يره (409).
     * تُحسب من السجل كما هو في قاعدة البيانات (لا من نموذج عُدّل في الذاكرة).
     */
    public function revision(): string
    {
        // المحمّلة مسبقاً مع الملف تكفي (لا استعلام لكل تشخيص)
        $findings = ($this->relationLoaded('findings') ? $this->findings : $this->findings()->get())
            ->map(fn (DiagnosisFinding $row) => [$row->category, $row->code, $row->details])
            ->sortBy(fn (array $row) => json_encode($row))->values()->all();
        $fields = Arr::except($this->getAttributes(), ['created_at', 'updated_at', 'created_by']);
        $fields = array_map(fn ($value) => $value === null ? null : (string) (is_bool($value) ? (int) $value : $value), $fields);
        ksort($fields);

        return hash('sha256', json_encode([$fields, $findings], JSON_UNESCAPED_UNICODE));
    }
}
