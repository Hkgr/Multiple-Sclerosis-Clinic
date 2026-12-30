<?php

namespace App\Http\Resources;

use App\Models\Infusion;
use App\Models\LabResult;
use App\Models\Patient;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** @mixin Infusion */
class InfusionResource extends JsonResource
{
    /**
     * الجلسة وعلاقاتها وبصمتها من نسخة واحدة (كما في VisitResource): تُقرأ كلها هنا، في معاملة واحدة وتحت قفل قراءة مشترك على صف المريض.
     * كل كتابة تمس الجلسة أو قوائمها أو تقييمها أو مواعيدها أو علاجها أو تحاليلها تقفل المريض للكتابة أولاً
     * (InfusionController، AppointmentController، VisitController عبر AppointmentPlanner، TreatmentController، LabPanelController)،
     * فلا تمر كتابة بين قراءة البيانات وحساب البصمة، أياً كان وقت تحويل المورد (بعد الحفظ، أو عند إعادة الرد بمفتاح المحاولة).
     * لا يُعتمد على نسخة النموذج الممرَّرة: قد تكون قُرئت قبل كتابة متزامنة.
     */
    public function toArray(Request $request): array
    {
        return DB::transaction(function () use ($request) {
            Patient::whereKey($this->resource->patient_id)->sharedLock()->first();
            $infusion = Infusion::with([...Infusion::LISTS, 'assessment.assessor:id,name', 'nextAppointment', 'appointment', 'treatment.medication', 'labPanels.results.test'])
                ->find($this->resource->getKey());
            abort_if($infusion === null, 404);

            $day = Infusion::dayPanels($infusion->labPanels, $infusion->infusion_date->toDateString());
            // أكثر من تحليل مرتبط بيوم الجلسة: لا يُختار أحدها اعتباطاً، فلا تُعرض قيم ولا تُعدَّل من نموذج الجلسة
            $panel = $day->count() === 1 ? $day->first() : null;
            $appointment = fn ($row) => $row ? Arr::only($row->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'status']) : null;

            return [
                ...Arr::except($infusion->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
                ...collect(Infusion::LISTS)->mapWithKeys(fn ($list) => [
                    $list => $infusion->$list->map(fn ($row) => Arr::except($row->attributesToArray(), 'infusion_id'))->values(),
                ]),
                // يُحوَّل هنا داخل المعاملة نفسها، لا عند تحويل الاستجابة لاحقاً
                'assessment' => $infusion->assessment ? (new AssessmentResource($infusion->assessment))->resolve($request) : null,
                'next_appointment' => $appointment($infusion->nextAppointment),
                // الموعد الذي أكملته الجلسة (للقراءة فقط: التعديل لا يغيّره)
                'appointment' => $appointment($infusion->appointment),
                // العلاج كما هو الآن، للمراجعة: حالته وتاريخ إيقافه وسببه
                'treatment' => $infusion->treatment ? [
                    ...$infusion->treatment->only(['id', 'line_number', 'is_current', 'stop_reason']),
                    'medication_name' => $infusion->treatment->medication_other ?? $infusion->treatment->medication?->name_en,
                    'start_date' => $infusion->treatment->start_date?->toDateString(),
                    'stop_date' => $infusion->treatment->stop_date?->toDateString(),
                ] : null,
                // تحاليل يوم التسريب التي يديرها نموذج الجلسة (WBC وALC وANC) بشكل الطلب نفسه، من تحليل يوم الجلسة وحده
                'lab_panel_id' => $panel?->id,
                'lab_results' => $panel ? $panel->results->filter(fn (LabResult $result) => in_array($result->test->code, Infusion::LAB_CODES, true))
                    ->sortBy('test.sort_order')->map(fn (LabResult $result) => ['code' => $result->test->code, 'value' => $result->numeric_value])->values() : [],
                'day_labs_ambiguous' => $day->count() > 1,
                // كل التحاليل المرتبطة بالجلسة (في يومها أو غيره) للانتقال إليها في سجل التحاليل. لا قيم هنا
                'linked_labs' => $infusion->labPanels->map(fn ($panel) => ['id' => $panel->id, 'panel_date' => $panel->panel_date?->toDateString()])->values(),
                // يُرسل مع التعديل والحذف (Infusion::revision)
                'revision' => $infusion->revision(),
            ];
        });
    }
}
