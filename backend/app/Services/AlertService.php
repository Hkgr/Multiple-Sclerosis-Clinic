<?php

namespace App\Services;

use App\Models\Alert;
use App\Models\Appointment;
use App\Models\Medication;
use App\Support\Clinic;
use Carbon\CarbonInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * يحسب التنبيهات من بيانات المرضى المتابَعين.
 * أي شاشة تغيّر بيانات تدخل في القواعد تستدعي refreshPatient() بعد الحفظ.
 */
class AlertService
{
    /** يعيد الحساب إذا مضت المدة المحددة، لأن بعض التنبيهات يظهر بمرور الوقت وحده. */
    public function refreshIfStale(): void
    {
        if (Cache::add('alerts-fresh', true, now()->addMinutes(config('alerts.refresh_minutes')))) {
            try {
                $this->refresh();
            } catch (\Throwable $e) {
                Cache::forget('alerts-fresh');
                throw $e;
            }
        }
    }

    /** البيانات حُفظت قبل هذا، فخطأ هنا يُسجَّل ولا يُفشل الطلب. */
    public function refreshPatient(int $patientId): void
    {
        rescue(fn () => $this->refresh($patientId));
    }

    public function refresh(?int $patientId = null): void
    {
        DB::transaction(function () use ($patientId) {
            $key = fn ($alert) => "$alert->patient_id|$alert->rule|$alert->subject";
            $found = $this->find($patientId)->keyBy($key);
            $existing = Alert::when($patientId, fn ($q) => $q->where('patient_id', $patientId))->get()->keyBy($key);

            foreach ($found as $id => $row) {
                $alert = $existing->get($id);

                if (! $alert) {
                    // طلبان معاً لا ينتجان تنبيهين
                    DB::table('alerts')->insertOrIgnore(['details' => json_encode($row->details), 'raised_at' => now()] + (array) $row);
                } elseif ($alert->resolved_at || $this->isWorse($row->level, $alert->level)) {
                    // عاد السبب أو اشتد: تنبيه جديد للجميع
                    $alert->readers()->detach();
                    $alert->update([
                        'level' => $row->level, 'details' => $row->details, 'raised_at' => now(),
                        'resolved_at' => null, 'handled_at' => null, 'handled_by' => null, 'handled_note' => null,
                    ]);
                } elseif ($alert->level !== $row->level || $alert->details != $row->details) {
                    $alert->update(['level' => $row->level, 'details' => $row->details]);
                }
            }

            Alert::whereKey($existing->diffKeys($found)->whereNull('resolved_at')->modelKeys())->update(['resolved_at' => now()]);
        });
    }

    private function isWorse(string $new, string $old): bool
    {
        return array_search($new, Alert::LEVELS) < array_search($old, Alert::LEVELS);
    }

    /** @return Collection<int, object{patient_id: int, rule: string, subject: string, level: string, details: array}> */
    private function find(?int $patientId): Collection
    {
        $today = Clinic::today();

        // المرضى المتابَعون فقط. p = المريض في كل القواعد
        $patients = fn () => DB::table('patients as p')
            ->whereNull('p.deleted_at')
            ->where('p.follow_up_status', 'active')
            ->when($patientId, fn ($q) => $q->where('p.id', $patientId));

        return collect([
            ...$this->labLimits($patients),
            ...$this->infusionsAfterTreatmentStop($patients, $today),
            ...$this->stoppedInfusions($patients, $today), // بعد السابق: سببه أدق عند اجتماعهما
            ...$this->infusionsWithoutLabs($patients, $today),
            ...$this->overdueMri($patients, $today),
            ...$this->missedAppointments($patients, $today),
            ...$this->unassessedRelapses($patients, $today),
            ...$this->pregnancyOnTreatment($patients),
        ]);
    }

    /** آخر نتيجة لكل تحليل خارج الحد. إذا انطبق حدّان يؤخذ الأشد. */
    private function labLimits(callable $patients): iterable
    {
        $limits = collect(config('alerts.lab_limits'))->sortBy(fn ($limit) => array_search($limit['level'], Alert::LEVELS));

        foreach ($limits->groupBy('test') as $test => $testLimits) {
            $latest = $patients()
                ->join('lab_panels as l', fn ($j) => $j->on('l.patient_id', 'p.id')->whereNull('l.deleted_at'))
                ->join('lab_results as r', 'r.panel_id', 'l.id')
                ->join('lab_tests as t', 't.id', 'r.test_id')
                ->where('t.code', $test)->whereNotNull('r.numeric_value')
                ->orderByDesc('l.panel_date')->orderByDesc('l.id')
                ->get(['p.id', 'l.id as panel_id', 'l.panel_date', 'r.numeric_value', 't.unit'])
                ->unique('id');

            $medications = $this->currentTreatments($patients)->get(['p.id', 'm.name_en'])->groupBy('id');

            foreach ($latest as $result) {
                $value = (float) $result->numeric_value;
                $current = $medications->get($result->id, collect())->pluck('name_en');

                $limit = $testLimits->first(fn ($limit) => ((isset($limit['below']) && $value < $limit['below']) || (isset($limit['above']) && $value > $limit['above']))
                    && (empty($limit['medications']) || $current->intersect($limit['medications'])->isNotEmpty()));

                if ($limit) {
                    yield $this->row($result->id, 'lab_limit', "$result->panel_id:$test", $limit['level'], [
                        'test' => $test, 'value' => $value, 'unit' => $result->unit, 'date' => $result->panel_date,
                        'treatment' => $current->implode(' + ') ?: null,
                    ]);
                }
            }
        }
    }

    /** موعد تسريب قادم رغم أن قرار آخر جرعة هو الإيقاف. */
    private function stoppedInfusions(callable $patients, CarbonInterface $today): iterable
    {
        $rows = $this->upcomingInfusions($patients, $today)
            ->join('infusions as i', fn ($j) => $j->on('i.patient_id', 'p.id')->whereNull('i.deleted_at'))
            ->whereNotExists(fn ($q) => $q->from('infusions as newer')->whereColumn('newer.patient_id', 'p.id')->whereNull('newer.deleted_at')
                ->whereRaw('(newer.infusion_date, newer.id) > (i.infusion_date, i.id)'))
            ->where('i.next_dose_decision', 'stop')
            ->get(['p.id', 'a.id as appointment_id', 'a.appointment_date', 'i.postpone_stop_reason']);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'infusion_stopped', $row->appointment_id, 'critical', [
                'date' => $row->appointment_date, 'reason' => $row->postpone_stop_reason,
            ]);
        }
    }

    /** موعد تسريب قادم بعد إيقاف علاج Rituximab نفسه. */
    private function infusionsAfterTreatmentStop(callable $patients, CarbonInterface $today): iterable
    {
        $rituximab = fn (bool $isCurrent) => fn ($q) => $q->from('treatments as t')->join('medications as m', 'm.id', 't.medication_id')
            ->whereColumn('t.patient_id', 'p.id')->whereNull('t.deleted_at')
            ->where('m.name_en', Medication::RITUXIMAB)->where('t.is_current', $isCurrent);

        $rows = $this->upcomingInfusions($patients, $today)
            ->whereExists($rituximab(false))->whereNotExists($rituximab(true))
            ->get(['p.id', 'a.id as appointment_id', 'a.appointment_date']);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'infusion_stopped', $row->appointment_id, 'critical', ['date' => $row->appointment_date, 'reason' => null]);
        }
    }

    private function infusionsWithoutLabs(callable $patients, CarbonInterface $today): iterable
    {
        $rows = $this->upcomingInfusions($patients, $today)
            ->where('a.appointment_date', '<=', $today->copy()->addDays(config('alerts.infusion_days_ahead'))->toDateString())
            ->whereNotExists(fn ($q) => $q->from('lab_panels as l')
                ->join('lab_results as r', 'r.panel_id', 'l.id')
                ->join('lab_tests as t', 't.id', 'r.test_id')
                ->whereColumn('l.patient_id', 'p.id')->whereNull('l.deleted_at')
                ->where('t.code', 'WBC')->whereNotNull('r.numeric_value')
                ->whereRaw('l.panel_date >= DATE_SUB(a.appointment_date, INTERVAL ? DAY)', [config('alerts.cbc_valid_days')]))
            ->get(['p.id', 'a.id as appointment_id', 'a.appointment_date']);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'infusion_labs_missing', $row->appointment_id, 'warning', ['date' => $row->appointment_date]);
        }
    }

    /**
     * من لا MRI له إطلاقاً تُحسب مدته من تاريخ التسجيل. إن عُرف بالشهر أو السنة فقط،
     * تُحسب من آخر يوم فيهما: الرسالة تقول «أكثر من N شهراً»، فيجب أن يكون ذلك مؤكداً.
     */
    private function overdueMri(callable $patients, CarbonInterface $today): iterable
    {
        $months = config('alerts.mri_months');
        $registered = <<<'SQL'
            CASE p.registration_date_precision
              WHEN 'year' THEN DATE_ADD(MAKEDATE(YEAR(p.registration_date), 1), INTERVAL 1 YEAR) - INTERVAL 1 DAY
              WHEN 'month' THEN LAST_DAY(p.registration_date)
              ELSE p.registration_date
            END
            SQL;
        $rows = $patients()
            ->leftJoin('mri_scans as s', fn ($j) => $j->on('s.patient_id', 'p.id')->whereNull('s.deleted_at'))
            ->groupBy('p.id', 'p.registration_date', 'p.registration_date_precision')
            ->havingRaw("COALESCE(MAX(s.scan_date), $registered) < ?", [$today->copy()->subMonthsNoOverflow($months)->toDateString()])
            ->get(['p.id', DB::raw('MAX(s.scan_date) as last_scan')]);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'mri_overdue', $row->last_scan ?? 'none', 'warning', ['date' => $row->last_scan, 'months' => $months]);
        }
    }

    /** آخر موعد مضى ولم يتم، ولا موعد قادم من النوع نفسه، ولا زيارة أو تسريب بعده. */
    private function missedAppointments(callable $patients, CarbonInterface $today): iterable
    {
        $rows = $patients()
            ->join('appointments as a', 'a.patient_id', 'p.id')
            ->where('a.appointment_date', '<', $today->toDateString())
            ->whereIn('a.status', ['scheduled', 'missed'])
            ->whereNotExists(fn ($q) => $q->from('appointments as later')->whereColumn('later.patient_id', 'p.id')
                ->whereColumn('later.appointment_type', 'a.appointment_type')->where('later.status', '<>', 'cancelled')
                ->whereRaw('(later.appointment_date, later.id) > (a.appointment_date, a.id)'))
            ->whereNotExists(fn ($q) => $q->from('visits as v')->whereColumn('v.patient_id', 'p.id')->whereNull('v.deleted_at')
                ->where('a.appointment_type', 'follow_up')->whereColumn('v.visit_date', '>=', 'a.appointment_date'))
            ->whereNotExists(fn ($q) => $q->from('infusions as i')->whereColumn('i.patient_id', 'p.id')->whereNull('i.deleted_at')
                ->where('a.appointment_type', 'infusion')->whereColumn('i.infusion_date', '>=', 'a.appointment_date'))
            ->get(['p.id', 'a.id as appointment_id', 'a.appointment_date', 'a.appointment_type']);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'appointment_missed', $row->appointment_id, 'warning', [
                'date' => $row->appointment_date, 'appointment_type' => $row->appointment_type,
            ]);
        }
    }

    private function unassessedRelapses(callable $patients, CarbonInterface $today): iterable
    {
        $rows = $patients()
            ->join('relapses as r', fn ($j) => $j->on('r.patient_id', 'p.id')->whereNull('r.deleted_at'))
            ->whereNull('r.assessment_date')
            ->where(fn ($q) => $q->whereNull('r.pseudo_relapse')->orWhere('r.pseudo_relapse', '<>', 'yes'))
            ->where('r.onset_date', '>=', $today->copy()->subDays(config('alerts.relapse_days'))->toDateString())
            ->get(['p.id', 'r.id as relapse_id', 'r.onset_date']);

        foreach ($rows as $row) {
            yield $this->row($row->id, 'relapse_unassessed', $row->relapse_id, 'warning', ['date' => $row->onset_date]);
        }
    }

    /** حمل مستمر في سجل الحمل (2.3) يكفي للتنبيه، ولو لم تُحدَّث الحالة الإنجابية. */
    private function pregnancyOnTreatment(callable $patients): iterable
    {
        $rows = $this->currentTreatments($patients)
            ->leftJoinSub(DB::table('pregnancies')->whereNull('deleted_at')->where('outcome', 'ongoing')->select('patient_id')->distinct(), 'g', 'g.patient_id', 'p.id')
            ->where(fn ($q) => $q->whereNotNull('g.patient_id')->orWhereIn('p.reproductive_status', ['planning', 'pregnant', 'breastfeeding']))
            ->get(['p.id', DB::raw("IF(g.patient_id IS NULL, p.reproductive_status, 'pregnant') as reproductive_status"), 'm.name_en', 't.medication_other'])
            ->groupBy('id');

        foreach ($rows as $id => $treatments) {
            $status = $treatments[0]->reproductive_status;
            yield $this->row($id, 'pregnancy_treatment', 'current', $status === 'pregnant' ? 'critical' : 'info', [
                'reproductive_status' => $status,
                'treatment' => $treatments->map(fn ($t) => $t->medication_other ?? $t->name_en)->implode(' + '),
            ]);
        }
    }

    private function currentTreatments(callable $patients): Builder
    {
        return $patients()
            ->join('treatments as t', fn ($j) => $j->on('t.patient_id', 'p.id')->whereNull('t.deleted_at')->where('t.is_current', true))
            ->join('medications as m', 'm.id', 't.medication_id')
            ->orderBy('t.id');
    }

    private function upcomingInfusions(callable $patients, CarbonInterface $today): Builder
    {
        return $patients()
            ->join('appointments as a', 'a.patient_id', 'p.id')
            ->where('a.appointment_type', 'infusion')->whereIn('a.status', Appointment::ACTIVE)
            ->where('a.appointment_date', '>=', $today->toDateString());
    }

    private function row(int $patientId, string $rule, string|int $subject, string $level, array $details): object
    {
        return (object) ['patient_id' => $patientId, 'rule' => $rule, 'subject' => (string) $subject, 'level' => $level, 'details' => $details];
    }
}
