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

    /** القيمة كما تُعرض وتُرسل: من عمود نوع التحليل، أو not_done لتحليل رقمي يقبل «لم يُجرَ» (LabTest::NOT_DONE) */
    public function value(): float|string|null
    {
        return $this->{$this->test->valueColumn()} ?? $this->qualitative_result;
    }

    public function test(): BelongsTo
    {
        return $this->belongsTo(LabTest::class);
    }
}
