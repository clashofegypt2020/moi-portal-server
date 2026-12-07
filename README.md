# 🖥️ خادم بوابة طلبات العملاء — وزارة الاستثمار

خادم HTTP يستقبل طلبات العملاء من صفحة GitHub Pages ويحفظها، ليسحبها البرنامج المكتبي.

## 🧱 التقنيات

| العنصر | الاختيار | السبب |
|---|---|---|
| الخادم | Node.js + Express 5 | بسيط وموثوق |
| قاعدة البيانات | SQLite عبر `node:sqlite` (مدمج) | **صفر ترجمة مكتبات أصلية** — نشر فوري |
| كلمات المرور | **scrypt** + salt | نفس أمان البرنامج المكتبي |
| الجلسات | توكن 32 بايت (يُخزَّن هاشه فقط) | لا يُستخرج التوكن من القاعدة |

## 📁 البنية

```
portal-server/
├── server.js              نقطة التشغيل
├── package.json           التبعيات (express فقط)
├── .env.example           قالب الإعدادات
├── scripts/create-staff.js   إنشاء حساب موظف
├── src/
│   ├── config.js          قراءة .env
│   ├── db.js              SQLite + الجداول + سجل التدقيق
│   ├── auth.js            scrypt + الجلسات
│   ├── validation.js      تحقق الهوية/المبلغ/البيانات
│   ├── middleware.js       CORS + حد المحاولات + هيدرات الأمان
│   ├── routes-auth.js     تسجيل / دخول / خروج / بياناتي
│   └── routes-orders.js   إنشاء + عرض + تغيير الحالة
└── test/server-test.js    62 اختبار
```

---

# 🚀 النشر على Render.com

## الخطوة 1 — رفع الكود إلى GitHub

`portal-server/` مجلد **مستقل** له `package.json` خاص.

**أنضف حل: مستودع مستقل**
```bash
cd portal-server
git init
git add .
git commit -m "portal server"
# أنشئ مستودع فارغ على GitHub ثم:
git remote add origin https://github.com/<your-user>/moi-portal-server.git
git push -u origin main
```

> ⚠️ تأكد أن `.env` و `data/` و `node_modules/` **غير مرفوعة** (موجودة في `.gitignore`).

## الخطوة 2 — إنشاء الخدمة على Render

1. [dashboard.render.com](https://dashboard.render.com) → **New + → Web Service**
2. اختر المستودع **`moi-portal-server`** (مش مستودع الصفحة!)
3. الإعدادات:

| الحقل | القيمة |
|---|---|
| **Name** | `moi-portal-server` |
| **Language** | **Node** (مش Docker) |
| **Branch** | `main` |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Instance Type** | **Free** |

4. **لا تضغط Deploy بعد** — أولًا الخطوة 3.

## الخطوة 3 — متغيرات البيئة

**Environment → Add Environment Variable**:

| المفتاح | القيمة |
|---|---|
| `NODE_ENV` | `production` |
| `ALLOWED_ORIGINS` | `https://ebank2027.github.io` |
| `TRUST_PROXY` | `1` |
| `SESSION_TTL_DAYS` | `30` |
| `SEED_STAFF_USERNAME` | `staff` |
| `SEED_STAFF_PASSWORD` | كلمة قوية خاصة بك |

## الخطوة 4 — Deploy ثم التحقق

افتح:
```
https://<اسم-الخدمة>.onrender.com/api/health
```
المتوقع:
```json
{"success":true,"service":"moi-portal-server","version":"1.0.0","db":true,"time":"..."}
```

## الخطوة 5 — تفعيل الصفحة

في `index.html` غيّر السطر الوحيد:
```js
const SERVER_URL = "https://<اسم-الخدمة>.onrender.com";
```

---

# 🧪 الاختبارات

```bash
cd portal-server
npm test
```

| الاختبار | النتيجة |
|---|---|
| الخادم | ✅ 62/62 |
| الصفحة — وضع تجريبي | ✅ 50/50 |
| التكامل (صفحة + خادم حقيقي) | ✅ 23/23 |

---

# 🔌 واجهة API

| Method | المسار | الصلاحية |
|---|---|---|
| GET | `/api/health` | عام |
| POST | `/api/register` | عام |
| POST | `/api/login` | عام |
| POST | `/api/logout` | توكن |
| GET | `/api/me` | توكن |
| POST | `/api/orders` | توكن |
| GET | `/api/orders/mine` | توكن |
| GET | `/api/orders/all` | **موظف** |
| PATCH | `/api/orders/:no/status` | **موظف** |

**سحب الطلبات (للبرنامج المكتبي):**
```bash
curl -H "Authorization: Bearer <TOKEN>" \
     "https://<اسم-الخدمة>.onrender.com/api/orders/all?status=pending"
```

---

# 🔐 الأمان

- ✅ كلمات المرور **scrypt** (N=16384) — لا تُخزَّن نصًا
- ✅ توكن الجلسة يُخزَّن **مُجزّأ SHA-256** فقط
- ✅ **CORS** لمصدر واحد فقط
- ✅ **حد محاولات الدخول** (10 / 15 دقيقة)
- ✅ هيدرات: `nosniff`, `X-Frame-Options: DENY`, `HSTS`
- ✅ **عزل كامل** بين الحسابات
- ✅ **صلاحيات** (عميل / موظف)
- ✅ **سجل تدقيق** لكل عملية

---

# 🛠️ أوامر

```bash
npm start                                      # تشغيل
npm run dev                                    # تشغيل مع إعادة تحميل
node scripts/create-staff.js user pass "الاسم" # إنشاء موظف
npm test                                       # الاختبارات
```

# ⚠️ ملاحظات

1. **البيانات** في `data/portal.db`. في خطة **Free** القرص مؤقت (يُمسح عند إعادة النشر) — للحفظ الدائم استخدم Disk مدفوع أو خذ نسخة احتياطية.
2. **الصفحة والخادم منفصلان**: الصفحة → GitHub Pages، الخادم → Render.
3. **سحب الطلبات في البرنامج المكتبي** خطوة لاحقة.
