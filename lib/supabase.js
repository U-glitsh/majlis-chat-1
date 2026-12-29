const { createClient } = require('@supabase/supabase-js');

let cachedClient = null;
let cachedConfigKey = '';

function getSupabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, anonKey, serviceRoleKey };
}

function isSupabaseConfigured() {
  const { url, serviceRoleKey } = getSupabaseConfig();
  return Boolean(url && serviceRoleKey);
}

function getSupabase() {
  const { url, serviceRoleKey } = getSupabaseConfig();
  if (!url || !serviceRoleKey) {
    const err = new Error('قاعدة البيانات غير مهيأة بعد — تأكد من إضافة SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY في متغيرات البيئة على Vercel.');
    err.status = 503;
    throw err;
  }
  const key = `${url}:${serviceRoleKey.slice(-12)}`;
  if (!cachedClient || cachedConfigKey !== key) {
    cachedClient = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      global: {
        headers: { 'x-application-name': 'majlis-chat-vercel' }
      }
    });
    cachedConfigKey = key;
  }
  return cachedClient;
}

module.exports = {
  getSupabaseConfig,
  isSupabaseConfigured,
  getSupabase
};
