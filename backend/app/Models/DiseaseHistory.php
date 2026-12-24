<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class DiseaseHistory extends Model
{
    use Audited;

    protected $table = 'disease_history';

    protected $primaryKey = 'patient_id';

    public $incrementing = false;

    protected $guarded = [];

    public function symptoms(): HasMany
    {
        return $this->hasMany(DiseaseHistorySymptom::class, 'patient_id', 'patient_id');
    }
}
