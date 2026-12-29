<?php

namespace App\Http\Requests;

use App\Models\Visit;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/** 4 الزيارة، ومعها التقييم العصبي (1.5) والموعد القادم. الإلزامي: المستشفى والتاريخ والنوع فقط. */
class VisitRequest extends FormRequest
{
    public function rules(): array
    {
        $full = $this->route('visit') instanceof Visit;

        return [
            'hospital_id' => ['required', 'integer', Rule::exists('hospitals', 'id')],
            'visit_date' => FormRules::pastDate(),
            'visit_type' => ['required', FormRules::lookup('visit_type')],
            ...FormRules::optional($full, [
                'doctor_id' => ['integer', FormRules::doctor()],
                // العلاج المحفوظ في الزيارة يبقى مقبولاً ولو حُذف لاحقاً، فلا يتعذر تعديل زيارة قديمة
                'treatment_id' => ['integer', FormRules::ownedBy($this->route('patient')->id, 'treatments', $this->route('visit')?->treatment_id)],
                'adherence' => [FormRules::lookup('visit_adherence')],
                'weight_kg' => ['numeric', 'between:1,400'],
                'employment_status' => [FormRules::lookup('employment_status')],
                'smoking_status' => [FormRules::lookup('smoking_status')],
                'most_bothersome_symptom' => ['string', 'max:255'],
                'disease_status' => [FormRules::lookup('disease_status')],
                'treatment_decision' => [FormRules::lookup('treatment_decision')],
                'treatment_decision_other' => ['string', 'max:255', 'required_if:treatment_decision,other', 'prohibited_unless:treatment_decision,other'],
                'clinical_notes' => ['string', 'max:10000'],
                'answers' => ['array'],
                'symptoms' => ['array'],
                'orders' => ['array'],
                'referrals' => ['array'],
                'assessment' => ['array'],
                'next_appointment' => ['array'],
            ]),
            'answers.*.question' => ['required', 'distinct', FormRules::lookup('visit_question')],
            'answers.*.answer' => ['required', FormRules::lookup('yes_no_unknown')],
            'answers.*.notes' => ['nullable', 'string', 'max:500'],
            'symptoms.*.symptom' => ['required', 'distinct', FormRules::lookup('symptom')],
            'symptoms.*.score' => ['required', 'integer', 'between:0,3'],
            'orders.*.order_type' => ['required', 'distinct', FormRules::lookup('order_type')],
            'orders.*.details' => ['nullable', 'string', 'max:255'],
            'referrals.*.specialty' => ['required', 'distinct', FormRules::lookup('referral_specialty')],
            'referrals.*.details' => ['nullable', 'string', 'max:255'],
            ...FormRules::assessment('assessment.', $full && $this->input('assessment') !== null),
            // موعد المتابعة الذي تكمله هذه الزيارة، بالبصمة التي رآها الطبيب. null صريحاً: زيارة مستقلة لا تكمل موعداً
            'appointment_id' => [$full ? 'prohibited' : 'nullable', 'integer', Rule::exists('appointments', 'id')
                ->where('patient_id', $this->route('patient')->id)->where('appointment_type', 'follow_up')],
            'appointment_revision' => [$full ? 'prohibited' : 'required_with:appointment_id', 'nullable', 'string', 'size:64'],
            // التعديل الكامل بالبصمة التي رآها الطبيب حين فتح الزيارة (Visit::revision)
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
            ...FormRules::nextAppointment(),
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $next = $this->input('next_appointment.appointment_date');

            if ($next && $next <= $this->input('visit_date')) {
                $validator->errors()->add('next_appointment.appointment_date', __('validation.after_visit'));
            }

            // غالباً ضغطة حفظ مكررة
            $same = $this->route('patient')->visits()
                ->where($this->only(['visit_date', 'visit_type']))
                ->whereKeyNot($this->route('visit')?->id);

            if ($same->exists()) {
                $validator->errors()->add('visit_date', __('validation.same_visit'));
            }
        }];
    }
}
