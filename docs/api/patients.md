# API: المرضى

تسجيل الدخول والأخطاء العامة في [auth.md](auth.md). كل المسارات تحت `/api`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /lookups` | أي مستخدم | كل القوائم المنسدلة والمستشفيات بطلب واحد |
| `GET /patients` | `patients.view` | القائمة والبحث |
| `GET /patients/{id}` | `patients.view` | ملف المريض (يُسجَّل العرض في سجل العمليات) |
| `POST /patients` | `patients.manage` و`clinical.manage` | تسجيل مريض مع تشخيصه |
| `PUT /patients/{id}` | `patients.manage` | تعديل البيانات الأساسية (1.1) |
| `PUT /patients/{id}/history` | `clinical.manage` | تاريخ المرض (1.2) |
| `POST /patients/{id}/diagnoses` | `clinical.manage` | تشخيص جديد، والقديم يبقى بـ `is_current: false` |
| `PUT /patients/{id}/diagnoses/{id}` | `clinical.manage` | تصحيح خطأ إدخال في تشخيص موجود |
| `GET`, `POST /patients/{id}/diagnostic-tests` | `patients.view`, `clinical.manage` | فحوص التشخيص (1.4) |
| `PUT /patients/{id}/diagnostic-tests/{id}` | `clinical.manage` | تعديل فحص. الحذف `DELETE` يحتاج `patients.delete` |
| `DELETE /patients/{id}` | `patients.delete` | حذف قابل للاستعادة |
| `POST /patients/{id}/restore` | `patients.delete` | استعادة مريض محذوف |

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
| `diagnosis_date_precision` | `date_precision` |
| `findings[].category` | `dx_evidence`, `dis_region`, `dit_evidence`, `dx_supportive`, `exclusion_test` (و`code` من نفس القائمة) |

## البحث

`GET /patients?search=&hospital_id=&diagnosis=&follow_up_status=&page=&per_page=`

`search` يبحث في الاسم (ويتجاهل الفرق بين أ/ا وة/ه وى/ي)، وفي بداية الرقم الوطني والهاتف، وبرمز المريض (`MS-0142`). الرمز `code` مشتق من `id` ويرجع مع كل مريض، للعرض فقط. الجواب مقسّم صفحات (`data`, `links`, `meta`)، 25 في الصفحة و100 كحد أقصى. `deleted=1` يعرض المحذوفين لمن يملك `patients.delete`.

## التسجيل

```json
{
  "national_id": "…", "hospital_id": 1, "registration_date": "2026-01-10", "full_name": "…", "sex": "female",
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

`test_date` و`notes` اختياريان. إعادة فحص كانت نتيجته `present` أو `positive` ترجع 422 على `confirm_repeat`: اعرض الرسالة، وبعد موافقة الطبيب أعد الطلب مع `confirm_repeat: true`.

## التعديل (`PUT`)

**أرسل كل حقول القسم**، و`null` للفارغ. الحقل الناقص يرجع خطأ 422 حتى لا تضيع بيانات بالخطأ.

- `allergies` و`medications`: أعد إرسال `id` للسطر الموجود. السطر بلا `id` يُضاف، والسطر الغائب عن القائمة يُحذف.
- `comorbidities` و`symptoms` و`findings`: تُستبدل القائمة كلها.
- الاستثناء: `POST /patients/{id}/diagnoses` يقبل الحقول الناقصة لأنه سجل جديد.

## قواعد

- `null` = لم يُسجَّل، وهو مختلف عن `unknown` (سُئل المريض ولا يعرف).
- الأرقام العربية (٠١٢) في الرقم الوطني والهاتف تُحوَّل إلى 012.
- `phenotype` فقط مع `diagnosis = ms`، و`diagnosis_other` إلزامي مع `other` فقط.
- `diagnosis_date` تاريخ كامل دائماً. إذا عُرف الشهر أو السنة فقط، أرسل أول يوم منها مع `diagnosis_date_precision` = `month` أو `year`.
- `reproductive_status` للإناث فقط.
- `no_comorbidities: true` لا يُقبل مع أمراض مرافقة، وكذلك `no_known_allergies` مع الحساسية.
