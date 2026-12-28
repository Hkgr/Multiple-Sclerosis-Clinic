<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\VaccinesRequest;
use App\Models\Patient;
use App\Models\PatientVaccine;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** 2.2 اللقاحات: قائمة واحدة للمريض تُحفظ كاملة. */
class VaccineController extends Controller
{
    public function index(Patient $patient): JsonResponse
    {
        return response()->json(['data' => $patient->vaccines()->get()
            ->map(fn (PatientVaccine $vaccine) => Arr::except($vaccine->attributesToArray(), 'patient_id'))]);
    }

    public function update(VaccinesRequest $request, Patient $patient): JsonResponse
    {
        DB::transaction(function () use ($request, $patient) {
            Patient::lockForUpdate()->findOrFail($patient->id); // حفظان معاً لا يتداخلان
            $patient->replaceList('vaccines', $request->validated('vaccines'));
        });

        return $this->index($patient);
    }
}
