<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة اختيار متعدد. يُكتب عبر Audited::replaceList */
class PatientComorbidity extends Model
{
    protected $table = 'patient_comorbidities';

    protected $primaryKey = 'patient_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['comorbidity', 'details'];
}
