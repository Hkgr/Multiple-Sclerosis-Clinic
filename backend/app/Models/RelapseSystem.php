<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن الانتكاسة (جهاز عصبي متأثر). يُكتب عبر Audited::replaceList */
class RelapseSystem extends Model
{
    protected $table = 'relapse_systems';

    protected $primaryKey = 'relapse_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['neuro_system', 'details'];
}
