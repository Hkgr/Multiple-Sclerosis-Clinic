<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

/** إضافة مستخدم أو تعديله. عند التعديل تُرسل الحقول المراد تغييرها فقط. */
class UserRequest extends FormRequest
{
    public function rules(): array
    {
        $user = $this->route('user');
        $required = $user ? 'sometimes' : 'required';

        return [
            'name' => [$required, 'required', 'string', 'max:255'],
            'email' => [$required, 'required', 'string', 'email', 'max:255', Rule::unique('users')->ignore($user)],
            'phone' => ['nullable', 'string', 'max:30'],
            'password' => [$required, 'required', 'string', Password::defaults()],
            'role' => [$required, 'required', 'string', Rule::exists('roles', 'code')],
            'is_active' => ['sometimes', 'required', 'boolean'],
        ];
    }
}
