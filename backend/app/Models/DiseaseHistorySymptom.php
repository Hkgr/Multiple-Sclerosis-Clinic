<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة اختيار متعدد. يُكتب عبر Audited::replaceList */
class DiseaseHistorySymptom extends Model
{
    protected $table = 'disease_history_symptoms';

    protected $primaryKey = 'patient_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['neuro_system', 'details'];
}
