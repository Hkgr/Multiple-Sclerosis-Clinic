<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Medication extends Model
{
    public const RITUXIMAB = 'Rituximab';

    public const OTHER = 'Other';

    public $timestamps = false;
}
