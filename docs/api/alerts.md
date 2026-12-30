# API: التنبيهات

تغذّي قائمة «تنبيهات السلامة والمتابعة» وجرس الإشعارات في لوحة التحكم. كل المسارات تحت `/api`. الأخطاء العامة في [auth.md](auth.md).

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /alerts` | `patients.view` | القائمة، الأشد أولاً |
| `GET /alerts/summary` | `patients.view` | الأعداد: للجرس والبطاقات المجمّعة |
| `POST /alerts/read` | `patients.view` | تعليم كمقروء: `{ "ids": [1, 2] }`، وبلا `ids` = الكل |
| `PUT /alerts/{id}/handled` | `alerts.handle` | تمت المراجعة: `{ "note": "…" }` |
| `DELETE /alerts/{id}/handled` | `alerts.handle` | تراجع عن المراجعة |

`alerts.handle` للطبيب والمدير، وهو مقترح ينتظر تأكيد العيادة.

## القائمة

`GET /alerts?status=&level=&rule=&patient_id=&page=&per_page=`

`status`: `open` (الافتراضي)، أو `handled`، أو `resolved`. و`level` و`rule` من القائمتين `alert_level` و`alert_rule` في `/lookups`.

```json
{
  "id": 7, "level": "warning", "rule": "relapse_unassessed",
  "message": "انتكاسة بدأت 2026-06-01 ولم تُقيَّم بعد.",
  "details": { "date": "2026-06-01" },
  "lab_panel_id": null,
  "patient": { "id": 142, "code": "MS-0142", "full_name": "…" },
  "is_read": false, "raised_at": "…", "resolved_at": null, "handled": null
}
```

اعرض `message` كما هو. أما `details` فلمن يريد القيم منفصلة. `lab_panel_id` رقم التحليل الذي أطلق تنبيه `lab_limit`، و`null` لغيره.

`GET /alerts/summary` يرجع:

```json
{ "data": { "open": 12, "unread": 3, "levels": { "critical": 1, "warning": 11, "info": 0 },
  "rules": [{ "rule": "mri_overdue", "level": "warning", "count": 11 }] } }
```

البطاقة المجمّعة مثل «11 مريضاً» تأتي من `rules`، وتفتح `GET /alerts?rule=mri_overdue`. للجرس يكفي طلب `summary` كل دقيقة أو دقيقتين.

## ثلاث حالات مختلفة

- **مقروء:** لكل مستخدم وحده. يُطفئ الجرس ولا يُغلق التنبيه.
- **تمت مراجعته:** للجميع، ويُسجَّل في سجل العمليات. الملاحظة إلزامية في `critical`.
- **زال السبب:** يُغلق تلقائياً، مثل إدخال MRI جديد. إذا عاد السبب أو صار أشد، يعود التنبيه غير مقروء للجميع.

## القواعد

للمرضى المتابَعين فقط (`follow_up_status = active`).

| `rule` | متى | المستوى |
|---|---|---|
| `lab_limit` | آخر نتيجة لتحليل خارج الحد | حسب الإعداد |
| `infusion_stopped` | موعد تسريب قادم وقرار آخر جرعة «إيقاف»، أو أُوقف علاج Rituximab نفسه | `critical` |
| `infusion_labs_missing` | تسريب خلال 7 أيام بلا CBC في آخر 30 يوماً قبله | `warning` |
| `mri_overdue` | أكثر من 12 شهراً على آخر MRI، أو على التسجيل لمن لا MRI له | `warning` |
| `appointment_missed` | موعد مضى ولم يتم، بلا زيارة ولا موعد بعده | `warning` |
| `relapse_unassessed` | انتكاسة خلال 90 يوماً بلا تاريخ تقييم | `warning` |
| `pregnancy_treatment` | تخطيط للحمل أو إرضاع (`info`) أو حمل (`critical`، من الحالة الإنجابية أو سجل حمل مستمر) مع علاج حالي | |

الأرقام في `backend/config/alerts.php`. **`lab_limits` فارغة عمداً**: لا تنبيه على ALC حتى تحدد العيادة الحدود. IgG الكلي أُوقف إدخاله بقرار المشفى. القيم تُقرأ من `numeric_value` وحده، فـ«لم يُجرَ» (فيتامين D) لا تطلق تنبيهاً.

## للـ Backend

التنبيهات تُعاد حسابها عند الطلب إذا مضت 10 دقائق، بلا cron. وأي شاشة تحفظ بيانات تدخل في القواعد (زيارة، تحليل، MRI، موعد…) تستدعي `AlertService::refreshPatient($patientId)` بعد الحفظ ليظهر الأثر فوراً.
