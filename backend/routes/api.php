<?php

use App\Enums\Permission;
use App\Http\Controllers\Api\AlertController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\LookupController;
use App\Http\Controllers\Api\PatientController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Support\Facades\Route;

// توثيق الـ API في docs/api
Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');

Route::middleware(['auth:sanctum', 'active'])->group(function () {
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/user', [AuthController::class, 'user']);
    Route::put('/user/password', [AuthController::class, 'updatePassword'])->middleware('throttle:6,1');
    Route::get('/lookups', LookupController::class);

    $can = fn (Permission $permission) => 'can:'.$permission->value;

    Route::controller(PatientController::class)->prefix('patients')->scopeBindings()->group(function () use ($can) {
        Route::get('/', 'index')->middleware($can(Permission::ViewPatients));
        Route::get('/{patient}', 'show')->middleware($can(Permission::ViewPatients));
        // التسجيل يتضمن التشخيص، لذلك يحتاج الصلاحيتين
        Route::post('/', 'store')->middleware([$can(Permission::ManagePatients), $can(Permission::ManageClinical)]);
        Route::put('/{patient}', 'update')->middleware($can(Permission::ManagePatients));
        Route::delete('/{patient}', 'destroy')->middleware($can(Permission::DeletePatients));
        Route::post('/{patient}/restore', 'restore')->withTrashed()->middleware($can(Permission::DeletePatients));

        Route::middleware($can(Permission::ManageClinical))->group(function () {
            Route::put('/{patient}/history', 'updateHistory');
            Route::post('/{patient}/diagnoses', 'storeDiagnosis');
            Route::put('/{patient}/diagnoses/{diagnosis}', 'updateDiagnosis');
        });
    });

    Route::controller(AlertController::class)->prefix('alerts')->middleware($can(Permission::ViewPatients))->group(function () use ($can) {
        Route::get('/', 'index');
        Route::get('/summary', 'summary');
        Route::post('/read', 'read');
        Route::put('/{alert}/handled', 'handle')->middleware($can(Permission::HandleAlerts));
        Route::delete('/{alert}/handled', 'reopen')->middleware($can(Permission::HandleAlerts));
    });

    Route::middleware($can(Permission::ManageUsers))->group(function () {
        Route::get('/roles', [UserController::class, 'roles']);
        Route::apiResource('users', UserController::class)->only(['index', 'store', 'update']);
    });
});
