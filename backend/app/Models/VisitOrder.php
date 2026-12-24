<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** سطر من قائمة ضمن الزيارة. يُكتب عبر Audited::replaceList */
class VisitOrder extends Model
{
    protected $table = 'visit_orders';

    protected $primaryKey = 'visit_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $fillable = ['order_type', 'details'];
}
