<?php

namespace App\Console\Commands;

use App\Models\Role;
use App\Models\User;
use Illuminate\Console\Attributes\Description;
use Illuminate\Console\Attributes\Signature;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rules\Password;

/** لإنشاء أول مدير على السيرفر، أو لإعطاء حساب موجود دور المدير. */
#[Signature('clinic:make-admin {email}')]
#[Description('Create an administrator, or give an existing user the admin role')]
class MakeAdmin extends Command
{
    public function handle(): int
    {
        $email = $this->argument('email');
        $roleId = Role::where('code', 'admin')->value('id');

        if (! $roleId) {
            $this->error('Roles are missing. Run: php artisan db:seed --class=ReferenceDataSeeder');

            return self::FAILURE;
        }

        $user = User::where('email', $email)->first();

        if (! $user) {
            // كلمة السر تُطلب ولا تُمرَّر في الأمر، حتى لا تبقى في سجل الـ terminal
            $data = ['email' => $email, 'name' => $this->ask('Name'), 'password' => $this->secret('Password')];
            $validator = Validator::make($data, [
                'email' => ['required', 'email', 'max:255'],
                'name' => ['required', 'string', 'max:255'],
                'password' => ['required', 'string', Password::defaults()],
            ]);

            if ($validator->fails()) {
                array_map($this->error(...), $validator->errors()->all());

                return self::FAILURE;
            }

            $user = new User($data);
        }

        $user->forceFill(['role_id' => $roleId, 'is_active' => true])->save();
        $this->info("$email is now an administrator.");

        return self::SUCCESS;
    }
}
