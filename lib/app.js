const express = require('express');
const db = require('./db');
const { isSupabaseConfigured, getSupabaseConfig } = require('./supabase');
const { createAuthMiddleware } = require('./auth');
const { createAuthRouter } = require('./routes/auth');
const { createChatRouter } = require('./routes/chat');
const { createEconomyRouter } = require('./routes/economy');
const { createStoreRouter } = require('./routes/store');
const { createAdminRouter } = require('./routes/admin');
const { createFriendsRouter } = require('./routes/friends');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  const { attachUser } = createAuthMiddleware(db);

  const jsonDefault = express.json({ limit: '1mb' });
  const jsonUpload = express.json({ limit: '3mb' });
  app.use((req, res, next) => {
    if (
      (req.path === '/api/store/coin-purchase' || req.path === '/api/auth/profile/media') &&
      req.method === 'POST'
    ) {
      return jsonUpload(req, res, next);
    }
    return jsonDefault(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    const cfg = getSupabaseConfig();
    res.json({
      ok: true,
      platform: 'vercel-supabase',
      configured: isSupabaseConfigured(),
      realtime_configured: Boolean(cfg.url && cfg.anonKey),
      time: new Date().toISOString()
    });
  });

  app.use(attachUser);

  const { clearSessionCookie } = require('./auth');
  const { formatDeviceBanError } = require('./devices');
  const DEVICE_BAN_EXEMPT = new Set(['/api/health', '/api/auth/me', '/api/auth/config', '/api/auth/logout']);
  app.use((req, res, next) => {
    if (req.deviceBan && req.path.startsWith('/api/') && !DEVICE_BAN_EXEMPT.has(req.path)) {
      clearSessionCookie(res, req);
      return res.status(403).json({
        error: formatDeviceBanError(req.deviceBan),
        code: 'DEVICE_BANNED',
        banned_until: req.deviceBan.banned_until || null
      });
    }
    return next();
  });

  app.use('/api/auth', createAuthRouter());
  app.use('/api/friends', createFriendsRouter());
  app.use('/api', createChatRouter());
  app.use('/api/wallet', createEconomyRouter());
  app.use('/api/store', createStoreRouter());
  app.use('/api/admin', createAdminRouter());

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'المسار غير موجود' });
  });

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    console.error('[api]', err?.message || err);
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    res.status(status).json({ error: err?.message || 'حدث خطأ غير متوقع في الخادم' });
  });

  return app;
}

module.exports = { createApp };
