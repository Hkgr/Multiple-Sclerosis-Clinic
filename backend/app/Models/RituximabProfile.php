<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use Illuminate\Database\Eloquent\Model;

/** 3.2 ملف Rituximab: واحد لكل علاج Rituximab */
class RituximabProfile extends Model
{
    use Audited;

    protected $primaryKey = 'treatment_id';

    public $incrementing = false;

    public $timestamps = false;

    protected $guarded = [];

    protected function casts(): array
    {
        return ['weight_at_start_kg' => 'float'];
    }
}
