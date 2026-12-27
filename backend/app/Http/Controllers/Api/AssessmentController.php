<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AssessmentRequest;
use App\Http\Resources\AssessmentResource;
use App\Models\NeuroAssessment;
use App\Models\Patient;
use App\Support\Assessments;
use App\Support\Idempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;

class AssessmentController extends Controller
{
    /** كل تقييمات المريض من كل المصادر، الأحدث أولاً: لمخطط EDSS. */
    public function index(Patient $patient): AnonymousResourceCollection
    {
        return AssessmentResource::collection($patient->assessments()->latest('assessment_date')->latest('id')->get());
    }

    public function show(Patient $patient, NeuroAssessment $assessment): AssessmentResource
    {
        return new AssessmentResource($assessment);
    }

    public function store(AssessmentRequest $request, Patient $patient): JsonResponse
    {
        // إعادة الطلب نفسه بعد انقطاع الاتصال تعيد التقييم نفسه ولا تكرره
        return Idempotency::create($request, 'assessments', fn () => $patient->assessments()->create(Assessments::normalize($request->validated())));
    }

    public function update(AssessmentRequest $request, Patient $patient, NeuroAssessment $assessment): AssessmentResource
    {
        $this->ensureStandalone($assessment);
        $assessment->update(Assessments::normalize($request->validated()));

        return new AssessmentResource($assessment->fresh());
    }

    public function destroy(Patient $patient, NeuroAssessment $assessment): Response
    {
        $this->ensureStandalone($assessment);
        $assessment->delete();

        return response()->noContent();
    }

    private function ensureStandalone(NeuroAssessment $assessment): void
    {
        abort_if($assessment->visit_id || $assessment->infusion_id || $assessment->relapse_id, 409, __('visits.assessment_belongs_to_visit'));
    }
}
