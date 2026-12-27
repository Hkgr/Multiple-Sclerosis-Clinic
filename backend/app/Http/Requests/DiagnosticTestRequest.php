<?php

namespace App\Http\Requests;

use App\Models\DiagnosticTest;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

/** 1.4 فحص تشخيصي بعد التسجيل. الفحص الإيجابي لا يُعاد (جواب العيادة)، ويُصحَّح بالتعديل. */
class DiagnosticTestRequest extends FormRequest
{
    public function rules(): array
    {
        return FormRules::diagnosticTest(full: $this->route('diagnostic_test') !== null);
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $problems = DiagnosticTest::problems($this->all())
                + DiagnosticTest::repeatProblems($this->route('patient'), $this->all(), $this->route('diagnostic_test'));

            foreach ($problems as $field => $message) {
                $validator->errors()->add($field, __("validation.$message"));
            }
        }];
    }
}
