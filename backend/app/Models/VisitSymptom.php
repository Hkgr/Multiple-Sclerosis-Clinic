<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن الزيارة. يُكتب عبر Audited::replaceList */
class VisitSymptom extends Model
{
    protected $table = 'visit_symptoms';

    protected $primaryKey = 'visit_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['symptom', 'score'];
}
