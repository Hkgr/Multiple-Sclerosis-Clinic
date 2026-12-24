<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة اختيار متعدد. يُكتب عبر Audited::replaceList */
class DiagnosisFinding extends Model
{
    protected $table = 'diagnosis_findings';

    protected $primaryKey = 'diagnosis_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['category', 'code', 'details'];
}
