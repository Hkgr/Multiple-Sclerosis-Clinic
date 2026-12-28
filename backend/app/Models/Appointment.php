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

    /** للمريض موعد نشط آخر من النوع نفسه في اليوم نفسه */
    public static function clashes(int $patientId, string $type, string $date, ?int $except = null): bool
    {
        return static::where(['patient_id' => $patientId, 'appointment_type' => $type, 'appointment_date' => $date])
            ->whereIn('status', self::ACTIVE)
            ->when($except, fn ($query) => $query->whereKeyNot($except))
            ->exists();
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class);
    }
}
