<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\InfusionRequest;
use App\Http\Resources\InfusionResource;
use App\Models\AuditLog;
use App\Models\Infusion;
use App\Models\Patient;
use App\Services\AlertService;
use App\Services\AppointmentPlanner;
use App\Support\Assessments;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

class InfusionController extends Controller
{
    public function __construct(private AlertService $alerts, private AppointmentPlanner $appointments) {}

    public function index(Patient $patient): JsonResponse
    {
        $infusions = $patient->infusions()->with('assessment')->latest('infusion_date')->latest('id')->get();

        return response()->json(['data' => $infusions->map(fn (Infusion $infusion) => [
            ...$infusion->only(['id', 'treatment_id', 'cycle_number', 'dose_mg', 'dose_completed', 'had_reaction', 'reaction_severity', 'next_dose_decision']),
            'infusion_date' => $infusion->infusion_date->toDateString(),
            'edss' => $infusion->assessment?->edss,
        ])]);
    }

    public function show(Patient $patient, Infusion $infusion): InfusionResource
    {
        AuditLog::record('view', $infusion);

        return new InfusionResource($infusion);
    }

    public function store(InfusionRequest $request, Patient $patient): JsonResponse
    {
        $infusion = $this->save(new Infusion(['patient_id' => $patient->id]), $request->validated());

        return (new InfusionResource($infusion))->response()->setStatusCode(201);
    }

    public function update(InfusionRequest $request, Patient $patient, Infusion $infusion): InfusionResource
    {
        return new InfusionResource($this->save($infusion, $request->validated()));
    }

    /** يحذف معها تقييمها، ويلغي الموعد القادم الذي حددته، ويعيد موعدها إلى "مجدول". */
    public function destroy(Patient $patient, Infusion $infusion): Response
    {
        DB::transaction(function () use ($infusion) {
            $infusion->assessment?->delete();
            $this->appointments->saveNext($infusion, null);
            $this->appointments->release($infusion);
            $infusion->delete();
        });
        $this->alerts->refreshPatient($patient->id);

        return response()->noContent();
    }

    private function save(Infusion $infusion, array $data): Infusion
    {
        DB::transaction(function () use ($infusion, $data) {
            $infusion->fill(Arr::except($data, [...Infusion::LISTS, 'assessment', 'next_appointment']))->save();

            foreach (Infusion::LISTS as $list) {
                $infusion->replaceList($list, $data[$list] ?? []);
            }

            $date = $infusion->infusion_date->toDateString();
            Assessments::save($infusion, 'infusion', $data['assessment'] ?? null, ['assessment_date' => $date]);
            $this->appointments->saveNext($infusion, $data['next_appointment'] ?? null);
            $this->appointments->complete($infusion, $date);
        });
        $this->alerts->refreshPatient($infusion->patient_id);

        return $infusion->fresh();
    }
}
