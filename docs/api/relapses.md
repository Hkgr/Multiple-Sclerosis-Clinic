# API: الانتكاسات (5.1)

سجل لكل انتكاسة، بلا حد لعددها، ويُسمح بأكثر من انتكاسة في اليوم نفسه. الجداول موجودة منذ المرحلة الأولى (`relapses`, `relapse_systems`, `relapse_triggers`, `relapse_treatments`)، ولا migration جديدة.

| المسار | الصلاحية | الوصف |
|---|---|---|
| `GET /api/patients/{patient}/relapses` | `patients.view` | القائمة: الأحدث بدءاً (`onset_date`) ثم الأحدث تسجيلاً (`id`) |
| `GET /api/patients/{patient}/relapses/{relapse}` | `patients.view` | سجل واحد |
| `POST /api/patients/{patient}/relapses` | `clinical.manage` | تسجيل. يقبل `Idempotency-Key` |
| `PUT /api/patients/{patient}/relapses/{relapse}` | `clinical.manage` | تعديل كامل، مع `revision` |
| `DELETE /api/patients/{patient}/relapses/{relapse}?revision=…` | `patients.delete` | حذف مؤرشف (soft delete) مع تقييمه المرتبط |

- المسارات بـ `scopeBindings`: انتكاسة مريض آخر = 404.
- الصلاحيات من الخادم وحده، وتوزيع الأدوار لم يتغير: الطبيب ومدخل البيانات يسجّلان ويعدّلان، والمدير وحده يحذف، والممرض يقرأ فقط، والباحث لا يقرأ.

## السجل

```json
{
  "id": 12, "onset_date": "2026-06-01", "assessment_date": "2026-06-03",
  "new_symptoms": "…", "objective_signs": "…", "lasted_24h": "yes",
  "pseudo_relapse": "unclear", "severity": "moderate",
  "affected_daily_activities": true, "hospitalized": false,
  "treatment_id": 5, "treatment_name": "Ocrelizumab", "treatment_start_date": "2024-01-01", "treatment_stop_date": null, "treatment_deleted": false,
  "treatment_response": "partial", "sequelae_3m": "unknown", "improvement_date": "2026-06-10", "recovery_date": null,
  "edss_before": 2.0, "edss_during": 3.5, "mri_done": null, "notes": null,
  "systems": [{ "neuro_system": "visual", "details": null }, { "neuro_system": "other", "details": "…" }],
  "triggers": [{ "trigger_factor": "infection_fever", "details": null }],
  "therapies": [{ "therapy": "iv_methylprednisolone", "dose_mg_per_day": 1000.0, "duration_days": 5, "details": null }],
  "assessment_id": 340, "assessment_has_other_findings": false,
  "revision": "64 حرفاً"
}
```

| الحقل | النوع والقاعدة |
|---|---|
| `onset_date` | مطلوب. تاريخ ماضٍ (قواعد التواريخ القائمة) |
| `assessment_date` | اختياري، ماضٍ. لازم مع `edss_during`. لا يُملأ تلقائياً. لا قاعدة جديدة بينه وبين `onset_date` |
| `new_symptoms`, `objective_signs`, `notes` | نص حتى 5000 |
| `lasted_24h`, `sequelae_3m` | `yes_no_unknown` |
| `pseudo_relapse` | `yes_no_unclear`. لا يُستنتج |
| `severity` | `severity` (خفيف/متوسط/شديد) |
| `affected_daily_activities`, `hospitalized`, `mri_done` | `true` / `false` / `null` (غير مسجّل، لا يُحوَّل إلى `false`) |
| `treatment_id` | علاج من علاجات المريض نفسه (`treatments`). اختياري. انظر «العلاج وقت الانتكاسة» |
| `treatment_response` | `relapse_response` |
| `improvement_date`, `recovery_date` | ماضيان، ولا يسبقان `onset_date` (422 `improvement_before_onset` / `recovery_before_onset`) |
| `edss_before` | 0، أو 1.0 إلى 10.0 بخطوة 0.5 (`FormRules::edss`). 0.5 مرفوض |
| `edss_during` | القاعدة نفسها. يُحفظ في التقييم العصبي المرتبط |
| `systems[]` | `neuro_system` من `neuro_system`، و`details` حتى 255 |
| `triggers[]` | `trigger_factor` من `relapse_trigger`، و`details` حتى 255 |
| `therapies[]` | `therapy` من `relapse_therapy`، و`dose_mg_per_day` (0 إلى 9999999.9، منزلة عشرية واحدة)، و`duration_days` (0 إلى 65535)، و`details` حتى 255. كلها اختيارية |
| `treatment_name`, `treatment_*_date`, `treatment_deleted`, `assessment_id`, `assessment_record_date`, `assessment_mismatch`, `assessment_has_other_findings`, `revision` | للعرض، لا تُرسل (عدا `revision` في التعديل). `assessment_record_date` تاريخ التقييم المرتبط نفسه، و`assessment_mismatch` ارتباط غير متسق |

### الاختيار المتعدد

- كل قائمة تُرسل كاملة، ولا تكرار فيها (`distinct`). قائمة غير مرسلة في الإنشاء = فارغة. القائمة الفارغة = غير مسجّل.
- القائمة مصفوفة دائماً: `null` صريح = 422 (لا 500، ولا يُقرأ قائمة فارغة).
- الغائب والـ `null` مختلفان في التعديل: كل قائمة وكل حقل في كل سطر (`details`، `dose_mg_per_day`، `duration_days`) يُرسل، وغيابه 422 (`present`). `null` الصريح = مسح مقصود. في الإنشاء، الحقل الغائب في السطر = غير مسجّل.
- `none` («لا يوجد») في `triggers` و`therapies` لا يُجمع مع خيار آخر: 422 `relapse_none_exclusive`. ولا يحمل قيماً جديدة (التفاصيل في العوامل، والجرعة والمدة والتفاصيل في العلاجات): 422 `relapse_none_details` على `{list}.{i}.{key}`.
  - بيانات سابقة لهذه القاعدة تبقى قابلة للتعديل ولا تُمحى بصمت: كل حقل في سطر `none` فارغ أو قيمته المحفوظة نفسها، فالقيمة التاريخية تبقى، ومسحها صراحة (`null`) حقلاً حقلاً مقبول، وتغييرها مرفوض. مزيج محفوظ («لا يوجد» مع غيره) يبقى أو يُنقص منه، ولا يُضاف إليه.
- `details` اختيارية لكل خيار، ومنها «آخر».
- الجرعة والمدة لكل علاج على حدة. لا قيم افتراضية، ولا توصيات، ولا حساب بالوزن، ولا تُنسخ قيمة بين علاجين.
- `plex` و`ivig`: لا تقبل جرعة جديدة بوحدة ملغ/يوم، ولا تغيير الجرعة التاريخية إلى قيمة أخرى (422 `relapse_dose_unit`). القيمة المحفوظة تُقبل كما هي، و`null` الصريح يمسحها. المدة والتفاصيل اختياريتان.
- `other` («آخر»): جرعة اختيارية (الوحدة تنطبق)، والتفاصيل والجرعة والمدة كلها اختيارية.
- الوريدي هو ميثيل بريدنيزولون وحده (`iv_methylprednisolone`). لم تُضف خيارات وريدية جديدة.
- تغيير القوائم يُكتب في سجل التدقيق مع قيمها السابقة (`Audited::replaceList`).

### العلاج وقت الانتكاسة (`treatment_id`)

- ربط جديد يلزمه علاج غير محذوف للمريض نفسه، وإلا 422 `relapse_treatment_unavailable`. يُفحص بعد قفل المريض (ومقارنة البصمة في التعديل) وحده، لا في قواعد الطلب قبله: علاج حُذف أثناء الطلب لا يُربط، ونسخة قديمة تأخذ 409 لا 422.
- الارتباط المحفوظ يبقى إن حُذف العلاج لاحقاً: `treatment_deleted: true` مع اسمه وتواريخه.
- لا يُفترض العلاج الحالي، ولا يتغير سجل العلاجات.

## EDSS والتقييم المرتبط

- `edss_before`: قيمة على السجل نفسه (`relapses.edss_before`)، لا تقييم مستقل.
- `edss_during`: في `neuro_assessments` بسياق `relapse` و`relapse_id` و`patient_id`، وبتاريخ `assessment_date`. تقييم واحد لكل انتكاسة، ويُحدَّث عند التعديل ولا يُنشأ غيره.
  - سلامة الارتباط تُفحص بعد القفل: أكثر من تقييم مرتبط، أو تقييم بسياق آخر، أو مرتبط بزيارة أو تسريبة = 409 `relapse_assessment_mismatch` للتعديل والحذف، ولا يُعدَّل أو يُحذف أي تقييم.
  - العرض بالقاعدة نفسها (`Relapse::ownAssessment`): الارتباط غير المتسق لا يُعرض له تقييم (`edss_during` و`assessment_id` = null، و`assessment_mismatch: true`)، ولا يُختار أحدها عشوائياً، ولا تُغيَّر البيانات تلقائياً. كل التقييمات المرتبطة محمّلة مع القائمة (`linkedAssessments`، بلا N+1)، وكلها داخل `revision`.
  - `assessed_by` لا يُملأ (لا يُفترض أن المستخدم الحالي هو الفاحص)، والقيمة الموجودة تبقى عند التعديل.
  - تاريخ التقييم المرتبط يتبع `assessment_date` حين يتغير هذا فقط. تاريخ سابق مختلف (بيانات قديمة) لا يُستبدل بصمت عند حفظ معلومة أخرى، ويظهر في `assessment_record_date`.
  - بلا EDSS ولا تقييم سابق: لا يُنشأ تقييم فارغ.
  - مسح EDSS: تبقى بقية نتائج التقييم. صار التقييم فارغاً كله: يُؤرشف (آلية `Assessments` القائمة).
  - للتقييم نتائج أخرى ومسح `assessment_date`: 422 `relapse_assessment_date_needed`.
- يظهر في تبويب التقييمات ومنحنى EDSS (`v_edss_history`) والملخص.
- مسارات التقييم المستقلة ترفض تعديله أو حذفه: 409 (يُعدَّل من الانتكاسة فقط).
- حذف الانتكاسة يؤرشف تقييمها المرتبط وحده، ويبقى سجل التدقيق.

## التزامن والإعادة

- `revision`: بصمة SHA-256 للسجل وقوائمه الثلاث (بالجرعات والمدد والتفاصيل) وتقييمه المرتبط، بترتيب وتمثيل ثابتين (`null` و`false` و`0` مختلفة). تُحسب من النسخة المعروضة، وتُقارن بعد القفل.
- التعديل والحذف ببصمة قديمة: 409 `{ "reason": "relapse_changed" }` ولا كتابة، ولو كان التغيير في قائمة أو في التقييم وحده.
- ترتيب الفحص: قواعد الجسم وحده (الأنواع والحدود والتواريخ) في الطلب، ثم القفل ومقارنة البصمة (409)، ثم ما يعتمد على المحفوظ (قيم `none` وPLEX/IVIG التاريخية، وارتباط العلاج، وسلامة التقييم المرتبط). فنسخة قديمة تأخذ 409 قبل أي 422 مبني على بيانات تغيرت.
- القراءة المفردة (`GET …/relapses/{id}`) تُعاد تحت قفل قراءة على المريض: انتكاسة حُذفت بين ربط المسار والقراءة = 404، ولا تُعاد سجلاً نشطاً.
- القائمة والقراءة المفردة والمورد: مريض أُرشف بين ربط المسار والقراءة المقفلة = 404، ولا تُعاد انتكاساته. إعادة إنشاء بالمفتاح نفسه لانتكاسة حُذفت تبقى 409 `deleted`.
- الأقفال: المريض ثم الانتكاسة، وإعادة القراءة بعد القفل. كل الكتابة (السجل، القوائم، التقييم، التدقيق) في معاملة واحدة، وأي خطأ يلغيها كلها.
- `created_by` لا يتغير عند التعديل.
- `Idempotency-Key` في الإنشاء:
  - المفتاح نفسه والجسم نفسه = الرد الأول مع `Idempotent-Replayed: true`، بلا انتكاسة أو تقييم أو تدقيق مكرر.
  - المفتاح نفسه بجسم آخر = 422 (`idempotency_key`).
  - سجل حُذف بعد إنشائه = 409 `deleted`.

## الملخص والتنبيهات

- `v_patient_summary` و`PatientSummary` لم تتغير: الانتكاسة الكاذبة (`pseudo_relapse = yes`) تظهر في السجل ولا تُحتسب في `recorded_last_12m` ولا في `last_onset_date`. `unclear` وغير المسجّل يُحتسبان، والمحذوف لا يُحتسب. «آخر 12 شهراً» بتوقيت العيادة.
- منحنى EDSS (`v_edss_history`، بلا تغيير): كل تقييم نشط ذو درجة، ومنه تقييم انتكاسة كاذبة. تغيير التصنيف إلى كاذبة لا يحذف التقييم ولا يستبعده.
- `relapse_unassessed` (قائم): انتكاسة غير محذوفة، بلا `assessment_date`، ليست كاذبة، خلال `config('alerts.relapse_days')` (90). كل كتابة تستدعي `AlertService::refreshPatient`، فيتحدّث التنبيه عند: الإنشاء دون تقييم، وإضافة التاريخ أو مسحه، وتغيير `pseudo_relapse` أو `onset_date`، والحذف.

## أمثلة

```http
POST /api/patients/41/relapses
Idempotency-Key: 6f1c…
{ "onset_date": "2026-06-01", "triggers": [{ "trigger_factor": "none", "details": null }] }
```

```http
PUT /api/patients/41/relapses/12
{ …كل الحقول…, "assessment_date": "2026-06-03", "edss_during": 3.5, "revision": "…" }
```

```http
DELETE /api/patients/41/relapses/12?revision=…
```
