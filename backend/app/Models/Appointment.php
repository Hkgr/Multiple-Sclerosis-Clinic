<?php

namespace App\Models;

use App\Models\Concerns\Audited;
use App\Models\Concerns\HasCreator;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** لا يُحذف: يُلغى بـ status = cancelled */
class Appointment extends Model
{
    use Audited, HasCreator;

    /** لم ينتهِ بعد */
    public const ACTIVE = ['scheduled', 'waiting', 'with_doctor'];

    protected $guarded = [];

    protected $attributes = ['status' => 'scheduled'];

    protected function casts(): array
    {
        return ['appointment_date' => 'date:Y-m-d'];
    }

    /** 09:30 بدل 09:30:00 */
    protected function appointmentTime(): Attribute
    {
        return Attribute::get(fn (?string $value) => $value === null ? null : substr($value, 0, 5));
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class);
    }
}
