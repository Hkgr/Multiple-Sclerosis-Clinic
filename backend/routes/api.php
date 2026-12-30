<?php

use App\Enums\Permission;
use App\Http\Controllers\Api\AlertController;
use App\Http\Controllers\Api\AppointmentController;
use App\Http\Controllers\Api\AssessmentController;
use App\Http\Controllers\Api\AttachmentController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\DiagnosticTestController;
use App\Http\Controllers\Api\InfusionController;
use App\Http\Controllers\Api\LabPanelController;
use App\Http\Controllers\Api\LookupController;
use App\Http\Controllers\Api\PatientController;
use App\Http\Controllers\Api\PregnancyController;
use App\Http\Controllers\Api\RelapseController;
use App\Http\Controllers\Api\TreatmentController;
use App\Http\Controllers\Api\UserController;
use App\Http\Controllers\Api\VaccineController;
use App\Http\Controllers\Api\VisitController;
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
        // قبل /{patient} حتى لا تُقرأ export كمعرّف مريض
        Route::get('/export', 'export')->middleware([$can(Permission::ViewPatients), $can(Permission::ExportData), 'throttle:10,1']);
        Route::get('/{patient}', 'show')->middleware($can(Permission::ViewPatients));
        // الملخص السريري لتبويب «نظرة عامة» (القسم 0 في السجل)، دون الرقم الوطني
        Route::get('/{patient}/summary', 'summary')->middleware($can(Permission::ViewPatients));
        Route::get('/{patient}/export', 'card')->middleware([$can(Permission::ViewPatients), $can(Permission::ExportData), 'throttle:30,1']);
        // التسجيل يتضمن التشخيص، لذلك يحتاج الصلاحيتين
        Route::post('/', 'store')->middleware([$can(Permission::ManagePatients), $can(Permission::ManageClinical), 'idempotent:patients']);
        Route::put('/{patient}', 'update')->middleware($can(Permission::ManagePatients));
        Route::delete('/{patient}', 'destroy')->middleware($can(Permission::DeletePatients));
        Route::post('/{patient}/restore', 'restore')->withTrashed()->middleware($can(Permission::DeletePatients));

        Route::middleware($can(Permission::ManageClinical))->group(function () {
            Route::put('/{patient}/history', 'updateHistory');
            Route::post('/{patient}/diagnoses', 'storeDiagnosis')->middleware('idempotent:diagnoses');
            Route::put('/{patient}/diagnoses/{diagnosis}', 'updateDiagnosis');
        });
    });

    Route::prefix('patients/{patient}')->scopeBindings()->group(function () use ($can) {
        $sections = [
            'visits' => [VisitController::class, Permission::ManageClinical],
            'assessments' => [AssessmentController::class, Permission::ManageClinical],
            'diagnostic-tests' => [DiagnosticTestController::class, Permission::ManageClinical],
            'treatments' => [TreatmentController::class, Permission::ManageClinical],
            'infusions' => [InfusionController::class, Permission::ManageCare],
            'labs' => [LabPanelController::class, Permission::ManageCare],
            'pregnancies' => [PregnancyController::class, Permission::ManageClinical],
            'relapses' => [RelapseController::class, Permission::ManageClinical],
        ];

        // الإنشاء الذي قد يُعاد بعد انقطاع الاتصال يقبل Idempotency-Key
        $idempotent = [
            'assessments' => 'idempotent:assessments', 'labs' => 'idempotent:labs', 'pregnancies' => 'idempotent:pregnancies',
            'diagnostic-tests' => 'idempotent:diagnostic-tests', 'visits' => 'idempotent:visits', 'treatments' => 'idempotent:treatments',
            'infusions' => 'idempotent:infusions', 'relapses' => 'idempotent:relapses',
        ];

        foreach ($sections as $name => [$controller, $manage]) {
            Route::apiResource($name, $controller)->only(['index', 'show'])->middleware($can(Permission::ViewPatients));
            Route::apiResource($name, $controller)->only(['store'])->middleware(array_filter([$can($manage), $idempotent[$name] ?? null]));
            Route::apiResource($name, $controller)->only(['update'])->middleware($can($manage));
            Route::apiResource($name, $controller)->only(['destroy'])->middleware($can(Permission::DeletePatients));
        }

        Route::get('vaccines', [VaccineController::class, 'index'])->middleware($can(Permission::ViewPatients));
        Route::put('vaccines', [VaccineController::class, 'update'])->middleware($can(Permission::ManageCare));
        Route::put('reproductive-status', [PregnancyController::class, 'updateStatus'])->middleware($can(Permission::ManageClinical));

        // المرفقات: صلاحية الرفع والحذف حسب نوع المرفق (Attachment::MANAGE)، والتنزيل لمن يرى المريض
        Route::controller(AttachmentController::class)->prefix('attachments')->group(function () use ($can) {
            Route::get('/', 'index')->middleware($can(Permission::ViewPatients));
            Route::get('/{attachment}', 'show')->middleware($can(Permission::ViewPatients));
            Route::get('/{attachment}/file', 'download')->middleware([$can(Permission::ViewPatients), 'throttle:60,1']);
            Route::post('/', 'store')->middleware([$can(Permission::ViewPatients), 'idempotent:attachments', 'throttle:30,1']);
            Route::delete('/{attachment}', 'destroy')->middleware($can(Permission::ViewPatients));
        });
    });

    Route::controller(AppointmentController::class)->prefix('appointments')->group(function () use ($can) {
        Route::get('/', 'index')->middleware($can(Permission::ViewPatients));
        Route::post('/', 'store')->middleware([$can(Permission::ManageCare), 'idempotent:appointments']);
        Route::put('/{appointment}', 'update')->middleware($can(Permission::ManageCare));
        Route::put('/{appointment}/status', 'updateStatus')->middleware($can(Permission::ManageCare));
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
