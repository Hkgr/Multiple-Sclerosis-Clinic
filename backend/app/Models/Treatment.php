<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 3.1 العلاج المعدِّل لسير المرض */
class Treatment extends Model
{
    use Audited, HasCreator, SoftDeletes;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'start_date' => 'date:Y-m-d',
            'stop_date' => 'date:Y-m-d',
            'edss_at_start' => 'float',
            'is_current' => 'boolean',
        ];
    }

    public function medication(): BelongsTo
    {
        return $this->belongsTo(Medication::class);
    }

    public function rituximab(): HasOne
    {
        return $this->hasOne(RituximabProfile::class);
    }

    public function infusions(): HasMany
    {
        return $this->hasMany(Infusion::class);
    }
}
