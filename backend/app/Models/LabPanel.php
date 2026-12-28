<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 2.1 و 5.3 تحاليل تاريخ واحد: قبل العلاج أو يوم التسريب أو مراقبة دورية */
class LabPanel extends Model
{
    use Audited, HasCreator, SoftDeletes;

    /**
     * أكبر قيمة مقبولة بوحدة السجل. ليست حدوداً طبية: تكشف الخطأ في الوحدة،
     * مثل الخضاب 120 (g/L) بدل 12 (g/dL)، والصفيحات 250000 بدل 250.
     */
    public const MAX = [
        'WBC' => 1000, 'ANC' => 1000, 'ALC' => 1000, 'HB' => 30, 'PLT' => 5000, 'IGG' => 150, 'CREATININE' => 40,
    ];

    public const MAX_OTHER = 100000;

    protected $guarded = [];

    protected function casts(): array
    {
        return ['panel_date' => 'date:Y-m-d', 'recent_infection' => 'boolean'];
    }

    public function results(): HasMany
    {
        return $this->hasMany(LabResult::class, 'panel_id');
    }
}
