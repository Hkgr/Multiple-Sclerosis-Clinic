<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن الزيارة. يُكتب عبر Audited::replaceList */
class VisitAnswer extends Model
{
    protected $table = 'visit_answers';

    protected $primaryKey = 'visit_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['question', 'answer', 'notes'];
}
