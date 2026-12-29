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

    /** الحقول التي تحدد ما يراه المستخدم ويقرر عليه: كل تعديل أو تغيير حالة أو إكمال يغيّر البصمة */
    private const REVISION_FIELDS = ['id', 'patient_id', 'appointment_date', 'appointment_time', 'appointment_type', 'visit_type', 'status', 'visit_id', 'infusion_id', 'notes'];

    /**
     * بصمة الموعد كما هو محفوظ (كما في Diagnosis::revision). التعديل وتغيير الحالة يرسلان البصمة التي رآها المستخدم،
     * فلا يُكتب فوق تغيير من محطة أخرى لم يره (409 appointment_changed).
     * تُحسب من القيم كما قُرئت من قاعدة البيانات (getRawOriginal)، لا من تعديل في الذاكرة.
     */
    public function revision(): string
    {
        $raw = $this->getRawOriginal();
        $fields = [];
        foreach (self::REVISION_FIELDS as $field) {
            $value = $raw[$field] ?? null;
            $fields[$field] = match (true) {
                $value === null => null,
                $field === 'appointment_date' => substr((string) $value, 0, 10),
                $field === 'appointment_time' => substr((string) $value, 0, 5),
                default => (string) $value,
            };
        }

        return hash('sha256', json_encode($fields, JSON_UNESCAPED_UNICODE));
    }

    public function patient(): BelongsTo
    {
        return $this->belongsTo(Patient::class);
    }
}
