<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

class Visit extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const LISTS = ['answers', 'symptoms', 'orders', 'referrals'];

    protected $guarded = [];

    protected function casts(): array
    {
        return ['visit_date' => 'date:Y-m-d', 'weight_kg' => 'float'];
    }

    public function doctor(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function answers(): HasMany
    {
        return $this->hasMany(VisitAnswer::class);
    }

    public function symptoms(): HasMany
    {
        return $this->hasMany(VisitSymptom::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(VisitOrder::class);
    }

    public function referrals(): HasMany
    {
        return $this->hasMany(VisitReferral::class);
    }

    public function assessment(): HasOne
    {
        return $this->hasOne(NeuroAssessment::class);
    }

    /** الموعد القادم الذي حددته هذه الزيارة */
    /** الموعد الذي أكملته هذه الزيارة */
    public function appointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'visit_id');
    }

    public function nextAppointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'source_visit_id')->where('status', '<>', 'cancelled')->latest('id');
    }
}
