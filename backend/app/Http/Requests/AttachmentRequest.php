<?php

namespace App\Http\Requests;

use App\Models\Attachment;
use App\Models\Patient;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\Validator;

/** رفع مرفق: PDF أو JPG أو PNG. النوع يُفحص من محتوى الملف، لا من اسمه. */
class AttachmentRequest extends FormRequest
{
    public function authorize(): bool
    {
        $permission = Attachment::MANAGE[$this->input('category')] ?? null;

        // نوع غير معروف يصل إلى التحقق ليعطي رسالة واضحة
        return $permission === null || $this->user()->can($permission->value);
    }

    public function rules(): array
    {
        return [
            'category' => ['required', FormRules::lookup('attachment_category')],
            'file' => [
                'required', 'file',
                'mimes:pdf,jpg,jpeg,png',
                'mimetypes:'.implode(',', array_keys(Attachment::TYPES)),
                'max:'.Attachment::maxKilobytes(),
            ],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator) {
            $file = $this->file('file');
            $patient = $this->route('patient');

            // نسخة الموافقة الموقّعة لمريض وافق صراحة فقط. المرفقات السابقة تبقى إن تغيّرت الموافقة لاحقاً
            if ($this->input('category') === 'research_consent' && $patient instanceof Patient && $patient->research_consent !== true) {
                $validator->errors()->add('category', __('validation.consent_attachment_without_consent'));
            }

            // ملف فارغ أو صورة تالفة يمرّان من فحص النوع أحياناً
            if ($validator->errors()->isEmpty() && $file instanceof UploadedFile && ! $this->readable($file)) {
                $validator->errors()->add('file', __('validation.attachment_unreadable'));
            }
        }];
    }

    private function readable(UploadedFile $file): bool
    {
        if ($file->getSize() === 0) {
            return false;
        }

        if ($file->getMimeType() === 'application/pdf') {
            return str_starts_with((string) file_get_contents($file->getRealPath(), length: 5), '%PDF-');
        }

        return @getimagesize($file->getRealPath()) !== false;
    }
}
