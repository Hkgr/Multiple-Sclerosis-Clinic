<?php

namespace App\Http\Resources;

use App\Models\Alert;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/** @mixin Alert */
class AlertResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            ...$this->only(['id', 'level', 'rule', 'details']),
            'message' => $this->message(),
            // تنبيه حد تحليل يخص تحليلاً محدداً (subject = رقم التحليل:الرمز)، فيُربط به بدقة. غيره بلا تحليل
            'lab_panel_id' => $this->rule === 'lab_limit' ? (int) strstr((string) $this->subject, ':', true) : null,
            'patient' => $this->patient->only(['id', 'code', 'full_name']),
            'is_read' => (bool) $this->is_read,
            'raised_at' => $this->raised_at,
            'resolved_at' => $this->resolved_at,
            'handled' => $this->handled_at ? [
                'at' => $this->handled_at,
                'by' => $this->handler?->name,
                'note' => $this->handled_note,
            ] : null,
        ];
    }

    private function message(): string
    {
        $details = $this->details;
        $key = $this->rule.match ($this->rule) {
            'lab_limit' => $details['treatment'] ? '_on_treatment' : '',
            'mri_overdue' => $details['date'] ? '' : '_none',
            'appointment_missed' => '_'.$details['appointment_type'],
            'pregnancy_treatment' => '_'.$details['reproductive_status'],
            default => '',
        };

        return __("alerts.$key", array_map(strval(...), $details), 'ar');
    }
}
