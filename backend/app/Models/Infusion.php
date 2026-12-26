<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

/** 3.3 تسريبة Rituximab */
class Infusion extends Model
{
    use Audited, HasCreator, SoftDeletes;

    public const LISTS = ['premedications', 'reactions', 'actions'];

    protected $guarded = [];

    protected function casts(): array
    {
        return ['infusion_date' => 'date:Y-m-d'] + array_fill_keys([
            'disease_activity_since_last', 'relapse_since_last', 'recent_infection', 'dose_completed',
            'had_reaction', 'was_stopped', 'was_resumed', 'post_infusion_effects',
        ], 'boolean');
    }

    public function premedications(): HasMany
    {
        return $this->hasMany(InfusionPremedication::class);
    }

    public function reactions(): HasMany
    {
        return $this->hasMany(InfusionReaction::class);
    }

    public function actions(): HasMany
    {
        return $this->hasMany(InfusionReactionAction::class);
    }

    public function assessment(): HasOne
    {
        return $this->hasOne(NeuroAssessment::class);
    }

    /** التسريب القادم الذي حددته هذه التسريبة */
    public function nextAppointment(): HasOne
    {
        return $this->hasOne(Appointment::class, 'source_infusion_id')->where('status', '<>', 'cancelled')->latest('id');
    }
}
