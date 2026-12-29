# API: الزيارات والتقييم العصبي والمواعيد

الأخطاء العامة في [auth.md](auth.md)، وقواعد `PUT` و`null` في [patients.md](patients.md). كل المسارات تحت `/api`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /patients/{id}/visits` | `patients.view` | قائمة مختصرة، الأحدث أولاً |
| `GET /patients/{id}/visits/{id}` | `patients.view` | الزيارة كاملة |
| `POST /patients/{id}/visits` | `clinical.manage` | زيارة جديدة. يقبل `Idempotency-Key` ([أدناه](#الموعد-الذي-تكمله-الزيارة)) |
| `PUT /patients/{id}/visits/{id}` | `clinical.manage` | تعديل |
| `DELETE /patients/{id}/visits/{id}` | `patients.delete` | حذف |
| `GET /patients/{id}/assessments` | `patients.view` | كل التقييمات من كل المصادر: لمخطط EDSS. كل تقييم يحمل `assessor` (`{id, name}` أو `null`) و`source_locked` (`true` للمرتبط بزيارة أو تسريبة أو انتكاسة) |
| `POST`, `PUT`, `DELETE /patients/{id}/assessments` | مثل الزيارات | تقييم مستقل. `PUT` يحتاج كل الحقول (`null` للفارغ)، والتقييم المرتبط يرجع 409 على `PUT` و`DELETE`: `context` = `baseline` أو `other`. يحتاج نتيجة واحدة على الأقل (التاريخ والفاحص والملاحظات وحدها لا تكفي). `POST` يقبل `Idempotency-Key` ([patients.md](patients.md#idempotency-key-إعادة-الطلب-بعد-انقطاع-الاتصال)) |
| `GET /appointments` | `patients.view` | مواعيد اليوم، أو فترة، أو مريض |
| `POST /appointments` | `care.manage` | حجز موعد. يقبل `Idempotency-Key` ([أدناه](#idempotency-key-للحجز)) |
| `PUT /appointments/{id}` | `care.manage` | تعديل أو نقل، مع `revision` ([أدناه](#بصمة-النسخة-revision-التعديل-وتغيير-الحالة)) |
| `PUT /appointments/{id}/status` | `care.manage` | `{ "status": "waiting", "revision": "…" }`. لا `completed` |

## الزيارة

الإلزامي: `hospital_id` و`visit_date` و`visit_type` فقط. فيمكن حفظ الزيارة ناقصة وإكمالها لاحقاً بـ `PUT`، بلا مسودة منفصلة.

```json
{
  "hospital_id": 1, "visit_date": "2026-06-15", "visit_type": "follow_up", "doctor_id": 3,
  "treatment_id": null, "adherence": "good", "weight_kg": 61.5,
  "disease_status": "stable", "treatment_decision": "continue", "clinical_notes": "…",
  "answers": [{ "question": "new_mri", "answer": "no", "notes": null }],
  "symptoms": [{ "symptom": "fatigue", "score": 2 }],
  "orders": [{ "order_type": "mri", "details": null }],
  "referrals": [{ "specialty": "urology", "details": null }],
  "assessment": { "edss": 2.5, "fs_visual": 1 },
  "next_appointment": { "appointment_date": "2026-09-15", "appointment_time": "09:30" },
  "appointment_id": 9, "appointment_revision": "3f9c…(64 حرفاً)"
}
```

| الحقل | القائمة في `/lookups` |
|---|---|
| `adherence` | `visit_adherence` |
| `question` و`answer` | `visit_question` و`yes_no_unknown` |
| `symptom`، و`score` من 0 إلى 3 | `symptom` |
| `specialty` | `referral_specialty` |
| `visit_type`, `disease_status`, `treatment_decision`, `order_type`, `walking_aid`, `color_vision`, `phq9_severity` | بنفس الاسم |
| `doctor_id` | `data.doctors` |

- إذا لم يُرسل `doctor_id` عند الإنشاء وكان المستخدم طبيباً، تُسجَّل باسمه.
- `assessment` كله فارغ أو `null` = لا تقييم. تاريخه وطبيبه من الزيارة، ويُعدَّل منها فقط.
- `edss`: صفر، أو من 1 إلى 10 بخطوة 0.5.
- `t25fw_unable: true` لا يُقبل مع نتائج المشي.
- **الموعد القادم:** يُنشأ أو يُنقل مع حفظ الزيارة، و`null` يلغيه. إذا كان الموعد قد تم أو فات، لا يتغير. إن كان للمريض موعد متابعة نشط آخر في ذلك اليوم: 422 على `next_appointment.appointment_date` («للمريض موعد متابعة محجوز في هذا التاريخ…») ولا يُحفظ شيء من الزيارة.
- زيارتان من النوع نفسه في اليوم نفسه مرفوضتان، حماية من ضغطة حفظ مكررة.
- حذف الزيارة يحذف تقييمها، ويلغي الموعد القادم الذي حددته، ويعيد موعدها إلى «مجدول».
- الزيارة تُرجع `appointment`: الموعد الذي أكملته (`{id, appointment_date, appointment_time, appointment_type, visit_type, status}`) أو `null`.
- الحفظ (إنشاء وتعديل) يقفل صف المريض أولاً، ثم يعيد فحص الزيارة المكررة والموعد المرتبط والموعد القادم داخل القفل، فالطلبات المتزامنة لمريض واحد تتتابع.

### الموعد الذي تكمله الزيارة

عند الإنشاء فقط (`PUT` يرفض `appointment_id` و`appointment_revision`: 422):

| ما يُرسل | ما يحدث |
|---|---|
| `appointment_id` + `appointment_revision` | يكتمل هذا الموعد وحده. يجب أن يكون موعد متابعة (`follow_up`) لهذا المريض، و`appointment_revision` إلزامية معه (64 حرفاً، كما في `GET /appointments`) |
| `"appointment_id": null` | زيارة مستقلة: لا يكتمل أي موعد |
| بلا `appointment_id` | السلوك القديم: يكتمل موعد متابعة المريض في تاريخ الزيارة إن وُجد، النشط قبل الفائت ثم الأقدم |

بعد قفل المريض ثم الموعد:

| الرد | متى |
|---|---|
| 409 `reason: appointment_done` | للموعد زيارة أو تسريبة، أو اكتمل |
| 409 `reason: appointment_changed` | البصمة لا تطابق: تغيّر الموعد بعد أن فُتح للزيارة |
| 409 `reason: appointment_unavailable` | الموعد ملغى أو «لم يحضر» والبصمة مطابقة (أُرسل كما رآه المستخدم وهو كذلك) |

الفحص بهذا الترتيب: موعد أُلغي بعد أن فُتح للزيارة يرجع `appointment_changed`.
| 422 على `visit_date` | تاريخ الزيارة غير تاريخ الموعد («تاريخ الزيارة لا يطابق تاريخ الموعد المرتبط بها.») |
| 422 على `appointment_id` | موعد مريض آخر، أو موعد تسريب، أو غير موجود |

في كل رفض لا يُحفظ شيء: لا زيارة ولا تقييم ولا موعد قادم.

**تعديل الزيارة (`PUT`) لا يغيّر ربطها أبداً:** الزيارة المستقلة تبقى مستقلة ولو كان في يومها (أو اليوم الذي نُقلت إليه) موعد نشط، والزيارة المرتبطة تبقى مع موعدها نفسه. لا يُكمَل موعد ولا يُنقل الربط ولا يُفصل بالتعديل. تغيير تاريخ زيارة مرتبطة إلى غير يوم موعدها يُرفض: 409 `reason: appointment_linked` («هذه الزيارة أكملت موعد يوم …، فلم يُحفظ تغيير تاريخها…»)، ولا يُكتب شيء من الطلب (الزيارة وتقييمها وموعدها القادم كما كانت). أعد الإرسال بتاريخها الأصلي. لا مسار لإعادة الربط بعد.

`Idempotency-Key` كما في [patients.md](patients.md#idempotency-key-إعادة-الطلب-بعد-انقطاع-الاتصال) (النطاق `visits`، لكل مستخدم): المحاولة نفسها بعد انقطاع الاتصال ترجع 201 بالزيارة التي حُفظت و`Idempotent-Replayed: true`، ولا تُنشأ زيارة ثانية ولا تقييم ثانٍ ولا موعد قادم ثانٍ. المفتاح مع جسم آخر: 422 على `idempotency_key`. ومفتاح جديد لزيارة حُفظت: 422 على `visit_date` (زيارة من النوع نفسه في اليوم نفسه).

## المواعيد وجدول «زيارات اليوم»

`GET /appointments` بلا شيء = اليوم بتوقيت دمشق. الفلاتر: `from`, `to` (62 يوماً كحد أقصى)، `patient_id`، `type`، `status`.

```json
{
  "id": 9, "appointment_date": "2026-06-15", "appointment_time": "09:30",
  "appointment_type": "follow_up", "visit_type": "urgent", "status": "waiting", "visit_id": null, "infusion_id": null, "infusion": null, "notes": null,
  "revision": "3f9c…(64 حرفاً)",
  "patient": {
    "id": 142, "code": "MS-0142", "full_name": "…", "sex": "female", "birth_year": 1992, "phone": "…",
    "diagnosis": { "diagnosis": "ms", "diagnosis_other": null, "phenotype": "rrms" },
    "edss": 3.5, "edss_change": 0.5, "treatment": "Fingolimod"
  }
}
```

`edss_change` هو الفرق عن التقييم السابق، و`null` إذا لم يوجد سابق.

الحالات: `scheduled` ← `waiting` ← `with_doctor` ← `completed`، أو `missed` أو `cancelled`.

- `completed` تُضبط تلقائياً عند حفظ زيارة لهذا الموعد (`appointment_id`، أو بلا `appointment_id` زيارة للمريض في يوم الموعد: [أعلاه](#الموعد-الذي-تكمله-الزيارة)) أو تسريبة لموعد التسريب، ويظهر رقمها في `visit_id` (أو `infusion_id`). بعدها لا يتغير الموعد (409 `appointment_done`). `PUT /appointments/{id}/status` يرفض `status=completed` (422 على `status`: «يكتمل الموعد بتسجيل زيارة أو تسريبة له، لا بتغيير حالته يدوياً.»).
- مريض حضر بلا موعد: احجز له موعداً لليوم ليظهر في الجدول.
- مواعيد التسريب: انظر [treatments.md](treatments.md).
- نقل الموعد إلى يوم آخر يعيده إلى `scheduled`.
- لا حذف للمواعيد، بل `cancelled`.
- موعدان **نشطان** (`scheduled` أو `waiting` أو `with_doctor`) من النوع نفسه للمريض في اليوم نفسه مرفوضان (422): عند الحجز وعند النقل على `appointment_date`، وعند إعادة موعد ملغى أو فائت إلى حالة نشطة على `status`. موعد ملغى أو فائت يبقى في يومه يمكن تعديل ملاحظته.
- لموعد يوم قادم: `scheduled` أو `cancelled` فقط (422 على `status` لغيرهما).
- الحجز والتعديل وتغيير الحالة تقفل صف المريض ثم صف الموعد: الطلبات المتزامنة لمريض واحد تتتابع، فلا يمر حجزان متكرران معاً، ولا يُكتب تغيير حالة فوق إكمال زيارة أو تسريبة حُفظت للتو.

### بصمة النسخة `revision` (التعديل وتغيير الحالة)

كل موعد يُرجع `revision`: بصمة (sha256) لحالته المحفوظة: المريض والتاريخ والوقت والنوع ونوع الزيارة والحالة و`visit_id` و`infusion_id` والملاحظات (`Appointment::revision()`). `PUT /appointments/{id}` و`PUT /appointments/{id}/status` يطلبانها (422 إن غابت) ببصمة النسخة التي رآها المستخدم حين بدأ. بعد قفل الصفين تُقارن ببصمة الصف المقفل:

| الرد | متى | ما يحدث |
|---|---|---|
| 409 `reason: appointment_done` | للموعد زيارة أو تسريبة | لا شيء يُكتب. الموعد اكتمل ولا يتغير بعدها |
| 409 `reason: appointment_changed` | البصمة لا تطابق: غيّره أحد بعد أن رآه المستخدم (تعديل أو نقل أو تغيير حالة) | لا شيء يُكتب. اجلب آخر نسخة (`GET /appointments?patient_id=`) واعرضها، ولا تُعِد الإرسال إلا بقرار المستخدم وببصمتها |

كتابة لا تغيّر شيئاً (الحالة نفسها) تُبقي البصمة كما هي.

### `Idempotency-Key` للحجز

`POST /appointments` يقبل `Idempotency-Key` كما في [patients.md](patients.md#idempotency-key-إعادة-الطلب-بعد-انقطاع-الاتصال) (النطاق `appointments`، لكل مستخدم): المحاولة نفسها (المفتاح والجسم نفساهما) بعد انقطاع الاتصال ترجع 201 بالموعد الذي حُفظ وبالترويسة `Idempotent-Replayed: true`، ولا يُنشأ موعد ثانٍ. المفتاح مع جسم آخر: 422 على `idempotency_key`. إن لم تكن المحاولة قد وصلت تُحفظ الآن مرة واحدة. و422 على `appointment_date` بعد إعادة المحاولة يعني أن للمريض موعداً آخر من النوع نفسه في ذلك اليوم **لم تحفظه هذه المحاولة** (حجز من محطة أخرى أو بمفتاح آخر)، فلا يُنسب إليها.
- لا يخزّن الخادم وقت الوصول ولا ترتيباً في الانتظار: `updated_at` وقت آخر تعديل لأي حقل، لا وقت الحضور. الجدول مرتب بالتاريخ ثم الوقت (بلا وقت في آخر اليوم) ثم رقم الموعد.
