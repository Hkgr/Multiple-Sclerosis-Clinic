<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** نتيجة تحليل واحد. تُكتب عبر Audited::replaceList */
class LabResult extends Model
{
    protected $primaryKey = 'panel_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['test_id', 'numeric_value', 'qualitative_result', 'text_value'];

    protected function casts(): array
    {
        return ['numeric_value' => 'float'];
    }

    public function test(): BelongsTo
    {
        return $this->belongsTo(LabTest::class);
    }
}
