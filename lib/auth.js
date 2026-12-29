const crypto = require('node:crypto');

let cachedFallbackSecret = null;

function getSessionSecret() {
  const envSecret = String(process.env.SESSION_SECRET || '').trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    // Derive a deterministic warning-free fallback only if SUPABASE_SERVICE_ROLE_KEY exists
    // so serverless cold starts don't randomly invalidate cookies before the owner adds SESSION_SECRET.
    const srk = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (srk) {
      return crypto.createHash('sha256').update(`majlis-session:${srk}`).digest('hex');
    }
  }
  if (!cachedFallbackSecret) {
    cachedFallbackSecret = crypto.randomBytes(48).toString('hex');
  }
  return cachedFallbackSecret;
}

const COOKIE_NAME = 'majlis_session';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function signToken(payload) {
  const data = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function deriveChannelToken(kind, id) {
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`ch:${kind}:${id}`)
    .digest('base64url')
    .slice(0, 22);
  return `majlis-${kind}-${id}-${sig}`;
}

function getUserChannel(userId) {
  return deriveChannelToken('u', Number(userId));
}

function getDmChannel(threadId) {
  return deriveChannelToken('dm', Number(threadId));
}

function getRoomChannel(roomId) {
  return `majlis-room-${Number(roomId)}`;
}

const GLOBAL_CHANNEL = 'majlis-global';

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    try {
      cookies[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      cookies[key] = part.slice(idx + 1).trim();
    }
  }
  return cookies;
}

function isHttpsRequest(req) {
  if (!req) return Boolean(process.env.VERCEL);
  const proto = String(req.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req.secure || proto.includes('https') || process.env.VERCEL);
}

function setSessionCookie(res, token, req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}${secure}`
  );
}

function clearSessionCookie(res, req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
  );
}

function getTokenFromRequest(req) {
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers?.cookie || '');
  return cookies[COOKIE_NAME] || null;
}

const ROLE_RANK = {
  member: 1,
  vip: 2,
  moderator: 3,
  admin: 4,
  owner: 5
};

function hasRole(user, minRole) {
  if (!user) return false;
  return (ROLE_RANK[user.role] || 0) >= (ROLE_RANK[minRole] || 99);
}

function isDemoLoginEnabled() {
  return String(process.env.ENABLE_DEMO_LOGIN || '').toLowerCase() === 'true';
}

function isBanActive(user) {
  if (!user || !user.is_banned) return false;
  if (!user.banned_until) return true;
  const untilMs = new Date(user.banned_until).getTime();
  if (Number.isNaN(untilMs)) return true;
  return untilMs > Date.now();
}

function formatBanError(user) {
  const reason = user?.ban_reason || 'مخالفة قوانين المجلس';
  if (user?.banned_until) {
    const d = new Date(user.banned_until);
    if (!Number.isNaN(d.getTime())) {
      const until = d.toLocaleString('ar-EG', {
        timeZone: 'Africa/Cairo',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      return `تم حظر حسابك مؤقتاً حتى ${until} — السبب: ${reason}`;
    }
  }
  return `تم حظر حسابك: ${reason}`;
}

function createAuthMiddleware(db) {
  const { checkDeviceBan } = require('./devices');

  async function attachUser(req, _res, next) {
    try {
      req.deviceBan = await checkDeviceBan(req);
      if (req.deviceBan) {
        req.user = null;
        return next();
      }
      const token = getTokenFromRequest(req);
      const payload = verifyToken(token);
      if (!payload || !payload.uid) {
        req.user = null;
        return next();
      }
      const user = await db.getPublicUserById(payload.uid, true);
      if (!user) {
        req.user = null;
        return next();
      }
      if (user.is_banned) {
        if (isBanActive(user)) {
          req.user = null;
          return next();
        }
        // Temporary ban has expired — lift it automatically
        try {
          const { getSupabase } = require('./supabase');
          await getSupabase()
            .from('users')
            .update({ is_banned: false, banned_until: null, ban_reason: '' })
            .eq('id', user.id);
        } catch {}
        user.is_banned = false;
        user.banned_until = null;
        user.ban_reason = '';
      }
      req.user = user;
      return next();
    } catch {
      req.user = null;
      return next();
    }
  }

  function requireAuth(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'يجب تسجيل الدخول للمتابعة' });
    }
    if (isBanActive(req.user)) {
      return res.status(403).json({ error: formatBanError(req.user) });
    }
    next();
  }

  function requireRole(minRole) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'يجب تسجيل الدخول للمتابعة' });
      }
      if (!hasRole(req.user, minRole)) {
        return res.status(403).json({ error: 'ليس لديك الصلاحية الكافية لتنفيذ هذا الإجراء' });
      }
      next();
    };
  }

  return { attachUser, requireAuth, requireRole };
}

module.exports = {
  COOKIE_NAME,
  GLOBAL_CHANNEL,
  ROLE_RANK,
  hasRole,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  getUserChannel,
  getDmChannel,
  getRoomChannel,
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
  getTokenFromRequest,
  isDemoLoginEnabled,
  isBanActive,
  formatBanError,
  createAuthMiddleware
};
