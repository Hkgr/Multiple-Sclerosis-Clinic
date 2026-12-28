<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** ملخص المريض يعرض دقة تاريخ التسجيل وتاريخ التشخيص، حتى لا يُقرأ أول الشهر أو السنة كيوم معروف. */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement($this->view(true));
    }

    public function down(): void
    {
        DB::statement($this->view(false));
    }

    private function view(bool $withPrecision): string
    {
        $sql = <<<'SQL'
            CREATE OR REPLACE VIEW v_patient_summary AS
            SELECT
              p.id AS patient_id, p.national_id, p.full_name, p.registration_date, {{registration}}p.follow_up_status,
              d.diagnosis, d.diagnosis_other, d.phenotype, d.diagnosis_date, {{diagnosis}}
              (SELECT MAX(r.onset_date) FROM relapses r
                 WHERE r.patient_id = p.id AND r.deleted_at IS NULL AND COALESCE(r.pseudo_relapse,'no') <> 'yes') AS last_relapse_date,
              (SELECT COUNT(*) FROM relapses r
                 WHERE r.patient_id = p.id AND r.deleted_at IS NULL AND COALESCE(r.pseudo_relapse,'no') <> 'yes'
                   AND r.onset_date > CURDATE() - INTERVAL 12 MONTH) AS relapses_last_12m,
              e1.edss AS current_edss, e1.assessment_date AS current_edss_date,
              e2.edss AS previous_edss, e1.edss - e2.edss AS edss_change,
              m.scan_date AS last_mri_date, m.radiological_activity,
              (SELECT GROUP_CONCAT(COALESCE(t.medication_other, md.name_en) ORDER BY t.start_date SEPARATOR ' + ')
                 FROM treatments t JOIN medications md ON md.id = t.medication_id
                 WHERE t.patient_id = p.id AND t.is_current = 1 AND t.deleted_at IS NULL) AS current_dmt,
              (SELECT MAX(i.infusion_date) FROM infusions i WHERE i.patient_id = p.id AND i.deleted_at IS NULL) AS last_infusion_date,
              (SELECT l.numeric_value FROM v_latest_labs l WHERE l.patient_id = p.id AND l.test_code = 'WBC') AS last_wbc,
              (SELECT l.numeric_value FROM v_latest_labs l WHERE l.patient_id = p.id AND l.test_code = 'HB')  AS last_hb,
              (SELECT l.numeric_value FROM v_latest_labs l WHERE l.patient_id = p.id AND l.test_code = 'PLT') AS last_plt,
              (SELECT l.numeric_value FROM v_latest_labs l WHERE l.patient_id = p.id AND l.test_code = 'ALC') AS last_alc,
              v.id AS last_visit_id, v.visit_date AS last_visit_date,
              v.disease_status, v.treatment_decision, v.clinical_notes,
              (SELECT GROUP_CONCAT(o.order_type)  FROM visit_orders o    WHERE o.visit_id = v.id) AS requested_tests,
              (SELECT GROUP_CONCAT(f.specialty)   FROM visit_referrals f WHERE f.visit_id = v.id) AS requested_referrals,
              (SELECT MAX(ed.education_date) FROM education_records ed WHERE ed.patient_id = p.id AND ed.deleted_at IS NULL) AS last_education_date,
              (SELECT MIN(a.appointment_date) FROM appointments a
                 WHERE a.patient_id = p.id AND a.appointment_type = 'follow_up' AND a.status = 'scheduled'
                   AND a.appointment_date >= CURDATE()) AS next_follow_up_date
            FROM patients p
            LEFT JOIN diagnoses d       ON d.current_patient_id = p.id
            LEFT JOIN v_edss_history e1 ON e1.patient_id = p.id AND e1.recency = 1
            LEFT JOIN v_edss_history e2 ON e2.patient_id = p.id AND e2.recency = 2
            LEFT JOIN mri_scans m ON m.id = (SELECT m2.id FROM mri_scans m2 WHERE m2.patient_id = p.id AND m2.deleted_at IS NULL
                                             ORDER BY m2.scan_date DESC, m2.id DESC LIMIT 1)
            LEFT JOIN visits v    ON v.id = (SELECT v2.id FROM visits v2 WHERE v2.patient_id = p.id AND v2.deleted_at IS NULL
                                             ORDER BY v2.visit_date DESC, v2.id DESC LIMIT 1)
            WHERE p.deleted_at IS NULL
            SQL;

        return strtr($sql, [
            '{{registration}}' => $withPrecision ? 'p.registration_date_precision, ' : '',
            '{{diagnosis}}' => $withPrecision ? 'd.diagnosis_date_precision, ' : '',
        ]);
    }
};
