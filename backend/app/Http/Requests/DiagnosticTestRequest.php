<?php

namespace App\Http\Requests;

use App\Models\DiagnosticTest;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

/** 1.4 فحص تشخيصي بعد التسجيل. إعادة فحص إيجابي تحتاج confirm_repeat. */
class DiagnosticTestRequest extends FormRequest
{
    public function rules(): array
    {
        return FormRules::diagnosticTest(full: $this->route('diagnostic_test') !== null) + ['confirm_repeat' => ['sometimes', 'boolean']];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            foreach (DiagnosticTest::problems($this->all()) as $field => $message) {
                $validator->errors()->add($field, __("validation.$message"));
            }

            $isRepeat = ! $this->route('diagnostic_test') && ! $this->boolean('confirm_repeat')
                && $this->route('patient')->diagnosticTests()->where('test_type', $this->input('test_type'))
                    ->whereIn('result', DiagnosticTest::POSITIVE)->exists();

            if ($isRepeat) {
                $validator->errors()->add('confirm_repeat', __('validation.test_repeat'));
            }
        }];
    }
}
