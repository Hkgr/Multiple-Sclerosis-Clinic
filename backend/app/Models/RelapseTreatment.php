<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * علاج انتكاسة (لا العلاج المعدّل للمرض). الجرعة (ملغ/يوم) والمدة اختياريتان، لكل علاج وحده، ولا تُنسخان من علاج إلى آخر.
 * يُكتب عبر Audited::replaceList.
 */
class RelapseTreatment extends Model
{
    protected $table = 'relapse_treatments';

    protected $primaryKey = 'relapse_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['therapy', 'dose_mg_per_day', 'duration_days', 'details'];

    /** للمقارنة في replaceList: القيمة نفسها لا تُعدّ تغييراً لاختلاف تمثيلها (500 و"500.0") */
    protected function casts(): array
    {
        return ['dose_mg_per_day' => 'float', 'duration_days' => 'integer'];
    }
}
