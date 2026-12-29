<?php

namespace App\Services;

use App\Models\Appointment;
use App\Models\Infusion;
use App\Models\Visit;

/** يربط الزيارة أو التسريبة بموعدها، ويدير الموعد القادم الذي تحدده. */
class AppointmentPlanner
{
    /** الموعد الذي تم أو فات لا يتغير من هنا. تاريخ جديد بعده = موعد جديد. */
    public function saveNext(Visit|Infusion $record, ?array $data): void
    {
        $current = $record->nextAppointment()->first();
        $isOpen = $current && in_array($current->status, Appointment::ACTIVE);

        if (! $data) {
            if ($isOpen) {
                $current->update(['status' => 'cancelled']);
            }

            return;
        }

        $values = ['appointment_date' => $data['appointment_date'], 'appointment_time' => $data['appointment_time'] ?? null];

        if ($isOpen) {
            // الوقت محفوظ 09:30:00 ويصل 09:30: إعادة الحفظ بلا تغيير (تعديل الملاحظات مثلاً) لا تكتب الموعد ولا سجل تدقيقه
            $unchanged = $current->appointment_date->toDateString() === $values['appointment_date']
                && substr((string) $current->getRawOriginal('appointment_time'), 0, 5) === substr((string) $values['appointment_time'], 0, 5);
            if (! $unchanged) {
                $current->update($values);
            }
        } elseif ($current?->appointment_date->toDateString() !== $data['appointment_date']) {
            // إن كان الموعد محجوزاً مسبقاً في اليوم نفسه فلا نكرره
            $key = ['patient_id' => $record->patient_id, 'appointment_type' => $this->type($record)];
            $booked = Appointment::where($key + ['appointment_date' => $data['appointment_date']])->whereIn('status', Appointment::ACTIVE)->first();
            ($booked ?? new Appointment($key + ['visit_type' => $record instanceof Visit ? 'follow_up' : null]))
                ->fill($values + ["source_{$this->column($record)}" => $record->id])->save();
        }
    }

    /**
     * موعد ذلك اليوم من النوع نفسه يصبح "تم": الموعد النشط أولاً، ولا يغلب موعدٌ سُجّل غيابه موعداً نشطاً.
     * (الزيارة الجديدة من الواجهة تختار موعدها صراحة؛ هذا لإنشاء زيارة دون اختيار، ولا يُستدعى عند تعديل زيارة.)
     */
    public function complete(Visit|Infusion $record, string $date): void
    {
        $column = $this->column($record);

        if (Appointment::where([$column => $record->id, 'appointment_date' => $date])->exists()) {
            return;
        }

        $this->release($record);
        Appointment::where(['patient_id' => $record->patient_id, 'appointment_type' => $this->type($record), 'appointment_date' => $date])
            ->whereNull($column)->whereNull($record instanceof Visit ? 'infusion_id' : 'visit_id')->whereIn('status', [...Appointment::ACTIVE, 'missed'])
            ->orderByRaw("status = 'missed'")->oldest('id')->first()
            ?->update([$column => $record->id, 'status' => 'completed']);
    }

    /** يعيد موعد السجل إلى "مجدول". */
    public function release(Visit|Infusion $record): void
    {
        $column = $this->column($record);
        Appointment::where($column, $record->id)->first()?->update([$column => null, 'status' => 'scheduled']);
    }

    private function type(Visit|Infusion $record): string
    {
        return $record instanceof Visit ? 'follow_up' : 'infusion';
    }

    private function column(Visit|Infusion $record): string
    {
        return $record instanceof Visit ? 'visit_id' : 'infusion_id';
    }
}
