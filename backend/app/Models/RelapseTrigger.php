<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن الانتكاسة (عامل محرّض). يُكتب عبر Audited::replaceList */
class RelapseTrigger extends Model
{
    protected $table = 'relapse_triggers';

    protected $primaryKey = 'relapse_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['trigger_factor', 'details'];
}
