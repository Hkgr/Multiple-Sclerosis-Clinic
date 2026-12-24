<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\LoginRequest;
use App\Http\Resources\UserResource;
use App\Models\AuditLog;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;

class AuthController extends Controller
{
    public function login(LoginRequest $request): UserResource
    {
        // بلا جلسة = الطلب ليس من نطاق مذكور في SANCTUM_STATEFUL_DOMAINS
        abort_unless($request->hasSession(), 400, __('auth.stateful'));

        // الحساب الموقوف يحصل على نفس رسالة كلمة السر الخاطئة
        if (! Auth::guard('web')->attempt([...$request->validated(), 'is_active' => true])) {
            throw ValidationException::withMessages(['email' => __('auth.failed')]);
        }

        $request->session()->regenerate();
        AuditLog::record('login');

        return new UserResource(Auth::guard('web')->user());
    }

    public function logout(Request $request): Response
    {
        Auth::guard('web')->logout();

        if ($request->hasSession()) {
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->noContent();
    }

    public function user(Request $request): UserResource
    {
        return new UserResource($request->user());
    }

    /** تغيير كلمة السر يُخرج المستخدم من بقية الأجهزة (Sanctum AuthenticateSession). */
    public function updatePassword(Request $request): Response
    {
        $data = $request->validate([
            'current_password' => ['required', 'string', 'current_password:web'],
            'password' => ['required', 'string', 'confirmed', Password::defaults()],
        ]);

        DB::transaction(function () use ($request, $data) {
            $request->user()->update(['password' => $data['password']]);
            AuditLog::record('update', $request->user(), new: ['password_changed' => true]);
        });

        return response()->noContent();
    }
}
