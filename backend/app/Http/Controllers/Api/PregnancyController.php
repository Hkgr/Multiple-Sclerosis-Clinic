<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\FormRules;
use App\Http\Requests\PregnancyRequest;
use App\Http\Resources\PregnancyResource;
use App\Models\Patient;
use App\Models\Pregnancy;
use App\Services\AlertService;
use App\Support\Idempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Validation\Rule;

class PregnancyController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    public function index(Patient $patient): AnonymousResourceCollection
    {
        return PregnancyResource::collection($patient->pregnancies()->with('treatment.medication')->latest('pregnancy_start_date')->latest('id')->get());
    }

    public function show(Patient $patient, Pregnancy $pregnancy): PregnancyResource
    {
        return new PregnancyResource($pregnancy);
    }

    public function store(PregnancyRequest $request, Patient $patient): JsonResponse
    {
        $response = Idempotency::create($request, 'pregnancies', fn () => $patient->pregnancies()->create($request->validated()));
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    public function update(PregnancyRequest $request, Patient $patient, Pregnancy $pregnancy): PregnancyResource
    {
        $pregnancy->update($request->validated());
        $this->alerts->refreshPatient($patient->id);

        return new PregnancyResource($pregnancy->fresh());
    }

    public function destroy(Patient $patient, Pregnancy $pregnancy): Response
    {
        $pregnancy->delete();
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    /** الحالة الإنجابية الحالية وحدها، بلا إرسال نموذج المريض كله. */
    public function updateStatus(Request $request, Patient $patient): JsonResponse
    {
        $data = $request->validate([
            'reproductive_status' => ['present', 'nullable', Rule::prohibitedIf($patient->sex !== 'female'), FormRules::lookup('reproductive_status')],
        ]);
        $patient->update($data);
        $this->alerts->refreshPatient($patient->id);

        return response()->json(['data' => $data]);
    }
}
