<?php

namespace App\Http\Resources;

use App\Models\Patient;
use App\Models\Visit;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;

/** @mixin Visit */
class VisitResource extends JsonResource
{
    /**
     * الزيارة وعلاقاتها وبصمتها من نسخة واحدة: تُقرأ كلها هنا، في معاملة واحدة وتحت قفل قراءة مشترك على صف المريض.
     * كل كتابة تمس الزيارة أو مواعيدها (حفظ الزيارة وتعديلها وحذفها، وحجز الموعد وتعديله وتغيير حالته) تقفل المريض للكتابة أولاً،
     * فلا تمر كتابة بين قراءة البيانات وحساب البصمة، أياً كان وقت تحويل المورد إلى JSON (بعد انتهاء معاملة الحفظ مثلاً).
     * لا يُعتمد على نسخة النموذج الممرَّرة: قد تكون قُرئت قبل كتابة متزامنة.
     */
    public function toArray(Request $request): array
    {
        return DB::transaction(function () use ($request) {
            Patient::whereKey($this->resource->patient_id)->sharedLock()->first();
            $visit = Visit::with([...Visit::LISTS, 'assessment.assessor:id,name', 'appointment', 'nextAppointment', 'doctor', 'treatment.medication'])->find($this->resource->getKey());
            abort_if($visit === null, 404);

            return [
                ...Arr::except($visit->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
                'doctor_name' => $visit->doctor?->name,
                'treatment_name' => $visit->treatment ? ($visit->treatment->medication_other ?? $visit->treatment->medication->name_en) : null,
                ...collect(Visit::LISTS)->mapWithKeys(fn ($list) => [
                    $list => $visit->$list->map(fn ($row) => Arr::except($row->attributesToArray(), 'visit_id'))->values(),
                ]),
                // يُحوَّل هنا داخل المعاملة نفسها، لا عند تحويل الاستجابة لاحقاً
                'assessment' => $visit->assessment ? (new AssessmentResource($visit->assessment))->resolve($request) : null,
                'appointment' => $visit->appointment
                    ? Arr::only($visit->appointment->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'appointment_type', 'visit_type', 'status'])
                    : null,
                'next_appointment' => $visit->nextAppointment ? Arr::only($visit->nextAppointment->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'status']) : null,
                'revision' => $visit->revision(),
            ];
        });
    }
}
