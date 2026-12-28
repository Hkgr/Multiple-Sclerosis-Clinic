<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** 2.2 لقاح أخذه المريض. يُكتب عبر Audited::replaceList */
class PatientVaccine extends Model
{
    protected $primaryKey = 'patient_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['vaccine', 'vaccine_other', 'last_dose_date', 'dose_number', 'reaction_notes'];
}
