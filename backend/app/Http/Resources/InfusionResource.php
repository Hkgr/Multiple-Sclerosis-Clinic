<?php

namespace App\Http\Resources;

use App\Models\Infusion;
use App\Models\LabResult;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;
use Illuminate\Support\Arr;

/** @mixin Infusion */
class InfusionResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        $this->resource->loadMissing([...Infusion::LISTS, 'assessment', 'nextAppointment', 'appointment', 'treatment.medication', 'labPanels.results.test']);
        $panel = $this->labPanels->first();
        $appointment = fn ($row) => $row ? Arr::only($row->attributesToArray(), ['id', 'appointment_date', 'appointment_time', 'status']) : null;

        return [
            ...Arr::except($this->resource->attributesToArray(), ['patient_id', 'created_by', 'deleted_at']),
            ...collect(Infusion::LISTS)->mapWithKeys(fn ($list) => [
                $list => $this->$list->map(fn ($row) => Arr::except($row->attributesToArray(), 'infusion_id'))->values(),
            ]),
            'assessment' => $this->assessment ? new AssessmentResource($this->assessment) : null,
            'next_appointment' => $appointment($this->nextAppointment),
            // الموعد الذي أكملته الجلسة (للقراءة فقط: التعديل لا يغيّره)
            'appointment' => $appointment($this->appointment),
            // العلاج كما هو الآن، للمراجعة: حالته وتاريخ إيقافه وسببه
            'treatment' => $this->treatment ? [
                ...$this->treatment->only(['id', 'line_number', 'is_current', 'stop_reason']),
                'medication_name' => $this->treatment->medication_other ?? $this->treatment->medication?->name_en,
                'start_date' => $this->treatment->start_date?->toDateString(),
                'stop_date' => $this->treatment->stop_date?->toDateString(),
            ] : null,
            // تحاليل يوم التسريب التي يديرها نموذج الجلسة (WBC وALC وANC) بشكل الطلب نفسه، وتحليلها في نظام التحاليل
            'lab_panel_id' => $panel?->id,
            'lab_results' => $panel ? $panel->results->filter(fn (LabResult $result) => in_array($result->test->code, Infusion::LAB_CODES, true))
                ->sortBy('test.sort_order')->map(fn (LabResult $result) => ['code' => $result->test->code, 'value' => $result->numeric_value])->values() : [],
            // يُرسل مع التعديل والحذف (Infusion::revision)
            'revision' => $this->resource->revision(),
        ];
    }
}
