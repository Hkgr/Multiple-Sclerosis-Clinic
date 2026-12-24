<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class AuditLog extends Model
{
    public const UPDATED_AT = null;

    protected function casts(): array
    {
        return [
            'old_values' => 'array',
            'new_values' => 'array',
        ];
    }

    /** يسجّل العملية باسم المستخدم الحالي. لا تمرّر كلمات سر ضمن القيم. */
    public static function record(string $action, ?Model $record = null, ?array $old = null, ?array $new = null): void
    {
        static::forceCreate([
            'user_id' => auth()->id(),
            'action' => $action,
            'table_name' => $record?->getTable(),
            'record_id' => $record?->getKey(),
            'old_values' => $old,
            'new_values' => $new,
            'ip_address' => request()->ip(),
        ]);
    }
}
