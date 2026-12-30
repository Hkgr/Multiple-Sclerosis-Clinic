# API: التحاليل واللقاحات والحمل

القسم 2 من السجل الورقي، وتحاليل المتابعة 5.3. الأخطاء العامة في [auth.md](auth.md)، وقواعد `PUT` و`null` و`Idempotency-Key` في [patients.md](patients.md). كل المسارات تحت `/api/patients/{id}`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /labs` | `patients.view` | كل التحاليل مع نتائجها، الأحدث أولاً، بلا `revision` |
| `GET /labs/{id}` | `patients.view` | تحليل واحد مع `revision` |
| `POST /labs`، `PUT /labs/{id}` | `care.manage` | إضافة، تعديل (`revision` في الجسم) |
| `DELETE /labs/{id}?revision=…` | `patients.delete` | حذف ناعم |
| `GET /vaccines` | `patients.view` | لقاحات المريض مع `revision` |
| `PUT /vaccines` | `care.manage` | حفظ القائمة كاملة (`revision` في الجسم، و`Idempotency-Key`) |
| `GET /pregnancies`، `GET /pregnancies/{id}` | `patients.view` | سجلات الحمل، الأحدث أولاً |
| `POST /pregnancies`، `PUT /pregnancies/{id}` | `clinical.manage` | إضافة، تعديل |
| `DELETE /pregnancies/{id}` | `patients.delete` | حذف |
| `PUT /reproductive-status` | `clinical.manage` | الحالة الإنجابية الحالية وحدها |

`POST /labs` و`POST /pregnancies` يقبلان `Idempotency-Key`.

## التحاليل (2.1 و 5.3)

سجل واحد لكل تاريخ. الإلزامي: `panel_date` و`context`، ومعهما نتيجة أو `other_tests` أو جواب `recent_infection`.

```json
{
  "panel_date": "2026-06-15", "context": "pre_treatment",
  "treatment_id": 5, "infusion_id": null,
  "recent_infection": true, "recent_infection_details": "التهاب بولي",
  "results": [{ "code": "WBC", "value": 5.4 }, { "code": "HBSAG", "value": "negative" }],
  "other_tests": null, "interpretation": null
}
```

- `context` من `lab_context`. `treatment_id` مع `pre_treatment` فقط، و`infusion_id` مع `infusion` فقط.
- `recent_infection_details` مع `recent_infection = true` فقط.
- قائمة التحاليل من `data.lab_tests` في `/lookups`: لكل تحليل `code` و`unit` و`result_type` و`max` و`group` (`blood` أو `organs` أو `infection` أو `other`) و`retired` و`allows_not_done`. المجموعة لترتيب الشاشة فقط، وليست تصنيفاً طبياً.
  - `numeric`: `value` رقم من 0 إلى `max`. ومع `allows_not_done` تُقبل أيضاً `"not_done"`.
  - `qualitative`: `value` من `test_result` (`negative`, `positive`, `not_done`).
- **قرارات المشفى** (رد المشفى على استفسارات السجل):
  - حُذف من الإدخال CD19 وCD20 وIgM الكلي وIgG الكلي. الثلاثة الأولى لم تكن في القائمة أصلاً.
  - **IgG الكلي (`IGG`)** `retired: true`: 422 `labs.test_retired` لأي قيمة جديدة. الصف المرجعي يبقى لنتائج تاريخية، فالقائمة 21 صفاً و20 منها للإدخال. الإيقاف في الكود (`LabTest::RETIRED`)، فإعادة تشغيل `ReferenceDataSeeder` لا تعيد إتاحته.
  - القيمة التاريخية تُقبل في `PUT` كما حُفظت فقط، وإن لم تُرسل تبقى في السجل ولا تُحذف. تغييرها يُرفض بـ 422.
  - `VZV_IGG` (أضداد الحماق) تحليل آخر، ويبقى متاحاً.
  - **فيتامين D (`VIT_D`)** `allows_not_done: true`. للنتيجة ثلاث حالات:
    - رقم (والصفر رقم) في `numeric_value`.
    - `"not_done"` في `qualitative_result`، ويبقى `numeric_value` فارغاً. لا صفر ولا قيمة سالبة ولا نص في عمود رقمي، والقيود الحالية تسمح بذلك فلا هجرة.
    - غياب النتيجة = لم يُسجّل.
  - «لم يُجرَ» لا تدخل `v_latest_labs` ولا التنبيهات ولا المخطط ولا أي فرق عددي. تحليل رقمي آخر يرفض `"not_done"`.
- أرسل التحاليل المملوءة فقط. التحليل غير المرسل = غير مسجّل، وفي `PUT` يُحذف إن كان موجوداً.
- **فحص الوحدة:** `max` ليس حداً طبياً، بل يكشف خطأ الوحدة (خضاب 120 بدل 12). ومع WBC يُرفض ANC أو ALC أكبر منه (800 بدل 0.8). خطأ القيمة يرجع على `results.{رقم السطر}.value`.
- إدخال WBC يُغلق تنبيه «بانتظار CBC» إذا كان خلال 30 يوماً قبل التسريب.
- ملف التقرير يُرفع مع [المرفقات](attachments.md) بنوع `lab`.

### الرد

```json
{
  "id": 12, "panel_date": "2026-06-15", "context": "pre_treatment",
  "treatment_id": 5, "infusion_id": null, "recent_infection": true, "recent_infection_details": "…",
  "other_tests": null, "interpretation": null,
  "results": [{ "code": "WBC", "value": 5.4 }, { "code": "HBSAG", "value": "negative" }],
  "treatment": { "id": 5, "medication_name": "…", "line_number": 1, "start_date": "2026-01-01", "is_current": true, "deleted": false },
  "infusion": null,
  "created_at": "…", "updated_at": "…",
  "revision": "…64 حرفاً…"
}
```

- `results` بترتيب `sort_order` في `lab_tests`. `infusion` = `{ id, infusion_date, cycle_number, deleted }`.
- الرابط إلى علاج أو جلسة محذوفين يبقى ظاهراً بـ `deleted: true` ولا يُستبدل.
- `GET /labs` يرجع الحقول نفسها دون `revision`، بعدد استعلامات ثابت. للتعديل أو الحذف اطلب `GET /labs/{id}`.

### المراجعة والتعارض

- `revision` = sha256 لصف التحليل (دون الطوابع الزمنية ومُنشئه) ولنتائجه. تُقرأ داخل معاملة بقفل مشترك على المريض، فلا تخلط حالتين.
- `PUT` يرسلها في الجسم (إلزامية)، و`DELETE` في `?revision=`. يُقفل المريض أولاً ثم التحليل، ثم تُقارن.
- **409** `{ "message": "…", "reason": "lab_changed" }`: تغيّر التحليل منذ فتحه، ومنه تعديل CBC من نموذج الجلسة المرتبطة. لا يُكتب شيء. أعد القراءة.
- تعديل `lab_results` من نموذج الجلسة يغيّر `revision` التحليل، وتعديل التحليل يغيّر `revision` الجلسة.
- **422** `treatment_id` أو `infusion_id` بـ `labs.link_unavailable`: الرابط **الجديد** محذوف أو لمريض آخر، ويُفحص بعد القفل. الرابط القديم غير المتغيّر يبقى حتى لو حُذف هدفه.
- الحذف ناعم ولا يمسّ الجلسة ولا العلاج ولا الموعد ولا الجرعة. الجلسة تفقد تحليل يومها فقط (`lab_results: []`).

## اللقاحات (2.2)

قائمة بما أخذه المريض، اختيار متعدد من قائمة المشفى: الإنفلونزا، COVID-19، التهاب الكبد B، المكورات الرئوية، الحماق / الحزام الناري (VZV)، أخرى. كل حفظ يستبدل القائمة، و`[]` تفرغها.

`GET` يعيد الأسطر بترتيب القائمة، وبصمة القائمة كلها:

```json
{ "data": [{ "vaccine": "influenza", "vaccine_other": null, "last_dose_date": "2025-10-01", "dose_number": 2, "reaction_notes": null }], "revision": "…64 حرفاً…" }
```

`PUT` يرسل الاختيار والبصمة التي رآها المستخدم، والقرارات الصريحة عند الحاجة:

```json
{
  "revision": "…",
  "vaccines": [{ "vaccine": "influenza" }, { "vaccine": "other", "vaccine_other": "اسم جديد", "other_change": "rename" }],
  "confirm_removals": ["covid19"]
}
```

- `vaccine` من قائمة `vaccine`، مرة واحدة لكل لقاح. `vaccine_other` إلزامي مع `other` فقط (حتى 100 حرف).
- **التفاصيل التاريخية** (`last_dose_date` و`dose_number` و`reaction_notes`): للقاح محفوظ، ما لا يرسله الطلب يبقى كما حُفظ. الإرسال الصريح (ولو `null`) وحده يغيّره. الواجهة لا ترسلها إلا في حالة واحدة: تفاصيل «أخرى» بعد اختيار «اختياري» في مراجعة التعارض (انظر البند التالي). القيم السابقة تبقى في سجل التدقيق.
- **تغيير اسم «أخرى»** المحفوظة بتفاصيل: `other_change` إلزامي، وإلا 422 على `vaccines.{n}.other_change`.
  - `rename`: تصحيح الاسم، والتفاصيل باقية.
  - `replace`: لقاح مختلف، تُزال تفاصيل السابق ولا تنتقل إليه.
  - إرسال تفاصيلها الثلاثة صراحة (ولو `null`) قرار أيضاً: تُحفظ كما أُرسلت. الواجهة ترسلها لـ«أخرى» وحدها، حين يختار المستخدم «اختياري» في تعارضها، بالتفاصيل التي عُرضت له، وبدل `other_change`.
  - «أخرى» بلا تفاصيل لا تحتاج قراراً. القرار مرفوض مع غير `other`.
- **إزالة لقاح له تفاصيل:** رمزه في `confirm_removals`، وإلا 422 على `confirm_removals` دون كتابة. التحقق على القائمة المحفوظة بعد القفل.
- **التزامن:** بصمة غير التي على الخادم = 409 `vaccines_changed` دون كتابة، دائماً. تطابق المحفوظ مع المطلوب لا يُقبل بديلاً، لأنه لا يثبت أن الطلب نُفّذ بمقصده (الاسم نفسه بقرارين مختلفين للتفاصيل مثلاً).
- **إعادة المحاولة بعد انقطاع:** `Idempotency-Key` (16 إلى 100 حرف من `A-Za-z0-9_-`) يُحفظ مع الكتابة في المعاملة نفسها.
  - المحاولة نفسها (المستخدم والمريض والمفتاح، والجسم ذاته) تُؤكَّد 200 مع `Idempotent-Replayed: true`، دون كتابة ثانية، ولو تغيّرت البصمة بعدها.
  - المفتاح نفسه لجسم مختلف = 422 `idempotency_key`.
  - دون مفتاح لا تُعرف الإعادة: بصمة قديمة = 409.
- اللقاح غير المختار = لم يُسجَّل، لا «لم يأخذه المريض». لا توصيات ولا جداول ولا مواعيد جرعات.
- تسمية VZV («الحماق / الحزام الناري») في `lookup_options`، وتصل إلى قاعدة قائمة بتشغيل `php artisan db:seed --class=ReferenceDataSeeder --force`. هذا الأمر:
  - في `lookup_options`: يضيف الخيارات الناقصة، ويحدّث التسميات (`label_ar` و`label_en`) والترتيب (`sort_order`) للموجودة.
  - في الأدوار والمستشفيات والأدوية والتحاليل: يضيف الناقص فقط، ولا يعدّل الموجود.
  - لا يحذف شيئاً.

## الحمل (2.3)

للإناث فقط. عدد غير محدود من الأحمال، ومنها السابقة لتشخيص المرض. لا حقل إلزامي، لكن السجل لا يكون فارغاً.

```json
{
  "pregnancy_start_date": "2025-06-01", "treatment_id": 5, "treatment_stop_date": "2025-07-01",
  "exposure_trimester_1": true, "exposure_trimester_2": null, "exposure_trimester_3": true,
  "outcome": "live_birth", "relapse_12m_postpartum": "no", "treatment_resume_date": "2026-04-01", "notes": null
}
```

- **التعرض:** يمكن أكثر من ثلث. الثلاثة `false` = «لا يوجد تعرض». `null` = غير مسجّل، ولا يُعدّ «لا».
- `outcome` من `pregnancy_outcome`، و`relapse_12m_postpartum` من `yes_no_unknown`.
- **التواريخ:** القواعد الموجودة فقط: كل تاريخ ماضٍ، والاستئناف لا يسبق بدء الحمل ولا الإيقاف. لا تاريخ ولادة ولا انتهاء حمل.
- `relapse_12m_postpartum` و`treatment_resume_date` لا يُقبلان مع `ongoing` (422). لا يُمسحان تلقائياً.
- **حمل مستمر واحد:** يُتحقق منه في الطلب، ثم مرة ثانية بعد قفل المريضة داخل المعاملة. طلبان متزامنان لا يُنشئان حملين مستمرين (422 على `outcome`).
- **العلاج وقت الحمل** من علاجات المريضة. الارتباط المحفوظ يبقى ولو حُذف العلاج لاحقاً (`treatment_deleted: true` مع `treatment_name`). الارتباط الجديد بعلاج محذوف مرفوض، ويُعاد التحقق منه بعد القفل (حذف العلاج يقفل المريضة أيضاً).
- الجواب يضيف `treatment_name` و`treatment_deleted` للعرض، و`revision`. لا تُرسل إلا `revision`.
- `revision` = sha256 للقيم الخام المقروءة من قاعدة البيانات (`getRawOriginal`)، بأعمدة ثابتة وترتيب ثابت وتمثيل موحّد (التاريخ `YYYY-MM-DD`، والتعرض `0`/`1`، و`null` كما هو). تُحسب من النسخة نفسها التي تُعرض بياناتها، دون استعلام لكل سجل. بعد الحفظ تُحسب من السجل المقروء من جديد داخل القفل. تغيّر الصف في قاعدة البيانات بعد التحميل لا يغيّر بصمة النسخة المحمّلة.
- **الإنشاء:** `POST` بـ `Idempotency-Key`. إعادة المحاولة نفسها بعد انقطاع تعيد السجل نفسه (`Idempotent-Replayed: true`) ولا تكرره.
- **التعديل:** `PUT` كامل (كل الحقول) مع `revision` كما رآها المستخدم. نسخة قديمة = 409 `pregnancy_changed` دون كتابة.
- **الحذف:** مؤرشف (`deleted_at`) بـ `patients.delete`، مع `?revision=`. نسخة قديمة = 409. الواجهة تثبّت المعرّف والبصمة عند فتح نافذة التأكيد.
- **الجنس بعد القفل:** الإنشاء يعيد التحقق من أن المريضة أنثى بعد قفلها (تصحيح الجنس المتزامن = 422 دون كتابة). وتصحيح الجنس إلى ذكر يُرفض (422 `sex`) إن وُجدت أحمال، بعد القفل أيضاً.
- الصلاحيات: القراءة `patients.view`، والإضافة والتعديل `clinical.manage`، والحذف `patients.delete`. سجل مريضة أخرى من مسار هذه المريضة = 404. كل كتابة في سجل التدقيق.

### الحالة الإنجابية

`PUT /reproductive-status` يأخذ الحالة وحدها، دون نموذج المريضة كله:

```json
{ "reproductive_status": "pregnant", "revision": "…64 حرفاً…" }
```

- القيمة من قائمة `reproductive_status`، أو `null` (غير مسجّلة). للإناث فقط.
- `revision` هي `reproductive_revision` من ملف المريضة (`GET /patients/{id}`). بصمة قديمة = 409 `reproductive_status_changed` دون كتابة.
- الجواب: `{ "data": { "reproductive_status": …, "reproductive_revision": … } }`.
- **نموذج البيانات الشخصية** (`PUT /patients/{id}`): `reproductive_status` اختيارية في التعديل. بعد قفل المريضة تُحسب القيمة النهائية أولاً: لغير الأنثى `null`، وإلا المرسلة أو المحفوظة. إن لم تتغير لا تلزم بصمة ولا صلاحية، فتُعدّل بقية البيانات دونها.
- إن تغيّرت، بما فيه **المسح الضمني** بتصحيح الجنس إلى ذكر وحالة محفوظة:
  - بلا `clinical.manage` = 403 `reproductive_status_forbidden`. القاعدة نفسها من المسارين، دون تغيير صلاحيات الأدوار.
  - `reproductive_revision` مفقودة أو قديمة = 409 `reproductive_status_changed`.
  - المسح بتصحيح الجنس يحتاج أيضاً `clear_reproductive_status: true` (تأكيد صريح)، وإلا 422 `reproductive_status`.
  - في كل رفض لا يُحفظ شيء من الطلب. الواجهة لا ترسل الحالة إلا إن غيّرها المستخدم، وتطلب التأكيد قبل المسح.
- `PUT /reproductive-status` يرفض حالة غير فارغة لمريضة صارت ذكراً بعد القفل (422).

**التنبيه:** حمل `ongoing` أو حالة `pregnant` مع علاج حالي = تنبيه حرج. التخطيط أو الرضاعة مع علاج حالي = تنبيه معلوماتي. يُعاد حسابه بعد كل حفظ وتعديل وحذف.

**انتهاء الحمل لا يغيّر الحالة الإنجابية.** إن سُجّلت نتيجة حمل والحالة ما زالت `pregnant`، تطلب الواجهة مراجعتها، ويبقى التنبيه ما دامت `pregnant`. لا توصيات علاجية.
