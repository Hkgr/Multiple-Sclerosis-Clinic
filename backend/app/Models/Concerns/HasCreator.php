<?php

namespace App\Models\Concerns;

/** يملأ created_by بالمستخدم الحالي. */
trait HasCreator
{
    protected static function bootHasCreator(): void
    {
        static::creating(fn (self $model) => $model->created_by ??= auth()->id());
    }
}
