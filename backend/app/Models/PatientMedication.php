<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** الأدوية الدائمة الأخرى (غير علاج التصلب المتعدد). */
class PatientMedication extends Model
{
    use Audited, HasCreator, SoftDeletes;

    protected $fillable = ['drug_name', 'dose', 'is_current'];

    protected $attributes = ['is_current' => true];

    protected function casts(): array
    {
        return ['is_current' => 'boolean'];
    }
}
