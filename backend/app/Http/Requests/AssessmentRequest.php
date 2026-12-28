<?php

namespace App\Http\Requests;

use App\Models\NeuroAssessment;
use App\Support\Assessments;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Arr;
use Illuminate\Validation\Validator;

/** تقييم مستقل عن الزيارات، مثل التقييم الأساسي عند التسجيل. */
class AssessmentRequest extends FormRequest
{
    public function rules(): array
    {
        $full = $this->route('assessment') instanceof NeuroAssessment;

        return [
            'assessment_date' => FormRules::pastDate(),
            'context' => ['required', 'in:baseline,other'],
            ...FormRules::optional($full, ['assessed_by' => ['integer', FormRules::doctor()]]),
            ...FormRules::assessment(full: $full),
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            // تقييم مستقل (مثل التقييم الأساسي) يحتاج نتيجة فعلية. الملاحظات وحدها لا تكفي، كما في الواجهة
            if (Assessments::isEmpty(Arr::except($this->all(), 'notes'))) {
                $validator->errors()->add('edss', __('validation.empty_assessment_result'));
            }
        }];
    }
}
