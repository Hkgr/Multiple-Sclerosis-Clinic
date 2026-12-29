<?php

namespace App\Support;

use App\Models\Alert;
use App\Models\Appointment;
use App\Models\Infusion;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * ما يعرضه AppointmentResource مع كل موعد: آخر EDSS وتغيّره والعلاج الحالي، ولمواعيد التسريب آخر تسريبة
 * وتنبيهاتها. بطلب واحد لكل المرضى. يستعمله AppointmentController، وIdempotency حين يعيد حجزاً محفوظاً.
 */
class AppointmentSummary
{
    public static function attach(Collection $appointments): Collection
    {
        (new EloquentCollection($appointments))->loadMissing('patient.currentDiagnosis');
        $ids = $appointments->pluck('patient_id')->unique();

        $edss = DB::table('v_edss_history')->whereIn('patient_id', $ids)->where('recency', '<=', 2)
            ->orderBy('recency')->get()->groupBy('patient_id');
        $treatments = DB::table('treatments as t')->join('medications as m', 'm.id', 't.medication_id')
            ->whereIn('t.patient_id', $ids)->where('t.is_current', true)->whereNull('t.deleted_at')
            ->orderBy('t.id')->get(['t.patient_id', DB::raw('COALESCE(t.medication_other, m.name_en) as name')])->groupBy('patient_id');

        $infusionPatients = $appointments->where('appointment_type', 'infusion')->pluck('patient_id')->unique();
        $infusions = Infusion::whereIn('patient_id', $infusionPatients)->orderByDesc('infusion_date')->orderByDesc('id')->get()->unique('patient_id')->keyBy('patient_id');
        $alerts = Alert::whereNull('resolved_at')->whereIn('rule', ['infusion_stopped', 'infusion_labs_missing'])
            ->whereIn('patient_id', $infusionPatients)->get()->groupBy('subject');

        return $appointments->each(function (Appointment $appointment) use ($edss, $treatments, $infusions, $alerts) {
            if ($appointment->appointment_type === 'infusion') {
                $last = $infusions->get($appointment->patient_id);
                $appointment->infusion = [
                    'last_date' => $last?->infusion_date->toDateString(),
                    'last_cycle' => $last?->cycle_number,
                    'last_dose_mg' => $last?->dose_mg,
                    'alerts' => $alerts->get((string) $appointment->id, collect())->pluck('rule')->values(),
                ];
            }

            $values = $edss->get($appointment->patient_id, collect())->pluck('edss')->map(floatval(...));
            $appointment->edss = $values->get(0);
            $appointment->edss_change = $values->count() === 2 ? $values[0] - $values[1] : null;
            $appointment->treatment = $treatments->get($appointment->patient_id)?->pluck('name')->implode(' + ');
        });
    }

    /** موعد واحد كما يُعرض، أو null إن حُذف مريضه (فلا يُعاد كأنه محفوظ للتو) */
    public static function one(Appointment $appointment): ?Appointment
    {
        $appointment = $appointment->fresh();

        return $appointment?->patient ? self::attach(collect([$appointment]))->first() : null;
    }
}
