<?php

namespace App\Http\Requests;

use App\Models\Appointment;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

class AppointmentRequest extends FormRequest
{
    public function rules(): array
    {
        $full = $this->route('appointment') instanceof Appointment;

        return [
            'patient_id' => $full ? ['prohibited'] : ['required', 'integer', Rule::exists('patients', 'id')->whereNull('deleted_at')],
            'appointment_type' => ['required', FormRules::lookup('appointment_type')],
            'appointment_date' => ['required', 'date_format:Y-m-d', 'after:1950-01-01'],
            ...FormRules::optional($full, [
                'visit_type' => [FormRules::lookup('visit_type'), 'prohibited_unless:appointment_type,follow_up'],
                'appointment_time' => ['date_format:H:i'],
                'notes' => ['string', 'max:500'],
            ]),
            // التعديل يحمل بصمة النسخة التي فُتح عليها النموذج (Appointment::revision)
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            // فحص سريع قبل الحفظ. AppointmentController يعيده داخل قفل المريض، حيث يُحسم السباق
            $appointment = $this->route('appointment');

            // موعد ملغى أو فائت يبقى في يومه: يبقى غير نشط، فلا يكرر شيئاً (تعديل ملاحظته مثلاً)
            if ($appointment && $appointment->appointment_date->toDateString() === $this->input('appointment_date') && ! in_array($appointment->status, Appointment::ACTIVE)) {
                return;
            }

            $patient = (int) ($appointment->patient_id ?? $this->input('patient_id'));

            if (Appointment::clashes($patient, $this->input('appointment_type'), $this->input('appointment_date'), $appointment?->id)) {
                $validator->errors()->add('appointment_date', __('validation.same_appointment'));
            }
        }];
    }
}
