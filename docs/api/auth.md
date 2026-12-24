# API: تسجيل الدخول والصلاحيات

كل المسارات تحت `/api`. الدخول بالـ cookies (‏Laravel Sanctum)، ولا يوجد token يُخزَّن في الواجهة.

## إعداد axios

```ts
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api', // محلياً: http://localhost:8000/api
  withCredentials: true,
  withXSRFToken: true,
  headers: { Accept: 'application/json' },
})

await api.get('/sanctum/csrf-cookie') // مرة قبل تسجيل الدخول
const { data } = await api.post('/login', { email, password })
```

محلياً افتح الواجهة على `http://localhost:5173` (وليس `127.0.0.1`).

## المسارات

| المسار | من | الطلب | الجواب |
|---|---|---|---|
| `GET /sanctum/csrf-cookie` | الجميع | | 204 |
| `POST /login` | الجميع | `email`, `password` | 200 المستخدم |
| `POST /logout` | مسجّل الدخول | | 204 |
| `GET /user` | مسجّل الدخول | | 200 المستخدم |
| `PUT /user/password` | مسجّل الدخول | `current_password`, `password`, `password_confirmation` | 204 |
| `GET /roles` | `users.manage` | | 200 قائمة الأدوار |
| `GET /users` | `users.manage` | | 200 قائمة المستخدمين |
| `POST /users` | `users.manage` | `name`, `email`, `password`, `role`, `phone?`, `is_active?` | 201 المستخدم |
| `PUT /users/{id}` | `users.manage` | الحقول المراد تغييرها فقط | 200 المستخدم |

كلمة السر: 8 أحرف على الأقل، فيها حرف ورقم. لا يوجد حذف للمستخدمين، بل إيقاف بـ `is_active: false`.

## شكل المستخدم

```json
{
  "data": {
    "id": 1,
    "name": "…",
    "email": "…",
    "phone": null,
    "is_active": true,
    "role": { "code": "nurse", "name_ar": "ممرض/ة", "name_en": "Nurse" },
    "permissions": ["patients.view", "care.manage"]
  }
}
```

في الواجهة اعتمد على `permissions` لإظهار الأزرار والصفحات، وليس على اسم الدور. الـ Backend يتحقق منها في كل طلب على أي حال.

## الأخطاء

| الرمز | المعنى |
|---|---|
| 400 | الدخول من نطاق غير مذكور في `SANCTUM_STATEFUL_DOMAINS` |
| 401 | غير مسجّل الدخول، أو انتهت الجلسة، أو أُوقف الحساب: انقله إلى صفحة الدخول |
| 403 | لا يملك الصلاحية |
| 419 | انتهى رمز CSRF: اطلب `/sanctum/csrf-cookie` ثم أعد المحاولة |
| 422 | خطأ في الحقول: `{ "message": "…", "errors": { "email": ["…"] } }` |
| 429 | محاولات كثيرة (5 في الدقيقة لكل حساب) |

## الصلاحيات

التوزيع في `backend/config/permissions.php`، وهو **مقترح ينتظر تأكيد العيادة**.

| الصلاحية | admin | doctor | nurse | data_entry | researcher |
|---|:-:|:-:|:-:|:-:|:-:|
| `users.manage` | ✓ | | | | |
| `audit.view` | ✓ | | | | |
| `patients.view` | ✓ | ✓ | ✓ | ✓ | |
| `patients.manage` | ✓ | ✓ | | ✓ | |
| `patients.delete` | ✓ | | | | |
| `clinical.manage` | ✓ | ✓ | | ✓ | |
| `care.manage` | ✓ | ✓ | ✓ | ✓ | |
| `alerts.handle` | ✓ | ✓ | | | |
| `reports.view` | ✓ | ✓ | | | |
| `data.export` | ✓ | ✓ | | | |
| `research.view` | ✓ | | | | ✓ |

## على السيرفر

```env
FRONTEND_URL=https://<domain>
SANCTUM_STATEFUL_DOMAINS=<domain>
```

ثم بعد `migrate` و`ReferenceDataSeeder` أنشئ أول مدير (يطلب الأمر كلمة السر):

```sh
php artisan clinic:make-admin admin@example.com
```
