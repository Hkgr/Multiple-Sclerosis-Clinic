<?php

namespace App\Http\Requests;

use App\Models\Infusion;
use App\Models\LabTest;
use App\Models\RituximabProfile;
use App\Models\Treatment;
use App\Support\LabValues;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * 3.3 تسريبة Rituximab. الإلزامي: العلاج والتاريخ فقط.
 * الإنشاء يختار موعده صراحة (appointment_id وبصمته، أو null لجلسة مستقلة). التعديل كامل ببصمة الجلسة (revision)، ولا يربط موعداً.
 * تحاليل يوم التسريب (WBC وALC وANC) تُحفظ مع الجلسة في نظام التحاليل بقواعده نفسها (LabValues).
 */
class InfusionRequest extends FormRequest
{
    public function rules(): array
    {
        $full = $this->route('infusion') instanceof Infusion;
        // حقول تابعة: تُقبل فقط مع جواب السؤال الذي يسبقها
        $onlyIf = fn (bool $condition) => Rule::prohibitedIf(! $condition);
        $isTrue = fn (string $field) => $this->input($field) !== null && $this->boolean($field);
        $isFalse = fn (string $field) => $this->input($field) !== null && ! $this->boolean($field);
        $reaction = $onlyIf($isTrue('had_reaction'));

        return [
            'treatment_id' => ['required', 'integer', FormRules::ownedBy($this->route('patient')->id, 'treatments')],
            'infusion_date' => FormRules::pastDate(),
            ...FormRules::optional($full, [
                'cycle_number' => ['integer', 'between:1,200'],
                'dose_mg' => ['integer', 'in:500,1000'],
                'timing' => [FormRules::lookup('infusion_timing')],
                'delay_days' => ['integer', 'between:1,3650', 'prohibited_unless:timing,late'],
                'clinical_response' => [FormRules::lookup('clinical_response')],
                'disease_activity_since_last' => ['boolean'],
                'relapse_since_last' => ['boolean'],
                'new_mri_activity' => [FormRules::lookup('no_yes_unavailable')],
                'infection_screen' => [FormRules::lookup('infection_screen')],
                'recent_infection' => ['boolean'],
                'dose_completed' => ['boolean'],
                'incomplete_reason' => [$onlyIf($isFalse('dose_completed')), FormRules::lookup('incomplete_reason')],
                'had_reaction' => ['boolean'],
                'reaction_severity' => [$reaction, FormRules::lookup('severity')],
                'was_stopped' => [$reaction, 'boolean'],
                'was_resumed' => [$onlyIf($isTrue('was_stopped')), 'boolean'],
                'post_infusion_effects' => ['boolean'],
                'post_infusion_effects_details' => [$onlyIf($isTrue('post_infusion_effects')), 'string', 'max:500'],
                'next_dose_decision' => [FormRules::lookup('next_dose_decision')],
                'postpone_stop_reason' => ['string', 'max:255', 'prohibited_unless:next_dose_decision,postpone,stop'],
                'notes' => ['string', 'max:5000'],
                'premedications' => ['array'],
                'reactions' => [$reaction, 'array'],
                'actions' => [$reaction, 'array'],
                'assessment' => ['array'],
                'next_appointment' => ['array'],
                'lab_results' => ['array'],
            ]),
            'premedications.*.premedication' => ['required', 'distinct', FormRules::lookup('premedication')],
            'premedications.*.details' => ['nullable', 'string', 'max:255'],
            'reactions.*.reaction' => ['required', 'distinct', FormRules::lookup('infusion_reaction')],
            'reactions.*.details' => ['nullable', 'string', 'max:255'],
            'actions.*.action' => ['required', 'distinct', FormRules::lookup('reaction_action')],
            ...FormRules::assessment('assessment.', $full && $this->input('assessment') !== null),
            ...FormRules::nextAppointment(),
            'lab_results.*.code' => ['required', 'distinct', Rule::in(Infusion::LAB_CODES)],
            'lab_results.*.value' => ['required'],
            // موعد التسريب الذي تكمله الجلسة الجديدة كما رآه المستخدم (Appointment::revision). null صراحة: جلسة مستقلة
            'appointment_id' => [$full ? 'prohibited' : 'nullable', 'integer', Rule::exists('appointments', 'id')
                ->where('patient_id', $this->route('patient')->id)->where('appointment_type', 'infusion')],
            'appointment_revision' => [$full ? 'prohibited' : 'required_with:appointment_id', 'nullable', 'string', 'size:64'],
            // التعديل الكامل بالبصمة التي رآها المستخدم حين فتح الجلسة (Infusion::revision)
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $fail = fn (string $field, string $message) => $validator->errors()->add($field, __("validation.$message"));
            $date = $this->input('infusion_date');
            $next = $this->input('next_appointment.appointment_date');

            // حُذف العلاج بعد فحص القواعد (طلب حذف متزامن): يُرفض دون خطأ داخلي، والكتابة تعيد الفحص بعد قفل المريض
            $treatment = Treatment::find($this->input('treatment_id'));
            if ($treatment === null) {
                $fail('treatment_id', 'treatment_unavailable');

                return;
            }

            if (! RituximabProfile::whereKey($this->input('treatment_id'))->exists()) {
                $fail('treatment_id', 'not_rituximab');
            }

            $start = $treatment->start_date?->toDateString();

            if ($start && $date < $start) {
                $fail('infusion_date', 'infusion_before_start');
            }

            if ($next && $next <= $date) {
                $fail('next_appointment.appointment_date', 'after_visit');
            }

            if ($next && $this->input('next_dose_decision') === 'stop') {
                $fail('next_appointment.appointment_date', 'next_after_stop');
            }

            $labs = LabTest::whereIn('code', Infusion::LAB_CODES)->get()->keyBy('code');
            LabValues::check($this->input('lab_results') ?? [], $labs, fn ($i, string $message) => $validator->errors()->add("lab_results.$i.value", $message));

            if ($this->route('patient')->infusions()->where('infusion_date', $date)->whereKeyNot($this->route('infusion')?->id)->exists()) {
                $fail('infusion_date', 'same_infusion');
            }
        }];
    }
}
