<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Diagnosis extends Model
{
    use Audited, HasCreator;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'diagnosis_date' => 'date:Y-m-d',
            'dis_met' => 'boolean',
            'is_current' => 'boolean',
        ];
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class);
    }

    public function findings(): HasMany
    {
        return $this->hasMany(DiagnosisFinding::class);
    }
}
