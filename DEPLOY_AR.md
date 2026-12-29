# دليل تشغيل ورفع «مجلس» على Supabase + Vercel

تم تحويل المشروع بالكامل من **SQLite + Socket.IO** إلى:
- **قاعدة بيانات حقيقية Real-time:** Supabase (PostgreSQL + RLS + Atomic RPCs)
- **التحديث اللحظي (Real-time):** Supabase Realtime (Broadcast + Presence للمتصلين + مؤشر «يكتب الآن»)
- **الاستضافة والـ API:** Vercel (Static Frontend + Serverless Express Function)

---

## الخطوة 1: إنشاء قاعدة البيانات على Supabase (دقيقتين)

1. ادخل على [supabase.com](https://supabase.com) وأنشئ مشروعًا جديدًا (**New Project**).
2. بعد إنشاء المشروع، افتح **SQL Editor** → **New Query**.
3. انسخ محتوى الملف `supabase/schema.sql` بالكامل واضغط **Run**.
   - سينشئ 11 جدولًا، ويفعّل **RLS** للحماية، وينشئ 8 دوال معاملات ذرية (`SECURITY DEFINER`) مقفولة على `service_role` فقط.
4. افتح **New Query** مرة ثانية، انسخ محتوى الملف `supabase/seed.sql` واضغط **Run**.
   - يضيف الـ 16 إعدادًا للموقع، الـ 31 عنصرًا بالمتجر (بما فيها الـ 8 ثيمات)، الـ 5 غرف، والحسابات الأساسية.
5. افتح **Project Settings** → **API** واحتفظ بالـ 3 قيم دي:
   - `Project URL` → هتتحط في `SUPABASE_URL`
   - `anon public` key → هتتحط في `SUPABASE_ANON_KEY`
   - `service_role` key → هتتحط في `SUPABASE_SERVICE_ROLE_KEY` *(سري جدًا — لا تضعه في الكود أبدًا!)*

> **مهم للأمان:** في **Project Settings** → **API** تأكد إن الـ **Realtime** مفعّل (يكون مفعّلًا تلقائيًا في Supabase).

---

## الخطوة 2: رفع المشروع على Vercel

1. ارفع محتويات مجلد `majlis-chat-vercel` على مستودع **GitHub** (أو عبر Vercel CLI: `npx vercel`).
2. ادخل على [vercel.com](https://vercel.com) → **Add New…** → **Project** → اختار المستودع.
3. في إعدادات الـ Project:
   - **Framework Preset:** `Other`
   - **Output Directory:** `public` *(مضبوطة تلقائيًا داخل `vercel.json`)*
4. في قسم **Environment Variables** أضف المتغيرات التالية:

| المتغير | القيمة |
| --- | --- |
| `SUPABASE_URL` | رابط مشروعك من Supabase |
| `SUPABASE_ANON_KEY` | مفتاح `anon public` |
| `SUPABASE_SERVICE_ROLE_KEY` | مفتاح `service_role` (سري) |
| `SESSION_SECRET` | سلسلة عشوائية طويلة (يمكن توليدها بالأمر أدناه) |
| `ENABLE_DEMO_LOGIN` | `false` *(اتركها `false` في الإنتاج للأمان، أو `true` للتجربة فقط)* |

لتوليد `SESSION_SECRET` قوي من التيرمينال:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

5. اضغط **Deploy** — وخلال أقل من دقيقة الموقع هيبقى شغال أونلاين **Real-time 100%** على Vercel!

---

## الخطوة 3: أول دخول وتأمين حساب المدير (مهم جدًا)

بيانات الدخول الافتراضية من `supabase/seed.sql`:
- **المؤسس (كامل صلاحيات الإدارة):** `admin` / `admin123`
- **VIP:** `sara` / `user123`
- **مشرف:** `khaled` / `user123`
- **عضو:** `layla` / `user123`

**بعد أول دخول فورًا:**
1. ادخل على صفحة **حسابي** → قسم **تغيير كلمة المرور** → غيّر كلمة مرور `admin` فورًا لكلمة مرور قوية.
2. من **لوحة الإدارة → المستخدمون**، احظر أو عدّل أو امسح الحسابات التجريبية (`sara`, `khaled`, `layla`) لو مش محتاجها في موقعك الحقيقي.
3. تأكد إن `ENABLE_DEMO_LOGIN` مضبوط على `false` في Vercel.

---

## التشغيل المحلي للتجربة (اختياري)

```bash
npm install
cp .env.example .env
# عدّل .env بقيم Supabase الحقيقية
npm run dev
```

ثم افتح `http://localhost:3000`.

ولتشغيل فحص الكود والأمان والـ API محليًا:
```bash
npm run check
```

---

## تطبيق Android وiPhone عبر Capacitor

التطبيقان يفتحان واجهة الموقع المنشورة على `https://majles-chat.vercel.app` داخل WebView، لذلك يستخدمان نفس الـ API وقاعدة Supabase الحالية دون نسخ البيانات أو وضع مفتاح `service_role` داخل التطبيق. يحتاج التطبيق إلى اتصال بالإنترنت، وأي تحديث تنشره للموقع يظهر داخله مباشرة.

### تجهيز المشروع أول مرة

يتطلب Capacitor 9 إصدار Node.js 24 أو أحدث. بعد تثبيت الاعتماديات:

```bash
npx cap add android
npx cap add ios
```

### فتح وبناء التطبيقات

```bash
npm run mobile:sync
npm run mobile:android
npm run mobile:ios
```

- Android: يلزم Android Studio وAndroid SDK.
- iPhone: يلزم macOS وXcode؛ لا يمكن بناء تطبيق iOS على Linux أو Windows.
- عرّف `appId` في `capacitor.config.json` بمعرّف الحزمة الخاص بك قبل النشر إلى المتاجر. عند تغيير رابط الموقع، عدّل `server.url` ثم نفّذ `npm run mobile:sync` وأعد بناء التطبيق.
