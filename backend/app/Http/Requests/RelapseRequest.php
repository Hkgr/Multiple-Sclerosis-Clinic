<?php

namespace App\Http\Requests;

use App\Models\Relapse;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

/**
 * 5.1 الانتكاسة. الإلزامي تاريخ البدء وحده: الانتكاسة تُسجَّل قبل اكتمال تقييمها، وكل ما عداه يُستكمل لاحقاً.
 * الفارغ null (غير مسجّل)، ولا يُعدّ «لا». التعديل كامل (كل الحقول والقوائم وكل حقل في كل سطر) بالبصمة التي رآها المستخدم:
 * الحقل الغائب يُرفض ولا يُقرأ null، فلا تُمحى قيمة محفوظة لأن عميلاً لم يرسلها. القائمة مصفوفة دائماً (null مرفوض، الفارغة = غير مسجّل).
 * هنا قواعد الجسم وحده. ما يعتمد على المحفوظ (القيم التاريخية لـ«لا يوجد» وPLEX وIVIG، وارتباط العلاج) يُفحص في
 * RelapseController بعد القفل ومقارنة البصمة، فنسخة قديمة تأخذ 409 قبل أي 422 مبني على بيانات تغيرت.
 */
class RelapseRequest extends FormRequest
{
    public function rules(): array
    {
        $full = $this->route('relapse') instanceof Relapse;
        $past = array_slice(FormRules::pastDate(), 1);
        $present = $full ? ['present'] : [];

        return [
            ...($full ? ['revision' => ['required', 'string', 'size:64']] : []),
            'onset_date' => FormRules::pastDate(),
            ...FormRules::optional($full, [
                // EDSS أثناء الانتكاسة يُسجَّل في تقييم عصبي بتاريخ التقييم: تاريخه لازم معه، والتاريخ وحده مقبول
                'assessment_date' => [...$past, 'required_with:edss_during'],
                'new_symptoms' => ['string', 'max:5000'],
                'objective_signs' => ['string', 'max:5000'],
                'lasted_24h' => [FormRules::lookup('yes_no_unknown')],
                'pseudo_relapse' => [FormRules::lookup('yes_no_unclear')],
                'severity' => [FormRules::lookup('severity')],
                'affected_daily_activities' => ['boolean'],
                'hospitalized' => ['boolean'],
                // ملكية العلاج وتوفره بعد القفل (RelapseController::ensureTreatmentAvailable)، لا هنا قبله
                'treatment_id' => ['integer'],
                'treatment_response' => [FormRules::lookup('relapse_response')],
                'sequelae_3m' => [FormRules::lookup('yes_no_unknown')],
                'improvement_date' => $past,
                'recovery_date' => $past,
                'edss_before' => ['numeric', FormRules::edss()],
                'edss_during' => ['numeric', FormRules::edss()],
                'mri_done' => ['boolean'],
                'notes' => ['string', 'max:5000'],
            ]),
            'systems' => [...$present, 'array'],
            'triggers' => [...$present, 'array'],
            'therapies' => [...$present, 'array'],
            'systems.*' => ['array'],
            'triggers.*' => ['array'],
            'therapies.*' => ['array'],
            'systems.*.neuro_system' => ['required', 'distinct', FormRules::lookup('neuro_system')],
            'systems.*.details' => [...$present, 'nullable', 'string', 'max:255'],
            'triggers.*.trigger_factor' => ['required', 'distinct', FormRules::lookup('relapse_trigger')],
            'triggers.*.details' => [...$present, 'nullable', 'string', 'max:255'],
            'therapies.*.therapy' => ['required', 'distinct', FormRules::lookup('relapse_therapy')],
            // حدود أعمدة القاعدة: decimal(8,1) unsigned و smallint unsigned
            'therapies.*.dose_mg_per_day' => [...$present, 'nullable', 'numeric', 'between:0,9999999.9', 'decimal:0,1'],
            'therapies.*.duration_days' => [...$present, 'nullable', 'integer', 'between:0,65535'],
            'therapies.*.details' => [...$present, 'nullable', 'string', 'max:255'],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $fail = fn (string $field, string $message) => $validator->errors()->add($field, __("validation.$message"));

            $onset = $this->input('onset_date');
            foreach (['improvement_date' => 'improvement_before_onset', 'recovery_date' => 'recovery_before_onset'] as $field => $message) {
                if ($this->filled($field) && $this->input($field) < $onset) {
                    $fail($field, $message);
                }
            }
        }];
    }
}
