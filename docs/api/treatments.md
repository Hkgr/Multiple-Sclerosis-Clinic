# API: العلاج والتسريبات

الأخطاء العامة في [auth.md](auth.md)، وقواعد `PUT` و`null` في [patients.md](patients.md). كل المسارات تحت `/api/patients/{id}`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /treatments` | `patients.view` | كل العلاجات كاملة: الحالي أولاً ثم الأحدث بدءاً، مع `revision` |
| `GET /treatments/{id}` | `patients.view` | العلاج كاملاً، مع `revision` |
| `POST /treatments` | `clinical.manage` | علاج جديد. يقبل `Idempotency-Key` |
| `PUT /treatments/{id}` | `clinical.manage` | تعديل كامل أو إيقاف، مع `revision` |
| `DELETE /treatments/{id}?revision=…` | `patients.delete` | حذف (ناعم)، مع `revision`. مرفوض (409) إذا كانت له تسريبات قائمة |
| `GET /infusions` | `patients.view` | قائمة مختصرة لجدول الجلسات، الأحدث أولاً (استعلامان مهما كان العدد) |
| `GET /infusions/{id}` | `patients.view` | الجلسة كاملة، مع `revision` |
| `POST /infusions` | `care.manage` | جلسة جديدة تذكر موعدها صراحة. يقبل `Idempotency-Key` |
| `PUT /infusions/{id}` | `care.manage` | تعديل كامل، مع `revision`. لا يربط موعداً |
| `DELETE /infusions/{id}?revision=…` | `patients.delete` | حذف (ناعم)، مع `revision` |

`care.manage` وحدها مع `patients.view` تكفي للتسجيل والتعديل (دور التمريض)، و`clinical.manage` لا تُشترط.

## العلاج (3.1) وملف Rituximab (3.2)

الإلزامي: `medication_id` (من `data.medications` في `/lookups`) و`is_current`.

```json
{
  "medication_id": 5, "medication_other": null, "is_current": true,
  "line_number": 2, "dose_regimen": "…", "start_date": "2026-01-01",
  "drug_source": "free", "start_reason": "previous_failure",
  "relapses_1y_before": 1, "relapses_2y_before": 2, "edss_at_start": 2.5, "gd_lesions_before": "no",
  "adherence": "good", "effectiveness": "effective", "main_side_effect": "none",
  "stop_date": null, "stop_reason": null, "switch_type": null, "notes": null,
  "rituximab": {
    "target_disease": "ms", "previous_treatment_id": 3, "weight_at_start_kg": 60.5,
    "start_reason": "high_activity", "initial_regimen": "1000x2", "initial_regimen_other": null, "hbv_prophylaxis": "no"
  }
}
```

- `medication_other` إلزامي مع الدواء `Other` فقط.
- `rituximab` إلزامي مع Rituximab، وفيه `target_disease` على الأقل. مع أي دواء آخر أرسله `null`.
- العلاج الحالي ليس له `stop_date` ولا `stop_reason`. للإيقاف: `is_current: false` معهما.
- **تبديل العلاج = طلبان:** أوقف القديم بـ `PUT`، ثم أضف الجديد بـ `POST`. لا يُوقَف القديم تلقائياً. نجاح الأول وفشل الثاني يترك القديم موقوفاً: يُعاد `POST` الجديد وحده (بمفتاحه).
- الدواء نفسه لا يُسجَّل حالياً مرتين.
- لا يمكن تغيير دواء علاج سُجّلت له تسريبة، حتى لو حُذفت (422 على `medication_id`). يُسجَّل الدواء الآخر علاجاً جديداً.
- `rituximab.previous_treatment_id`: علاج للمريض نفسه غير محذوف، وليس العلاج نفسه. القيمة المحفوظة تبقى مقبولة في التعديل ولو حُذف ذلك العلاج لاحقاً.
- لا حقول CD19 ولا CD20 في ملف Rituximab: حذفها المشفى لعدم توفرها.

### الاستجابة

كل علاج كما حُفظ (`null` لغير المسجّل، و`0` قيمة)، ومعه للعرض فقط:

| الحقل | المعنى |
|---|---|
| `medication_name` | `medication_other` أو اسم الدواء |
| `infusions_count` | التسريبات القائمة (غير المحذوفة). أكثر من صفر = الحذف مرفوض |
| `medication_locked` | سُجّلت له تسريبة يوماً، ولو حُذفت: الدواء لا يتغير. `infusions_count` وحده لا يكفي لمعرفة ذلك، والخادم يتحقق دائماً |
| `rituximab.previous_treatment_name` | اسم العلاج السابق، ولو حُذف |
| `revision` | بصمة النسخة ([أدناه](#البصمة-revision-التعديل-والإيقاف-والحذف)) |

البيانات وبصمتها نسخة واحدة: تُقرأ عند بناء الاستجابة في معاملة واحدة تحت قفل قراءة مشترك على المريض. القائمة بأربعة استعلامات مهما كان عدد العلاجات (لا `COUNT` لكل علاج).

### البصمة `revision` (التعديل والإيقاف والحذف)

64 حرفاً (sha256) تُحسب من صف العلاج وملف Rituximab وتسريباته بحالتها (قائمة أو محذوفة مؤرشفة)، لا من `updated_at`. فتسجيل تسريبة أو حذفها يغيّرها، لأنه يغيّر إمكانية الحذف وتغيير الدواء. لا عمود ولا ترحيل لها.

`PUT` يرسلها في الجسم، و`DELETE` في `?revision=` (إلزامية: 422 بدونها). داخل معاملة واحدة: يُقفل المريض أولاً، ثم العلاج (404 إن حُذف)، وتُقارن البصمة. إن اختلفت: 409 `reason: treatment_changed` ولا يُكتب شيء. ثم تُعاد بعد القفل فحوص الطلب التي قد يتجاوزها طلب متزامن: العلاج الحالي نفسه (422 `medication_id`)، والدواء مع تسريبات (422)، والعلاج السابق المحذوف (422). وحذف علاج له تسريبات قائمة: 409 `reason: treatment_has_infusions`.

تسجيل التسريبة وحذفها يقفلان المريض أولاً أيضاً، ثم يُعاد فحص العلاج: محذوف أو لم يعد Rituximab = 422 `treatment_id` («حُذف هذا العلاج أو لم يعد Rituximab…»). فلا تبقى تسريبة على علاج محذوف.

### إعادة الإنشاء (`Idempotency-Key`)

كما في الزيارات: المحاولة الواحدة ترسل المفتاح نفسه في كل إعادة. إن كانت حُفظت يعيد الخادم العلاج نفسه (201 و`Idempotent-Replayed: true`) قبل التحقق من البيانات، فلا تُرفض الإعادة «علاجاً حالياً مكرراً». المفتاح نفسه ببيانات مختلفة: 422 `idempotency_key`. علاج حُذف بعد حفظه: 409 `reason: deleted`.

### الإيقاف والتبديل والحذف

- **الإيقاف** = `PUT` للسجل نفسه بـ `is_current: false` و`stop_date` و`stop_reason` (و`switch_type` إن انطبق)، وبقية الحقول كما هي. لا سجل جديد، ولا يتغير علاج آخر، ولا تُلغى مواعيد التسريب: إيقاف Rituximab مع موعد تسريب قادم يُظهر تنبيه `infusion_stopped`.
- **الحذف** ناعم، ولا يحذف معه شيئاً: الزيارات (`visits.treatment_id`) وملفات Rituximab (`previous_treatment_id`) التي تشير إليه تبقى، ويبقى اسمه فيها (`treatment_name` في الزيارة، و`previous_treatment_name` في الملف)، ويبقى تعديلها ممكناً.
- **تصحيح الدواء** (خطأ إدخال) تعديل للسجل نفسه، و**التبديل الطبي** إيقاف ثم علاج جديد.

القوائم: `gd_lesions_before` من `no_yes_unavailable`، و`target_disease` من `rituximab_target`، و`rituximab.start_reason` من `rituximab_reason`، و`initial_regimen` من `rituximab_regimen`، و`hbv_prophylaxis` من `yes_no_na`، والباقي بنفس الاسم.

## التسريبة (3.3)

الإلزامي: `treatment_id` (علاج Rituximab للمريض نفسه) و`infusion_date`. تسريبة واحدة في اليوم.

```json
{
  "treatment_id": 5, "infusion_date": "2026-06-15", "cycle_number": 3, "dose_mg": 1000,
  "timing": "late", "delay_days": 10, "clinical_response": "stable",
  "disease_activity_since_last": false, "relapse_since_last": false, "new_mri_activity": "no",
  "infection_screen": "no_change", "recent_infection": false,
  "premedications": [{ "premedication": "steroid", "details": null }],
  "dose_completed": true, "incomplete_reason": null,
  "had_reaction": true, "reaction_severity": "mild", "was_stopped": true, "was_resumed": true,
  "reactions": [{ "reaction": "fever", "details": null }], "actions": [{ "action": "slow_rate" }],
  "post_infusion_effects": false, "post_infusion_effects_details": null,
  "next_dose_decision": "give", "postpone_stop_reason": null, "notes": null,
  "assessment": { "edss": 4 },
  "next_appointment": { "appointment_date": "2026-12-15", "appointment_time": null }
}
```

حقول تابعة: أرسلها `null` (أو `[]`) إذا لم ينطبق شرطها، وإلا رُفضت:

| الحقل | فقط مع |
|---|---|
| `delay_days` | `timing = late` |
| `incomplete_reason` | `dose_completed = false` |
| `reaction_severity`, `was_stopped`, `reactions`, `actions` | `had_reaction = true` |
| `was_resumed` | `was_stopped = true` |
| `post_infusion_effects_details` | `post_infusion_effects = true` |
| `postpone_stop_reason` | `next_dose_decision` = `postpone` أو `stop` |
| `next_appointment` | أي قرار ما عدا `stop` |

- `dose_mg`: ‏500 أو 1000، ولا قيمة افتراضية. `cycle_number`: ‏1–200. `delay_days`: ‏1–3650.
- `assessment` و`next_appointment` كما في [visits.md](visits.md). التقييم الفارغ (كل حقوله `null`) لا يُحفظ، وإرساله `null` في التعديل يحذف تقييم الجلسة.
- `notes` حتى 5000 حرف، و`details` في القوائم حتى 255، و`post_infusion_effects_details` حتى 500، و`postpone_stop_reason` حتى 255.

### تحاليل يوم التسريب: `lab_results`

```json
"lab_results": [{ "code": "WBC", "value": 5.2 }, { "code": "ALC", "value": 0 }, { "code": "ANC", "value": 3 }]
```

- الرموز `WBC` و`ALC` و`ANC` فقط، كل رمز مرة واحدة. القيمة رقم ≥ 0 بوحدة `lab_tests` في `/lookups` (×10³/µL)، و0 قيمة مسجّلة.
- تُفحص بقواعد طلب التحاليل نفسها (`LabValues`): قيمة أكبر من حد الوحدة = 422 «تأكد أنها بوحدة …»، و`ANC` أو `ALC` أكبر من `WBC` = 422. الخطأ على `lab_results.{i}.value`.
- تُحفظ في نظام التحاليل (لوحة `context = infusion` مرتبطة بالجلسة، بتاريخ الجلسة) في المعاملة نفسها، فتظهر في سجل التحاليل والملخص. لا أعمدة جديدة.
- **تحليل يوم الجلسة:** المرتبط بها وتاريخه تاريخ الجلسة (`Infusion::dayPanels`)، والقراءة والكتابة تختاران به معاً. تحليل ربطه سجل التحاليل بالجلسة بتاريخ آخر لا يمسه نموذج الجلسة ولا يُعرض في `lab_results`.
- الجلسة تدير الرموز الثلاثة في تحليل يومها فقط. نتائج أخرى فيه (HB مثلاً) وبقية حقوله تبقى.
- القيم الثلاث كما رآها المستخدم = لا كتابة في التحاليل أصلاً: تعديل الملاحظات لا يغيّر تاريخ تحليل ولا نتائجه. لا تُنشأ لوحة فارغة.
- إفراغ القائمة يحذف الثلاثة. يُؤرشف التحليل (حذفاً ناعماً) فقط إن لم يبقَ فيه أي محتوى طبي: نتائج أخرى، أو `interpretation`، أو `other_tests`، أو `recent_infection` وتفاصيلها.
- **أكثر من تحليل ليوم الجلسة:** لا يُختار أحدها. الرد: `lab_results: []` و`lab_panel_id: null` و`day_labs_ambiguous: true`. إرسال القائمة فارغة يمر دون لمسها، وإرسال قيم = 422 على `lab_results` دون أي كتابة (تُعدَّل من سجل التحاليل).
- **تغيير تاريخ الجلسة:** تحليل يومها ينتقل معها فقط إن لم يكن فيه غير القيم الثلاث، ولا تحليل مرتبط بها في التاريخ الجديد. وإلا 422 على `infusion_date` («لا يُنقل تاريخه تلقائياً») ولا يُحفظ شيء. وأي تحليل مرتبط بالجلسة في التاريخ الجديد لم يُعرض للمستخدم لا تُكتب فيه القيم، ولو خلا من WBC وALC وANC (فيه HB وحده مثلاً): 422 على `lab_results` ولا يُحفظ شيء. تغيير التاريخ دون تعديل القيم يمر.
- الرد يعيد `lab_results` بالشكل نفسه (الترتيب: WBC ثم ANC ثم ALC)، و`lab_panel_id`، و`day_labs_ambiguous`.

### ربط الموعد عند الإنشاء: `appointment_id` و`appointment_revision`

| ما يُرسل | المعنى |
|---|---|
| `appointment_id: 12` و`appointment_revision` (بصمة الموعد كما رآه المستخدم) | الجلسة تكمل هذا الموعد وحده: `status = completed` و`infusion_id`. موعد المتابعة في اليوم نفسه لا يُمس |
| `appointment_id: null` | جلسة مستقلة: لا يكتمل أي موعد |
| الحقل غائب | طلب قديم: يكتمل موعد التسريب المفتوح في يوم الجلسة إن وُجد (للتوافق فقط؛ الواجهة ترسل الحقل دائماً) |

الموعد يجب أن يكون للمريض نفسه ومن نوع `infusion` (422 غير ذلك)، وفي يوم الجلسة (422 على `infusion_date`). وبعد قفل المريض والموعد:

| الرد | السبب |
|---|---|
| 409 `appointment_done` | سُجّلت له زيارة أو جلسة، أو حالته `completed` |
| 409 `appointment_changed` | تغيّر الموعد منذ رآه المستخدم (البصمة مختلفة) |
| 409 `appointment_unavailable` | لم يعد نشطاً (ملغى أو لم يحضر) |

لا يُحفظ شيء في أي منها. `PUT` يرفض `appointment_id` و`appointment_revision` (422): الموعد المكتمل يبقى مرتبطاً، وتغيير تاريخ جلسة أكملت موعداً إلى يوم آخر = 409 `appointment_linked`.

### الموعد القادم

- `next_appointment` يحجز موعد تسريب (أو يعدّل الموعد الذي حجزته الجلسة نفسها). إرساله كما هو لا يكتب شيئاً (`09:30` = `09:30:00`).
- موعد تسريب نشط آخر للمريض في ذلك اليوم = 422 على `next_appointment.appointment_date`.
- الموعد الذي حجزته الجلسة والمريض حاضر له الآن (`waiting` أو `with_doctor`) لا يُنقل ولا يُلغى من تعديل الجلسة (422).
- `null` يلغي الموعد القادم المفتوح الذي حجزته الجلسة. لا تاريخ يُحسب تلقائياً.

### البصمة `revision` والإعادة الآمنة

- 64 حرفاً (sha256) من صف الجلسة وقوائمها وتقييمها ومواعيدها (المكتمل والقادم) وعلاجها وملف Rituximab ولوحة تحاليلها ونتائجها. أي تغيير في أي منها يغيّرها.
- الرد (العرض، والإنشاء، وإعادة الرد بمفتاح المحاولة، والتعديل) يُقرأ كله مع بصمته في معاملة واحدة تحت قفل قراءة مشترك على صف المريض، من قاعدة البيانات لا من النموذج الممرَّر. كل كتابة تمس الجلسة أو قوائمها أو تقييمها أو مواعيدها أو علاجها أو تحاليلها تقفل المريض للكتابة أولاً (ومنها حفظ التحاليل وتعديلها وحذفها من سجل التحاليل)، فالبيانات المعادة وبصمتها نسخة واحدة.
- `PUT` يرسلها في الجسم، و`DELETE` في `?revision=`. يُقفل المريض أولاً، ثم الجلسة ومواعيدها وتحاليلها، وتُقارن: مختلفة = 409 `reason: infusion_changed` ولا يُكتب شيء. محذوفة = 404.
- `POST` بـ `Idempotency-Key`: إعادة الطلب نفسه بالمفتاح نفسه تعيد الجلسة نفسها (`Idempotent-Replayed: true`) دون جلسة أو تقييم أو تحليل أو موعد مكرر. المفتاح نفسه بجسم آخر = 422 `idempotency_key`. محاولة أخرى في اليوم نفسه = 422 `infusion_date` (جلسة واحدة في اليوم).

### الحذف

`DELETE /infusions/{id}?revision=…` (`patients.delete`)، في معاملة واحدة:

- يُحذف تقييم الجلسة وحده، ويُلغى موعدها القادم المفتوح، ويعود موعدها المكتمل `scheduled` دون `infusion_id`، وتُحذف الجلسة حذفاً ناعماً.
- تبقى تحاليل يوم الجلسة في سجل التحاليل. ويبقى قفل دواء العلاج (`medication_locked`).
- 409 `next_appointment_in_progress`: المريض حاضر الآن لموعدها القادم.
- 409 `appointment_reopen_conflict`: إعادة فتح موعدها تتعارض مع موعد تسريب نشط آخر في اليوم نفسه.

### الرد

الحقول المرسلة نفسها، ومعها: `assessment` (كاملاً أو `null`)، و`next_appointment` و`appointment` (`id`، `appointment_date`، `appointment_time`، `status`)، و`treatment` (`id`، `line_number`، `is_current`، `stop_reason`، `medication_name`، `start_date`، `stop_date`)، و`lab_panel_id` و`lab_results` و`day_labs_ambiguous`، و`linked_labs` (`[{ id, panel_date }]`: كل التحاليل المرتبطة بالجلسة بـ `infusion_id`، بترتيب إنشائها)، و`revision`.

لا حساب طبي في الخادم: لا جرعة مقترحة، ولا موعد محسوب، ولا جاهزية مستنتجة، ولا تفسير للتحاليل. قرار «إيقاف» في الجلسة لا يوقف العلاج نفسه.

القوائم: `timing` من `infusion_timing`، و`new_mri_activity` من `no_yes_unavailable`، و`reaction` من `infusion_reaction`، و`action` من `reaction_action`، و`reaction_severity` من `severity`، والباقي بنفس الاسم.

## بطاقة «التسريبات القادمة»

`GET /appointments?type=infusion&from=…&to=…` وفي كل موعد:

```json
"infusion": { "last_date": "2026-01-01", "last_cycle": 2, "last_dose_mg": 1000, "alerts": ["infusion_labs_missing"] }
```

- الدورة والجرعة هما **الأخيرتان**، وليستا المخططتين للموعد القادم.
- `infusion_stopped` في `alerts` = «موقوفة للمراجعة»، و`infusion_labs_missing` = «بانتظار CBC».
- القائمة الفارغة **لا تعني «جاهزة»**: شروط الجاهزية لم تحددها العيادة بعد. لا تعرض «جاهزة» حتى ذلك.
