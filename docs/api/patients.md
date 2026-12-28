# API: المرضى

تسجيل الدخول والأخطاء العامة في [auth.md](auth.md). كل المسارات تحت `/api`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /lookups` | أي مستخدم | كل القوائم المنسدلة والمستشفيات بطلب واحد |
| `GET /patients` | `patients.view` | القائمة والبحث |
| `GET /patients/export` | `patients.view` و`data.export` | القائمة بالفلاتر نفسها ملف CSV (10 طلبات في الدقيقة) |
| `GET /patients/{id}` | `patients.view` | ملف المريض (يُسجَّل العرض في سجل العمليات) |
| `GET /patients/{id}/summary` | `patients.view` | الملخص السريري لرأس ملف المريض ونظرته العامة ([أدناه](#الملخص-السريري-get-patientsidsummary)) |
| `GET /patients/{id}/export` | `patients.view` و`data.export` | بطاقة المريض للطباعة: الملف دون الرقم الوطني الكامل (30 في الدقيقة) |
| `POST /patients` | `patients.manage` و`clinical.manage` | تسجيل مريض مع تشخيصه. يقبل `Idempotency-Key` |
| `PUT /patients/{id}` | `patients.manage` | تعديل البيانات الأساسية (1.1) |
| `PUT /patients/{id}/history` | `clinical.manage` | تاريخ المرض (1.2) |
| `POST /patients/{id}/diagnoses` | `clinical.manage` | تشخيص جديد، والقديم يبقى بـ `is_current: false`. يقبل `Idempotency-Key`، والجواب ملف المريض كاملاً |
| `PUT /patients/{id}/diagnoses/{id}` | `clinical.manage` | تصحيح خطأ إدخال في تشخيص موجود، ببصمة النسخة (`revision`). نسخة تغيّرت بعدها: 409 |
| `GET`, `POST /patients/{id}/diagnostic-tests` | `patients.view`, `clinical.manage` | فحوص التشخيص (1.4). `POST` يقبل `Idempotency-Key` |
| `PUT /patients/{id}/diagnostic-tests/{id}` | `clinical.manage` | تعديل فحص. الحذف `DELETE` يحتاج `patients.delete` |
| `DELETE /patients/{id}` | `patients.delete` | حذف قابل للاستعادة |
| `POST /patients/{id}/restore` | `patients.delete` | استعادة مريض محذوف |
| `…/patients/{id}/attachments` | حسب نوع المرفق | الموافقة الموقّعة والتقارير: [attachments.md](attachments.md) |

## القوائم

`GET /lookups` يرجع `{ data: { options: { sex: [{ code, label_ar, label_en }], … }, hospitals: […] } }`.
الـ API يرسل ويستقبل `code` دائماً، والواجهة تعرض التسمية. القائمة ثابتة تقريباً، فتكفي قراءتها مرة لكل جلسة.

| الحقل | القائمة (`options`) |
|---|---|
| `sex`, `governorate`, `area_type`, `marital_status`, `education_level`, `employment_status`, `smoking_status`, `reproductive_status`, `follow_up_status` | بنفس الاسم |
| `ebv_history`, `family_history_ms`, `prior_dmt` | `yes_no_unknown` |
| `comorbidities[].comorbidity` | `comorbidity` |
| `history.first_attack_severity` | `severity_unknown` |
| `history.first_attack_recovery` | `recovery` |
| `history.symptoms[].neuro_system` | `neuro_system` |
| `diagnosis`, `phenotype`, `disease_activity`, `diagnostic_pathway`, `dit_met`, `alternatives_excluded` | بنفس الاسم |
| `mcdonald_2024_met` | `yes_no_na` |
| `registration_date_precision`, `diagnosis_date_precision` | `date_precision` |
| `diagnostic_tests[].test_type`, `.result`, `.method` | `diagnostic_test`, `diagnostic_test_result`, `antibody_method` |

ويرجع مع القوائم قواعد يحتاجها النموذج، حتى لا تُكرَّر في الواجهة:

- `diagnostic_tests`: لكل فحص `{ code, results, fields, no_repeat_when }`: النتائج المسموحة له، وحقوله الخاصة (`method`, `kflc_index`, `rnfl_right_um`, `rnfl_left_um`)، والنتائج التي تمنع تكراره.
- `attachments`: `{ max_kb, types }`: الحد الأعلى لحجم الملف كما يقبله الخادم فعلاً (الأصغر بين 10 م.ب وحدود PHP)، وأنواع MIME المقبولة.
| `findings[].category` | `dx_evidence`, `dis_region`, `dit_evidence`, `dx_supportive`, `exclusion_test` (و`code` من نفس القائمة) |

## البحث

`GET /patients?search=&hospital_id=&diagnosis=&follow_up_status=&page=&per_page=`

`search` يبحث في الاسم (ويتجاهل الفرق بين أ/ا وة/ه وى/ي)، وفي بداية الرقم الوطني والهاتف، وبرمز المريض (`MS-0142`). الرمز `code` مشتق من `id` ويرجع مع كل مريض، للعرض فقط. الجواب مقسّم صفحات (`data`, `links`, `meta`)، 25 في الصفحة و100 كحد أقصى. `deleted=1` يعرض المحذوفين لمن يملك `patients.delete`.

حقول كل مريض في القائمة: `id`، `code`، `full_name`، `national_id_tail`، `sex`، `birth_year`، `phone`، `hospital_id`، `follow_up_status`، `registration_date` و`registration_date_precision`، `diagnosis` (التشخيص الحالي: `diagnosis` و`diagnosis_other` و`phenotype`)، `is_deleted`.

- **القائمة لا تحمل الرقم الوطني كاملاً.** `national_id_tail` آخر 3 محارف للتمييز بين المرضى، و`null` للرقم الأقصر من 7 محارف حتى لا يُكشف معظمه.
- البحث بالرقم الوطني يبقى على الخادم كما هو.
- الرقم الكامل في `GET /patients/{id}` فقط، وكل عرض للملف يُسجَّل في سجل العمليات.

## التصدير

### القائمة: `GET /patients/export`

`GET /patients/export?search=&hospital_id=&diagnosis=&follow_up_status=&deleted=&columns[]=`

- الفلاتر نفسها في `GET /patients`، و`deleted=1` يحتاج `patients.delete` كذلك.
- **كل المرضى المطابقين**، لا صفحة واحدة، بترتيب القائمة نفسه.
- `columns[]`: الأعمدة الظاهرة من `sex_age`, `diagnosis`, `hospital`, `registered`, `follow_up`. دونها تُصدَّر كلها. أي قيمة أخرى ترجع 422.
- أعمدة المريض ثابتة أولاً: رمز المريض، والاسم الكامل، والرقم الوطني (آخر 3).

الملف:

- `text/csv; charset=UTF-8` مع BOM، فيفتحه Excel بالعربية صحيحة.
- `Content-Disposition: attachment; filename=patients-YYYY-MM-DD.csv` بتاريخ العيادة، و`Cache-Control: no-store`.
- التسميات عربية من القوائم، والتواريخ بدقتها المعروفة (`2024-03-15` أو `2024-03` أو `2024`).
- **الرقم الوطني مخفي دائماً:** `***678`، وفارغ للرقم الأقصر من 7 محارف. **لا هواتف** في الملف.
- الخلية التي تبدأ بـ `=` أو `+` أو `-` أو `@` تُسبق بـ `'` حتى لا ينفّذها برنامج الجداول كصيغة.

يُسجَّل في سجل العمليات `export` على جدول `patients`. يُسجَّل معه:

- الفلاتر والأعمدة وعدد الصفوف.
- `searched: true/false` فقط، **دون نص البحث**، لأنه قد يكون اسماً أو بداية رقم وطني.

### بطاقة المريض: `GET /patients/{id}/export`

`{ data: {...} }` بشكل `GET /patients/{id}` نفسه، مع فرقين:

- **دون `national_id`.**
- معه `national_id_tail` (آخر 3، أو `null` للرقم القصير).

الواجهة تعرضها صفحة للطباعة أو الحفظ PDF من نافذة طباعة المتصفح. كل طلب يُسجَّل `print` على المريض نفسه في سجل العمليات، لا `view`. المحذوف يرجع 404.

## التسجيل

```json
{
  "national_id": "…", "hospital_id": 1, "registration_date": "2026-03-01", "registration_date_precision": "month",
  "full_name": "…", "sex": "female", "research_consent": true, "consent_date": "2026-03-10",
  "phone": null, "birth_year": 1990, "birth_month": 4,
  "comorbidities": [{ "comorbidity": "diabetes", "details": null }],
  "allergies": [{ "allergen": "…", "reaction": "…" }],
  "medications": [{ "drug_name": "…", "dose": "…", "is_current": true }],
  "history": { "first_symptom_year": 2020, "symptoms": [{ "neuro_system": "visual" }] },
  "diagnosis": {
    "diagnosis": "ms", "phenotype": "rrms", "diagnosis_date": "2021-05-01", "diagnosis_date_precision": "month",
    "findings": [{ "category": "dis_region", "code": "optic_nerve" }]
  }
}
```

الإلزامي: `national_id`, `hospital_id`, `registration_date`, `full_name`, `sex`, `diagnosis.diagnosis`. الباقي اختياري. أسماء كل الحقول كما ترجع من `GET /patients/{id}`.

المريض والتاريخ والتشخيص وأسسه والفحوص والحساسية والأدوية والأمراض المرافقة تُحفظ في معاملة واحدة: أي خطأ في جزء منها يُلغي الطلب كله. التقييم الأساسي والمرفقات طلبات مستقلة بعد الإنشاء.

### الرقم الوطني

- هو كود المريض المعتمد (جواب المشفى). `id` و`code` (`MS-0142`) يبقيان للاستخدام الداخلي والعرض.
- يُحفظ نصاً كما هو بعد حذف المسافات وتحويل الأرقام العربية والفارسية، فتبقى الأصفار في البداية.
- لا يتكرر، ولا مع مريض محذوف. الرسالة على `national_id` تذكر رمز المريض الموجود، وتختلف للمحذوف: «يعود لمريض محذوف (MS-…)، يمكن استعادة سجله».
- إرسالان متزامنان بالرقم نفسه: القيد الفريد في القاعدة يحسم، والثاني يأخذ 422 بالرسالة نفسها، لا 500.

### `Idempotency-Key`: إعادة الطلب بعد انقطاع الاتصال

إن انقطع الاتصال بعد الإرسال فلا تعرف الواجهة هل حُفظ المريض. لذلك يحمل كل إنشاء مفتاح محاولة، ويُعاد الطلب نفسه بالمفتاح نفسه:

```http
POST /api/patients
Idempotency-Key: 2f0c6c0e-8a59-4a55-b0f8-3f6f3c9a1d27
```

| الحالة | الجواب |
|---|---|
| مفتاح جديد | يُنفَّذ الطلب عادياً |
| المفتاح نفسه والطلب نفسه بعد نجاحه | 201 بالسجل المحفوظ نفسه، مع ترويسة `Idempotent-Replayed: true`. لا يُنشأ سجل ثانٍ |
| المفتاح نفسه بطلب مختلف | 422 على `idempotency_key` |
| طلب فشل (422 أو خطأ خادم) | لا يُحفظ المفتاح، فتجوز إعادة المحاولة به |
| 422 لأن المحاولة نفسها اكتملت في طلب متزامن بين فحص المفتاح والتحقق (مثلاً «الرقم الوطني مسجّل» والمسجِّل هو هذه المحاولة) | يُفحص المفتاح مرة ثانية بعد الرفض، فيرجع 201 بالسجل المحفوظ مع `Idempotent-Replayed: true` بدل الـ 422 |
| المحاولة نجحت ثم حُذف سجلها (حذف قابل للاستعادة) | **409** `{ "message": "…", "reason": "deleted" }` مع `Idempotent-Replayed: true`. لا يرجع السجل المحذوف كأنه نجاح، ولا يُنشأ سجل جديد |
| مفتاح بصيغة خاطئة | 422 على `idempotency_key` (16 إلى 100 محرف من `A-Z a-z 0-9 _ -`) |

- المفتاح يخص المستخدم ونوع الطلب (والمريض في الطلبات المتداخلة)، ويُحفظ مع السجل في المعاملة نفسها. وطلبان متزامنان بالمفتاح نفسه ينتجان سجلاً واحداً.
- بصمة الطلب SHA-256 لحقوله (ولمحتوى الملف في المرفقات). المفاتيح تُحذف بعد 7 أيام (`model:prune` يومياً، ويحتاج cron لـ `schedule:run`).
- المفتاح اختياري: بدونه يعمل الطلب كما كان.
- يقبله: `POST /patients`، و`POST /patients/{id}/assessments`، و`POST /patients/{id}/attachments`، و`POST /patients/{id}/diagnoses`، و`POST /patients/{id}/diagnostic-tests`.
- وجود مريض بالرقم الوطني نفسه **ليس** دليلاً على نجاح المحاولة الحالية، لذلك لا تبحث الواجهة بالرقم الوطني لتتحقق.
- الـ 409 جواب نهائي: المريض المحذوف يُستعاد بـ `POST /patients/{id}/restore` لمن يملك `patients.delete`، ورقمه الوطني يبقى محجوزاً له. التقييم أو المرفق المحذوف يُعاد إنشاؤه، إن لزم، بمحاولة جديدة ومفتاح جديد.

**الاختبارات:** `PatientRegistrationTest` يحاكي حالات السباق في عملية واحدة (إدخال سجل منافس قبل التحقق أو بعده). `RealConcurrencyTest` يشغّلها فعلاً: عمليات PHP مستقلة، لكل منها اتصال MariaDB خاص، تنتظر عند حاجز جاهزية حتى تُقلع كلها ثم تبدأ في لحظة واحدة (البطء يؤخر السباق ولا يُفشله)، على قاعدة اختبار اسمها ينتهي بـ `_test` فقط (يتخطى SQLite). يكتب في القاعدة فعلاً، ثم يُفرغ جداولها قبل كل اختبار وبعده.

### الموافقة البحثية

- `research_consent`: `true` أو `false` صراحة، أو يُحذف إن لم تُسجَّل. لا قيمة افتراضية.
- `consent_date` يُقبل مع `research_consent: true` فقط.
- التسجيل السريري لا يتوقف على الموافقة، والموافقة لا تعني الأهلية للدراسة: يدخلها المريض فقط إذا شُخّص بالمرض.

## فحوص التشخيص (1.4)

تُرسل مع التسجيل في `diagnostic_tests` (فحص واحد من كل نوع)، أو لاحقاً على مسارها الخاص:

```json
"diagnostic_tests": [
  { "test_type": "csf_ocb", "test_date": "2026-01-05", "result": "present" },
  { "test_type": "aqp4_igg", "result": "negative", "method": "cba" },
  { "test_type": "kflc", "kflc_index": 8.2 },
  { "test_type": "oct", "rnfl_right_um": 92, "rnfl_left_um": 88.5 }
]
```

| `test_type` | `result` | حقول خاصة |
|---|---|---|
| `csf_ocb` | `present`, `absent`, `not_done` | |
| `aqp4_igg`, `mog_igg` | `negative`, `positive`, `not_done` | `method` من `antibody_method` |
| `vep` | `normal`, `abnormal`, `not_done` | |
| `kflc` | `not_done` فقط | `kflc_index` |
| `oct` | `not_done` فقط | `rnfl_right_um`, `rnfl_left_um` |

`test_date` و`notes` اختياريان. مع `not_done` لا تُقبل القيم ولا الطريقة ولا التاريخ (تبقى الملاحظات). القيم الرقمية تُحفظ كما هي، ولا يحكم الخادم عليها بإيجابي أو سلبي.

**الفحص الإيجابي لا يُعاد** (جواب المشفى: «لا تُعاد إن كانت إيجابية»):

- بعد نتيجة `present` أو `positive`، أي سجل جديد لنفس `test_type` يرجع 422 على `test_type`. لا يوجد تجاوز (`confirm_repeat` أُزيل).
- التصحيح يكون بتعديل السجل نفسه (`PUT`)، مثلاً من `present` إلى `absent`.
- تعديل سجل آخر ليصبح إيجابياً ثانياً يرجع 422 على `result`.
- الفحص السلبي أو الذي لم يُجرَ يمكن إعادته.
- الشرط يُفحص تحت قفل على صف المريض، فطلبان متزامنان لا ينتجان إيجابيين.

## الملخص السريري: `GET /patients/{id}/summary`

ما يعرضه رأس ملف المريض ونظرته العامة، بطلب واحد وعدد استعلامات ثابت (9) مهما كثرت السجلات. يحتاج `patients.view`، ومريض محذوف أو غير موجود يرجع 404، ولا يحمل الرقم الوطني. لا يُسجَّل في سجل العمليات وحده: عرض الملف (`GET /patients/{id}`) هو المسجَّل.

```json
{
  "data": {
    "today": "2026-12-28",
    "follow_up_status": "active",
    "follow_up_status_date": null,
    "diagnosis": { "id": 31, "diagnosis": "ms", "diagnosis_other": null, "phenotype": "rrms", "disease_activity": "active", "diagnosis_date": "2021-05-01", "diagnosis_date_precision": "month" },
    "edss": {
      "current": { "assessment_id": 3, "date": "2026-11-02", "context": "visit", "edss": 3.5 },
      "previous": { "assessment_id": 2, "date": "2026-05-14", "context": "other", "edss": 3 },
      "change": 0.5,
      "history": [{ "assessment_id": 1, "date": "2025-03-01", "context": "baseline", "edss": 2.5 }]
    },
    "relapses": { "recorded_total": 2, "recorded_last_12m": 1, "last_onset_date": "2026-08-20", "before_registration": 3, "in_12m_before_registration": 1 },
    "treatment": { "current": [{ "id": 4, "medication": "Ocrelizumab", "dose_regimen": "600 mg", "start_date": "2025-04-01" }], "last_infusion_date": "2026-10-15" },
    "mri": { "last_scan_date": "2026-09-01", "radiological_activity": "active" },
    "labs": [{ "code": "WBC", "unit": "×10³/µL", "date": "2026-10-10", "value": 5.4, "qualitative_result": null }],
    "last_visit": { "id": 12, "date": "2026-11-02", "disease_status": "stable", "treatment_decision": "continue", "treatment_decision_other": null, "clinical_notes": null, "requested_tests": [{ "code": "mri", "details": null }], "requested_referrals": [] },
    "next_follow_up": { "date": "2027-01-15", "time": "10:30" },
    "last_education_date": null
  }
}
```

- **EDSS:** من `v_edss_history` بكل المصادر بترتيب زمني (التاريخ ثم المعرّف). التقييم بلا EDSS لا يدخل، والصفر قيمة. `change` = الحالي − السابق مقرّباً لمنزلة واحدة، أو `null` إن لم توجد قيمتان. لا يصف الخادم الفرق بتحسن أو تدهور.
- **الانتكاسات:** `recorded_*` من سجلات الانتكاسات في النظام، والانتكاسة الكاذبة (`pseudo_relapse = yes`) لا تُحتسب. «آخر 12 شهراً» بتاريخ العيادة (`alerts.timezone`، دمشق). `before_registration` و`in_12m_before_registration` من تاريخ المرض عند التسجيل، منفصلان عنها. الصفر يعني «لا انتكاسات مسجّلة في النظام»، لا «بلا انتكاسات».
- **التحاليل:** آخر قيمة لكل من WBC وHB وPLT وALC بوحدتها من `lab_tests`. تحليل بلا نتيجة يرجع بـ `value` و`date` = `null`. لا حدود ولا تفسير.
- **المتابعة:** `next_follow_up` أقرب موعد مجدول من تاريخ العيادة فصاعداً.
- التواريخ كما حُفظت، ودقة تاريخ التشخيص في `diagnosis_date_precision`.

## التعديل (`PUT`)

**أرسل كل حقول القسم**، و`null` للفارغ. الحقل الناقص يرجع خطأ 422 حتى لا تضيع بيانات بالخطأ.

- `allergies` و`medications`: أعد إرسال `id` للسطر الموجود. السطر بلا `id` يُضاف، والسطر الغائب عن القائمة يُحذف.
- `comorbidities` و`symptoms` و`findings`: تُستبدل القائمة كلها.
- `findings`: هوية السطر **الفئة + الرمز**. سطر يصل **دون مفتاح** `details` يحتفظ بتفاصيله المحفوظة، و`details: null` صريحة تمسحها، وسطر غائب عن القائمة يُحذف مع تفاصيله. الواجهة ترسل `details` صراحة لكل سطر (المحفوظة كما هي لما لا تعرض حقله).

### تصحيح التشخيص: تزامن متفائل

كل تشخيص في الملف يحمل `revision`: بصمة حالته المحفوظة (حقوله وأسسه وكونه الحالي). القراءة لا تغيّرها، وكل حفظ أو تشخيص حالي جديد يغيّرها.

`PUT /patients/{id}/diagnoses/{id}` **يتطلب** `revision` كما قرأه العميل عند فتح النموذج (422 دونه):

| الحالة | الجواب |
|---|---|
| البصمة تطابق المحفوظ | 200 بالملف المحدَّث، وبصمة جديدة |
| عدّل غيرك التشخيص بعد قراءتك، أو سُجّل تشخيص حالي جديد (فصار هذا غير حالي) | **409** `{ "message": "…", "reason": "diagnosis_changed" }`. لا يُكتب شيء ولا يُسجَّل في سجل العمليات |

العميل يعرض آخر نسخة محفوظة، ويبقي قيم المستخدم، ويعيد الإرسال ببصمة آخر نسخة فقط بقرار صريح. التصحيح يأخذ قفل صف المريض نفسه الذي يأخذه `POST /diagnoses`، فلا يتداخلان: تصحيحان متزامنان للنسخة نفسها يُحفظ أحدهما ويُرفض الباقي (409)، وتصحيح مع تشخيصات جديدة متزامنة لا يضيع معه تشخيص ويبقى تشخيص حالي واحد (`RealConcurrencyTest`).
- الاستثناء: `POST /patients/{id}/diagnoses` يقبل الحقول الناقصة لأنه سجل جديد. يقفل صف المريض أثناء الإنشاء، فتشخيصان جديدان متزامنان يبقيان معاً في السجل وواحد منهما فقط حالي (`RealConcurrencyTest`).

## قواعد

- `null` = لم يُسجَّل، وهو مختلف عن `unknown` (سُئل المريض ولا يعرف).
- الأرقام العربية والفارسية (٠١٢، ۰۱۲) في الرقم الوطني والهاتف تُحوَّل إلى 012، وتُحذف المسافات حولها.
- `registration_date` تاريخ كامل دائماً. إذا عُرف الشهر أو السنة فقط (جواب المشفى: «الشهر والسنة يكفيان»)، أرسل أول يوم منها مع `registration_date_precision` = `month` أو `year`. الافتراضي `day`. تاريخ بدقة الشهر لا يقع في أول الشهر يرجع 422، وقيد في القاعدة يمنعه أيضاً.
- الميزات المعتمدة على التاريخ تحترم الدقة: تنبيه «MRI متأخر» يحسب من **نهاية** الشهر أو السنة، فلا يظهر قبل أن يكون مؤكداً.
- `phenotype` فقط مع `diagnosis = ms`، و`diagnosis_other` إلزامي مع `other` فقط.
- `diagnosis_date` بالقاعدة نفسها مع `diagnosis_date_precision`. تاريخ لا يطابق دقته يرجع 422.
- `history`: سنة أول عرض اختيارية، إلا إن أُرسل الشهر. الصفر قيمة صحيحة للانتكاسات، وانتكاسات آخر 12 شهراً لا تتجاوز المجموع.
- `reproductive_status` للإناث فقط.
- `no_comorbidities: true` لا يُقبل مع أمراض مرافقة، وكذلك `no_known_allergies` مع الحساسية.
