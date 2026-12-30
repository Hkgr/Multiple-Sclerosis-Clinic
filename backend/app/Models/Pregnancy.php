<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

/** 2.3 سجل لكل حمل */
class Pregnancy extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const ONGOING = 'ongoing';

    private const REVISION_SKIP = ['created_at', 'updated_at', 'created_by', 'deleted_at'];

    protected $guarded = [];

    protected function casts(): array
    {
        return array_fill_keys(['pregnancy_start_date', 'treatment_stop_date', 'treatment_resume_date'], 'date:Y-m-d')
            + array_fill_keys(['exposure_trimester_1', 'exposure_trimester_2', 'exposure_trimester_3'], 'boolean');
    }

    /** بصمة السجل كما هو في القاعدة الآن: التعديل والحذف يرسلانها، ونسخة قديمة تُرفض 409 pregnancy_changed */
    public function revision(): string
    {
        $row = (array) DB::table('pregnancies')->where('id', $this->getKey())->first();
        $values = array_map(fn ($value) => $value === null ? null : (string) $value, array_diff_key($row, array_flip(self::REVISION_SKIP)));

        return hash('sha256', json_encode($values, JSON_UNESCAPED_UNICODE));
    }

    /** العلاج وقت الحمل. اسمه يبقى ظاهراً ولو حُذف سجله */
    public function treatment(): BelongsTo
    {
        return $this->belongsTo(Treatment::class)->withTrashed();
    }
}
