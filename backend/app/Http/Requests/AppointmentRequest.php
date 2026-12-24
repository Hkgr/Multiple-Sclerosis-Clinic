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
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $appointment = $this->route('appointment');
            $same = Appointment::where($this->only(['appointment_type', 'appointment_date']))
                ->where('patient_id', $appointment->patient_id ?? $this->input('patient_id'))
                ->whereIn('status', Appointment::ACTIVE)
                ->whereKeyNot($appointment?->id);

            if ($same->exists()) {
                $validator->errors()->add('appointment_date', __('validation.same_appointment'));
            }
        }];
    }
}
