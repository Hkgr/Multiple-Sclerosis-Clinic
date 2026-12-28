# API: مرفقات المريض

ملفات تخص مريضاً واحداً: الموافقة البحثية الموقّعة الآن، وتقارير MRI والتحاليل لاحقاً. تسجيل الدخول والأخطاء العامة في [auth.md](auth.md). كل المسارات تحت `/api`.

| المسار | الصلاحية | الوظيفة |
|---|---|---|
| `GET /patients/{id}/attachments?category=` | `patients.view` | مرفقات المريض، الأحدث أولاً. `category` اختياري |
| `GET /patients/{id}/attachments/{id}` | `patients.view` | بيانات مرفق واحد |
| `GET /patients/{id}/attachments/{id}/file` | `patients.view` | تنزيل الملف (60 طلباً في الدقيقة) |
| `POST /patients/{id}/attachments` | حسب نوع المرفق | رفع ملف (`multipart/form-data`، 30 طلباً في الدقيقة). يقبل `Idempotency-Key` |
| `DELETE /patients/{id}/attachments/{id}` | حسب نوع المرفق | حذف قابل للاستعادة |

المرفق لا يُفتح إلا من مسار مريضه: مرفق مريض آخر يرجع 404.

## الصلاحية حسب النوع

`category` من قائمة `attachment_category`:

| `category` | الرفع والحذف |
|---|---|
| `research_consent`, `other` | `patients.manage` |
| `mri` | `clinical.manage` |
| `lab` | `care.manage` |

هذه الخريطة تصل الواجهة في `GET /lookups` ضمن `attachments.manage` (`{ "mri": "clinical.manage", … }`)، فلا تُكرَّر في الواجهة. صلاحية الحذف هي صلاحية الرفع نفسها. من يملك `patients.view` فقط (مثل الممرض لنوع `research_consent`) يرى المرفق وينزّله ولا يرفع ولا يحذف (403).

**الموافقة البحثية تتطلب «نعم» مسجّلة:** رفع `research_consent` لمريض قيمة `research_consent` عنده ليست `true` (لا، أو غير محدد) يرجع 422 على `category` برسالة عربية. تغيير الموافقة لاحقاً لا يحذف أي ملف رُفع قبله: الوثائق السابقة تبقى في القائمة وتُنزَّل، والحذف قرار يدوي فقط.

## الرفع

```http
POST /api/patients/42/attachments
Content-Type: multipart/form-data
Idempotency-Key: 7d2b1f5e-0c3a-4d1e-9a51-2f3c4b5a6d7e

category=research_consent
file=@consent.pdf
```

الجواب 201:

```json
{
  "data": {
    "id": 31, "category": "research_consent", "original_name": "consent.pdf",
    "mime_type": "application/pdf", "size_bytes": 182344,
    "created_at": "2026-12-28T10:00:00+03:00", "created_by": { "id": 7, "name": "…" }
  }
}
```

- **الأنواع:** PDF وJPG وPNG فقط. الخادم يفحص الامتداد ونوع المحتوى الفعلي معاً، ويتأكد أن الملف PDF أو صورة قابلة للقراءة. ملف نصي باسم `.pdf` يرجع 422.
- **الحجم:** حتى 10 م.ب، أو أقل إن كانت حدود PHP (`upload_max_filesize`، `post_max_size`) أصغر. الحد الفعلي يرجع في `GET /lookups` ضمن `attachments.max_kb`. الطلب الأكبر من حد PHP قد يرجع 413.
- **الملف الفارغ** يرجع 422.
- **إعادة الرفع** بالمفتاح نفسه والملف نفسه بعد انقطاع الاتصال ترجع المرفق نفسه مع `Idempotent-Replayed: true`، ولا يُحفظ ملف ثانٍ. التفاصيل في [patients.md](patients.md).
- **إعادة رفعٍ حُذف مرفقه بعد ذلك** ترجع 409 `reason: deleted`، ولا يُحفظ أي ملف على القرص.

## التخزين والتنزيل

- الملفات على قرص `attachments` الخاص: `storage/app/private/attachments/patients/{id}/{uuid}.{ext}`، خارج `public` وبلا رابط عام.
- اسم الملف على القرص UUID، وامتداده من نوع المحتوى الفعلي. الاسم الأصلي يُنظَّف ويُحفظ للعرض والتنزيل فقط، والمسار لا يرجع في أي جواب.
- التنزيل يمر بالصلاحية، ويُسجَّل في سجل العمليات كـ `view`. ترويساته: `Content-Disposition: attachment`، و`Cache-Control: no-store`، و`X-Content-Type-Options: nosniff`، و`Content-Security-Policy: default-src 'none'`.
- إن غاب الملف عن القرص يرجع 404 برسالة عربية.
- الحذف يخفي السجل (soft delete) ويُسجَّل في سجل العمليات، ويبقى الملف على القرص لإمكان الاستعادة.

## في الواجهة

- منطق الرفع في `useAttachmentUpload` (`frontend/src/features/patients/attachments/`): شريط تقدم، وإعادة محاولة آمنة بالمفتاح نفسه للملف والنوع نفسيهما، ورسائل عربية.
- `AttachmentPanel`: نوع واحد (الموافقة البحثية في آخر التسجيل).
- تبويب «المرفقات» في ملف المريض: كل الأنواع مع تصفية، والاسم والصيغة والحجم وتاريخ الرفع ومن رفعه، وأنواع الرفع حسب `attachments.manage` وصلاحيات المستخدم، والموافقة فقط لمريض موافقته «نعم».
- الحذف في الاثنين بعد نافذة تأكيد.
