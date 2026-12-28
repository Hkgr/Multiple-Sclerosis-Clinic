<?php

namespace App\Services;

use App\Models\Patient;
use App\Support\Clinic;
use Illuminate\Support\Facades\DB;

/**
 * الملخص السريري لمريض (القسم 0 في السجل الورقي) لتبويب «نظرة عامة».
 *
 * المصدر الأول v_patient_summary، وما لا يحمله العرض يُقرأ بعدد ثابت من الاستعلامات (لا N+1):
 * - تاريخ EDSS كاملاً (v_edss_history) لمخطط التطور، وتاريخ التقييم السابق وسياق كل تقييم.
 * - آخر التحاليل بتواريخها ووحداتها (v_latest_labs مع lab_tests)، والعرض يحمل القيم فقط.
 * - الانتكاسات خلال 12 شهراً والموعد القادم حسب يوم العيادة: العرض يستخدم CURDATE() بتوقيت قاعدة البيانات،
 *   والتطبيق يعمل بـ UTC، فيُعاد الحساب نفسه (القاعدة نفسها: دون الانتكاسة الكاذبة) بـ Clinic::today().
 *
 * لا يحمل الرقم الوطني ولا الاسم: الرأس يأخذهما من GET /patients/{id}.
 * لا حدود طبية ولا تفسير: القيم كما سُجّلت، وnull = لم يُسجَّل.
 */
class PatientSummary
{
    /** تحاليل القسم 0 بالترتيب */
    public const LABS = ['WBC', 'HB', 'PLT', 'ALC'];

    public function for(Patient $patient): array
    {
        $row = DB::table('v_patient_summary')->where('patient_id', $patient->id)->first();
        $today = Clinic::today();

        $diagnosis = DB::table('diagnoses')->where('current_patient_id', $patient->id)
            ->first(['id', 'diagnosis', 'diagnosis_other', 'phenotype', 'disease_activity', 'diagnosis_date', 'diagnosis_date_precision']);

        // الأقدم أولاً، كما يُرسم على محور الزمن. الترتيب نفسه في العرض (التاريخ ثم المعرّف)
        $edss = DB::table('v_edss_history')->where('patient_id', $patient->id)
            ->orderBy('assessment_date')->orderBy('assessment_id')
            ->get(['assessment_id', 'assessment_date', 'context', 'edss'])
            ->map(fn ($point) => [
                'assessment_id' => (int) $point->assessment_id,
                'date' => $point->assessment_date,
                'context' => $point->context,
                'edss' => (float) $point->edss,
            ]);
        $current = $edss->last();
        $previous = $edss->count() > 1 ? $edss->get($edss->count() - 2) : null;

        $history = DB::table('disease_history')->where('patient_id', $patient->id)
            ->first(['relapses_before_registration', 'relapses_12m_before_registration']);
        $relapses = DB::table('relapses')->where('patient_id', $patient->id)->whereNull('deleted_at')
            ->whereRaw("COALESCE(pseudo_relapse, 'no') <> 'yes'")
            ->selectRaw('COUNT(*) AS total, SUM(onset_date > ?) AS recent', [$today->copy()->subMonths(12)->toDateString()])
            ->first();

        $labs = DB::table('lab_tests as t')
            ->leftJoin('v_latest_labs as l', fn ($join) => $join->on('l.test_code', '=', 't.code')->where('l.patient_id', $patient->id))
            ->whereIn('t.code', self::LABS)
            ->get(['t.code', 't.unit', 'l.panel_date', 'l.numeric_value', 'l.qualitative_result'])
            ->keyBy('code');

        $visitId = $row?->last_visit_id;
        $visit = $visitId ? DB::table('visits')->where('id', $visitId)->first(['treatment_decision_other']) : null;
        $orders = $visitId ? DB::table('visit_orders')->where('visit_id', $visitId)->orderBy('order_type')->get(['order_type', 'details']) : collect();
        $referrals = $visitId ? DB::table('visit_referrals')->where('visit_id', $visitId)->orderBy('specialty')->get(['specialty', 'details']) : collect();

        $treatments = DB::table('treatments as t')->join('medications as m', 'm.id', '=', 't.medication_id')
            ->where('t.patient_id', $patient->id)->where('t.is_current', true)->whereNull('t.deleted_at')
            ->orderBy('t.start_date')->orderBy('t.id')
            ->get(['t.id', 'm.name_en', 't.medication_other', 't.dose_regimen', 't.start_date']);

        $nextFollowUp = DB::table('appointments')->where('patient_id', $patient->id)
            ->where('appointment_type', 'follow_up')->where('status', 'scheduled')
            ->where('appointment_date', '>=', $today->toDateString())
            ->orderBy('appointment_date')->orderBy('appointment_time')
            ->first(['appointment_date', 'appointment_time']);

        return [
            'today' => $today->toDateString(),
            'follow_up_status' => $patient->follow_up_status,
            'follow_up_status_date' => $patient->follow_up_status_date?->toDateString(),
            'diagnosis' => $diagnosis ? [
                'id' => (int) $diagnosis->id,
                'diagnosis' => $diagnosis->diagnosis,
                'diagnosis_other' => $diagnosis->diagnosis_other,
                'phenotype' => $diagnosis->phenotype,
                'disease_activity' => $diagnosis->disease_activity,
                'diagnosis_date' => $diagnosis->diagnosis_date,
                'diagnosis_date_precision' => $diagnosis->diagnosis_date_precision,
            ] : null,
            'edss' => [
                'current' => $current,
                'previous' => $previous,
                // الفرق المسجّل فقط، دون وصفه بتحسن أو تدهور
                'change' => $current && $previous ? round($current['edss'] - $previous['edss'], 1) : null,
                'history' => $edss->values(),
            ],
            'relapses' => [
                // أحداث مسجّلة في النظام. غيابها لا يعني أن المريض بلا انتكاسات
                'recorded_total' => (int) ($relapses->total ?? 0),
                'recorded_last_12m' => (int) ($relapses->recent ?? 0),
                'last_onset_date' => $row?->last_relapse_date,
                // من التاريخ المرضي عند التسجيل: منفصلة عن الأحداث المسجّلة ولا تُجمع معها
                'before_registration' => $history?->relapses_before_registration,
                'in_12m_before_registration' => $history?->relapses_12m_before_registration,
            ],
            'treatment' => [
                'current' => $treatments->map(fn ($treatment) => [
                    'id' => (int) $treatment->id,
                    'medication' => $treatment->medication_other ?? $treatment->name_en,
                    'dose_regimen' => $treatment->dose_regimen,
                    'start_date' => $treatment->start_date,
                ])->values(),
                'last_infusion_date' => $row?->last_infusion_date,
            ],
            'mri' => [
                'last_scan_date' => $row?->last_mri_date,
                'radiological_activity' => $row?->radiological_activity,
            ],
            'labs' => array_map(fn (string $code) => [
                'code' => $code,
                'unit' => $labs[$code]->unit ?? null,
                'date' => $labs[$code]->panel_date ?? null,
                'value' => isset($labs[$code]->numeric_value) ? (float) $labs[$code]->numeric_value : null,
                'qualitative_result' => $labs[$code]->qualitative_result ?? null,
            ], self::LABS),
            'last_visit' => $visitId ? [
                'id' => (int) $visitId,
                'date' => $row->last_visit_date,
                'disease_status' => $row->disease_status,
                'treatment_decision' => $row->treatment_decision,
                'treatment_decision_other' => $visit?->treatment_decision_other,
                'clinical_notes' => $row->clinical_notes,
                'requested_tests' => $orders->map(fn ($order) => ['code' => $order->order_type, 'details' => $order->details])->values(),
                'requested_referrals' => $referrals->map(fn ($referral) => ['code' => $referral->specialty, 'details' => $referral->details])->values(),
            ] : null,
            'next_follow_up' => $nextFollowUp ? [
                'date' => $nextFollowUp->appointment_date,
                'time' => $nextFollowUp->appointment_time ? substr($nextFollowUp->appointment_time, 0, 5) : null,
            ] : null,
            'last_education_date' => $row?->last_education_date,
        ];
    }
}
