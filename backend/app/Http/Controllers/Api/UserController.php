<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\UserRequest;
use App\Http\Resources\UserResource;
use App\Models\AuditLog;
use App\Models\Role;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** إدارة المستخدمين. لا يوجد حذف: يُوقف الحساب بـ is_active حتى يبقى سجل عملياته. */
class UserController extends Controller
{
    public function index(): AnonymousResourceCollection
    {
        return UserResource::collection(User::with('role')->orderBy('name')->get());
    }

    public function roles(): JsonResponse
    {
        return response()->json(['data' => Role::orderBy('id')->get(['code', 'name_ar', 'name_en'])]);
    }

    public function store(UserRequest $request): JsonResponse
    {
        $user = $this->save(new User, $request->validated());

        return (new UserResource($user))->response()->setStatusCode(201);
    }

    public function update(UserRequest $request, User $user): UserResource
    {
        $data = $request->validated();

        // يضمن بقاء مدير واحد على الأقل
        if ($user->is($request->user())) {
            foreach (['role' => $user->role?->code, 'is_active' => $user->is_active] as $field => $current) {
                if (array_key_exists($field, $data) && $data[$field] != $current) {
                    throw ValidationException::withMessages([$field => __('auth.own_account')]);
                }
            }
        }

        return new UserResource($this->save($user, $data));
    }

    private function save(User $user, array $data): User
    {
        if (isset($data['role'])) {
            $data['role_id'] = Role::where('code', $data['role'])->value('id');
        }

        return DB::transaction(function () use ($user, $data) {
            $isNew = ! $user->exists;
            $user->forceFill(Arr::except($data, 'role'));
            $changed = array_keys($user->getDirty());
            $old = Arr::only($user->getRawOriginal(), $changed);
            $user->save();

            if ($changed) {
                $new = Arr::only($user->getAttributes(), $changed);
                AuditLog::record($isNew ? 'create' : 'update', $user, $isNew ? null : $this->withoutPassword($old), $this->withoutPassword($new));
            }

            return $user->refresh();
        });
    }

    private function withoutPassword(array $values): array
    {
        return array_key_exists('password', $values)
            ? [...Arr::except($values, 'password'), 'password_changed' => true]
            : $values;
    }
}
