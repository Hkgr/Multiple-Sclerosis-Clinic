<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن التسريبة. يُكتب عبر Audited::replaceList */
class InfusionReaction extends Model
{
    protected $table = 'infusion_reactions';

    protected $primaryKey = 'infusion_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['reaction', 'details'];
}
