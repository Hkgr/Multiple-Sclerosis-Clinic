<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Prunable;

/** طلب إنشاء تمّ، بمفتاحه وبصمته فقط. يُحذف بعد مدة تكفي لأي إعادة محاولة. */
class IdempotencyKey extends Model
{
    use Prunable;

    public const UPDATED_AT = null;

    public const KEEP_DAYS = 7;

    protected $guarded = [];

    public function prunable(): Builder
    {
        return static::where('created_at', '<', now()->subDays(self::KEEP_DAYS));
    }
}
