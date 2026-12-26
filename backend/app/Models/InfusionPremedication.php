<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن التسريبة. يُكتب عبر Audited::replaceList */
class InfusionPremedication extends Model
{
    protected $table = 'infusion_premedications';

    protected $primaryKey = 'infusion_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['premedication', 'details'];
}
