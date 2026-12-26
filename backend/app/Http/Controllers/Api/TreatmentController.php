<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\TreatmentRequest;
use App\Http\Resources\TreatmentResource;
use App\Models\AuditLog;
use App\Models\Patient;
use App\Models\Treatment;
use App\Services\AlertService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

class TreatmentController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    /** الحالي أولاً، ثم الأحدث. */
    public function index(Patient $patient): AnonymousResourceCollection
    {
        return TreatmentResource::collection(
            $patient->treatments()->with(['medication', 'rituximab'])->orderByDesc('is_current')->latest('start_date')->latest('id')->get()
        );
    }

    public function show(Patient $patient, Treatment $treatment): TreatmentResource
    {
        AuditLog::record('view', $treatment);

        return new TreatmentResource($treatment);
    }

    public function store(TreatmentRequest $request, Patient $patient): JsonResponse
    {
        $treatment = $this->save(new Treatment(['patient_id' => $patient->id]), $request->validated());

        return (new TreatmentResource($treatment))->response()->setStatusCode(201);
    }

    public function update(TreatmentRequest $request, Patient $patient, Treatment $treatment): TreatmentResource
    {
        return new TreatmentResource($this->save($treatment, $request->validated()));
    }

    public function destroy(Patient $patient, Treatment $treatment): Response
    {
        abort_if($treatment->infusions()->exists(), 409, __('visits.treatment_has_infusions'));
        $treatment->delete();
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    private function save(Treatment $treatment, array $data): Treatment
    {
        DB::transaction(function () use ($treatment, $data) {
            $treatment->fill(Arr::except($data, 'rituximab'))->save();
            $profile = $treatment->rituximab()->first();

            if (empty($data['rituximab'])) {
                $profile?->delete();
            } else {
                ($profile ?? $treatment->rituximab()->make(['patient_id' => $treatment->patient_id]))->fill($data['rituximab'])->save();
            }
        });
        $this->alerts->refreshPatient($treatment->patient_id);

        return $treatment->fresh();
    }
}
