<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\LabPanelRequest;
use App\Http\Resources\LabPanelResource;
use App\Models\AuditLog;
use App\Models\LabPanel;
use App\Models\Patient;
use App\Services\AlertService;
use App\Support\Idempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

class LabPanelController extends Controller
{
    public function __construct(private AlertService $alerts) {}

    /** كل التحاليل مع نتائجها، الأحدث أولاً: لجدول 5.3 والمخططات. */
    public function index(Patient $patient): AnonymousResourceCollection
    {
        return LabPanelResource::collection($patient->labs()->with('results.test')->latest('panel_date')->latest('id')->get());
    }

    public function show(Patient $patient, LabPanel $lab): LabPanelResource
    {
        AuditLog::record('view', $lab);

        return new LabPanelResource($lab);
    }

    public function store(LabPanelRequest $request, Patient $patient): JsonResponse
    {
        $response = Idempotency::create($request, 'labs', fn () => $this->save(new LabPanel(['patient_id' => $patient->id]), $request));
        $this->alerts->refreshPatient($patient->id);

        return $response;
    }

    public function update(LabPanelRequest $request, Patient $patient, LabPanel $lab): LabPanelResource
    {
        DB::transaction(fn () => $this->save($lab, $request));
        $this->alerts->refreshPatient($patient->id);

        return new LabPanelResource($lab->fresh());
    }

    public function destroy(Patient $patient, LabPanel $lab): Response
    {
        $lab->delete();
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    private function save(LabPanel $panel, LabPanelRequest $request): LabPanel
    {
        $panel->fill(Arr::except($request->validated(), 'results'))->save();
        $panel->replaceList('results', $request->results());

        return $panel;
    }
}
