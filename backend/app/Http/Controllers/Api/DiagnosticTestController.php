<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\DiagnosticTestRequest;
use App\Http\Resources\DiagnosticTestResource;
use App\Models\DiagnosticTest;
use App\Models\Patient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;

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

    public function store(DiagnosticTestRequest $request, Patient $patient): JsonResponse
    {
        $test = $patient->diagnosticTests()->create($request->safe()->except('confirm_repeat'));

        return (new DiagnosticTestResource($test->fresh()))->response()->setStatusCode(201);
    }

    public function update(DiagnosticTestRequest $request, Patient $patient, DiagnosticTest $diagnosticTest): DiagnosticTestResource
    {
        $diagnosticTest->update($request->safe()->except('confirm_repeat'));

        return new DiagnosticTestResource($diagnosticTest->fresh());
    }

    public function destroy(Patient $patient, DiagnosticTest $diagnosticTest): Response
    {
        $diagnosticTest->delete();

        return response()->noContent();
    }
}
