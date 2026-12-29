# مجلس (Majlis Chat) — نسخة Vercel + Supabase Real-time

منصة دردشة عربية فورية (RTL) مربوطة بالكامل بقاعدة بيانات **Supabase PostgreSQL** وتحديث لحظي **Supabase Realtime** وجاهزة للنشر المباشر على **Vercel**.

راجع ملف [DEPLOY_AR.md](./DEPLOY_AR.md) لخطوات التجهيز والرفع الكاملة خطوة بخطوة.

## المعمارية
- `supabase/schema.sql` — 11 جدولًا، حماية RLS كاملة، و8 دوال معاملات ذرية (`SECURITY DEFINER`) مقفولة على `service_role`.
- `supabase/seed.sql` — إعدادات الموقع (16)، عناصر المتجر (31) بما فيها 8 ثيمات، 5 غرف، وحسابات ابتدائية بتشفير `scrypt`.
- `api/index.js` — نقطة دخول Vercel Serverless (Express app).
- `lib/` — طبقة الاتصال بـ Supabase، المصادقة الآمنة، البث اللحظي، وكل مسارات الـ API (`/api/auth`, `/api/rooms`, `/api/dm`, `/api/messages`, `/api/wallet`, `/api/store`, `/api/admin`).
- `public/` — الواجهة العربية الكاملة مع عميل `@supabase/supabase-js` مدمج محليًا في `public/vendor/supabase.js` بدون أي build step.
- `vercel.json` — إعدادات النشر، التوجيه، وهيدرز الأمان.

## أوامر سريعة
- `npm run dev` — تشغيل السيرفر محليًا على المنفذ `3000` (بعد نسخ `.env.example` إلى `.env`).
- `npm run check` — فحص شامل للـ syntax، التشفير، سلامة ملفات SQL، واختبارات HTTP للـ API.
.
