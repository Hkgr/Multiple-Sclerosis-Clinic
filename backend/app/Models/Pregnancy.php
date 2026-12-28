<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 2.3 سجل لكل حمل */
class Pregnancy extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const ONGOING = 'ongoing';

    protected $guarded = [];

    protected function casts(): array
    {
        return array_fill_keys(['pregnancy_start_date', 'treatment_stop_date', 'treatment_resume_date'], 'date:Y-m-d')
            + array_fill_keys(['exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3'], 'boolean');
    }

    /** العلاج وقت الحمل. اسمه يبقى ظاهراً ولو حُذف سجله */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }
}
