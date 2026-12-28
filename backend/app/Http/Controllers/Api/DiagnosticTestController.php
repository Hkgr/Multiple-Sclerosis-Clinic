<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\DiagnosticTestRequest;
use App\Http\Resources\DiagnosticTestResource;
use App\Models\DiagnosticTest;
use App\Models\Patient;
use App\Support\Idempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class DiagnosticTestController extends Controller
{
    public function index(Patient $patient): AnonymousResourceCollection
    {
        return DiagnosticTestResource::collection($patient->diagnosticTests);
    }

    public function show(Patient $patient, DiagnosticTest $diagnosticTest): DiagnosticTestResource
    {
        return new DiagnosticTestResource($diagnosticTest);
    }

    /** إعادة الطلب نفسه (Idempotency-Key نفسه) بعد انقطاع الاتصال تعيد الفحص نفسه ولا تكرره */
    public function store(DiagnosticTestRequest $request, Patient $patient): JsonResponse
    {
        return Idempotency::create($request, 'diagnostic-tests', function () use ($request, $patient) {
            $this->lockAndCheck($patient, $request->validated());

            return $patient->diagnosticTests()->create($request->validated());
        });
    }

    public function update(DiagnosticTestRequest $request, Patient $patient, DiagnosticTest $diagnosticTest): DiagnosticTestResource
    {
        DB::transaction(function () use ($request, $patient, $diagnosticTest) {
            $this->lockAndCheck($patient, $request->validated(), $diagnosticTest);
            $diagnosticTest->update($request->validated());
        });

        return new DiagnosticTestResource($diagnosticTest->fresh());
    }

    /** طلبان متزامنان لا يسجّلان نتيجتين إيجابيتين: قفل صف المريض ثم إعادة الفحص */
    private function lockAndCheck(Patient $patient, array $row, ?DiagnosticTest $current = null): void
    {
        Patient::lockForUpdate()->findOrFail($patient->id);
        $problems = DiagnosticTest::repeatProblems($patient, $row, $current);

        if ($problems) {
            throw ValidationException::withMessages(array_map(fn ($message) => __("validation.$message"), $problems));
        }
    }

    public function destroy(Patient $patient, DiagnosticTest $diagnosticTest): Response
    {
        $diagnosticTest->delete();

        return response()->noContent();
    }
}
