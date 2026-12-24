<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

class Alert extends Model
{
    public const LEVELS = ['critical', 'warning', 'info']; // من الأشد إلى الأخف

    public $timestamps = false;

    protected $guarded = [];

    protected function casts(): array
    {
        return [
            'details' => 'array',
            'raised_at' => 'datetime',
            'resolved_at' => 'datetime',
            'handled_at' => 'datetime',
        ];
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class)->withTrashed();
    }

    public function handler(): BelongsTo
    {
        return $this->belongsTo(User::class, 'handled_by');
    }

    public function readers(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'alert_reads');
    }

    /** ما زال سببه قائماً ولم يراجعه أحد */
    public function scopeOpen(Builder $query): void
    {
        $query->whereNull('resolved_at')->whereNull('handled_at');
    }

    public function scopeUnreadBy(Builder $query, User $user): void
    {
        $query->whereDoesntHave('readers', fn ($q) => $q->whereKey($user->id));
    }
}
