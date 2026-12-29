const crypto = require('node:crypto');
const { getSupabase, isSupabaseConfigured } = require('./supabase');

const DEVICE_COOKIE_NAME = 'majlis_did';
const DEVICE_COOKIE_TTL_SEC = 60 * 60 * 24 * 365; // 1 year
const BANS_CACHE_TTL_MS = 10 * 1000;

let bannedDevicesCache = null; // { fetchedAt: number, rows: Array } | null

const ARABIC_COUNTRIES = {
  EG: 'مصر',
  SA: 'السعودية',
  AE: 'الإمارات',
  KW: 'الكويت',
  QA: 'قطر',
  BH: 'البحرين',
  OM: 'عُمان',
  JO: 'الأردن',
  LB: 'لبنان',
  SY: 'سوريا',
  IQ: 'العراق',
  PS: 'فلسطين',
  YE: 'اليمن',
  LY: 'ليبيا',
  TN: 'تونس',
  DZ: 'الجزائر',
  MA: 'المغرب',
  SD: 'السودان',
  US: 'الولايات المتحدة',
  GB: 'المملكة المتحدة',
  DE: 'ألمانيا',
  FR: 'فرنسا',
  IT: 'إيطاليا',
  ES: 'إسبانيا',
  NL: 'هولندا',
  TR: 'تركيا',
  CA: 'كندا',
  SE: 'السويد',
  CH: 'سويسرا',
  RU: 'روسيا',
  IN: 'الهند',
  PK: 'باكستان'
};

let regionDisplayNames = null;
try {
  regionDisplayNames = new Intl.DisplayNames(['ar'], { type: 'region' });
} catch {}

// Throttle passive device touch updates so hot API routes stay fast
const TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const recentTouchCache = new Map(); // `${userId}:${deviceKey}` -> timestampMs

function safeDecodeHeader(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  try {
    return decodeURIComponent(s).trim();
  } catch {
    return s;
  }
}

function getCountryLabel(code) {
  const cc = String(code || '').trim().toUpperCase();
  if (!cc || cc === 'XX' || cc === 'T1') return '';
  if (ARABIC_COUNTRIES[cc]) return ARABIC_COUNTRIES[cc];
  if (regionDisplayNames) {
    try {
      const name = regionDisplayNames.of(cc);
      if (name && name !== cc) return name;
    } catch {}
  }
  return cc;
}

function isPrivateIp(ip) {
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  const m = ip.match(/^172\.(\d{1,3})\./);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd|fe80):/i.test(ip)) return true;
  return false;
}

function extractClientIp(req) {
  if (!req) return '';
  const xff = req.headers?.['x-forwarded-for'];
  let ip = '';
  if (typeof xff === 'string' && xff.trim()) {
    ip = xff.split(',')[0].trim();
  } else if (Array.isArray(xff) && xff.length > 0) {
    ip = String(xff[0]).split(',')[0].trim();
  } else {
    ip = String(
      req.headers?.['cf-connecting-ip'] ||
      req.headers?.['x-real-ip'] ||
      req.ip ||
      req.socket?.remoteAddress ||
      ''
    ).trim();
  }
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip.slice(0, 64);
}

function extractGeoLocation(req) {
  const ip = extractClientIp(req);
  const headers = req?.headers || {};

  const rawCity = safeDecodeHeader(headers['x-vercel-ip-city'] || headers['cf-ipcity']);
  const rawRegion = safeDecodeHeader(headers['x-vercel-ip-country-region'] || headers['cf-region']);
  const rawCountry = String(headers['x-vercel-ip-country'] || headers['cf-ipcountry'] || '').trim().toUpperCase();
  const countryCode = rawCountry && /^[A-Z]{2}$/.test(rawCountry) && rawCountry !== 'XX' ? rawCountry : '';
  const countryName = getCountryLabel(countryCode);

  if (rawCity && countryName) {
    return { ip, countryCode, location: `${rawCity}، ${countryName}`.slice(0, 120) };
  }
  if (rawCity && rawRegion) {
    return { ip, countryCode, location: `${rawCity}، ${rawRegion}`.slice(0, 120) };
  }
  if (countryName) {
    return { ip, countryCode, location: countryName.slice(0, 120) };
  }
  if (isPrivateIp(ip)) {
    return { ip, countryCode: '', location: 'شبكة محلية (Local)' };
  }
  if (ip) {
    return { ip, countryCode: '', location: `غير محدد (${ip})`.slice(0, 120) };
  }
  return { ip: '', countryCode: '', location: 'غير معروف' };
}

function parseUserAgent(uaRaw, clientHintModel = '') {
  const ua = String(uaRaw || '');
  const model = safeDecodeHeader(clientHintModel).replace(/["']/g, '').trim().slice(0, 40);

  let os = 'غير معروف';
  let deviceType = 'desktop';

  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile/i.test(ua))) {
    const v = ua.match(/OS (\d+[_.]\d+)/i);
    os = v ? `iPadOS ${v[1].replace('_', '.')}` : 'iPadOS';
    deviceType = 'tablet';
  } else if (/iPhone|iPod/i.test(ua)) {
    const v = ua.match(/OS (\d+[_.]\d+)/i);
    os = v ? `iOS ${v[1].replace('_', '.')}` : 'iOS';
    deviceType = 'mobile';
  } else if (/Android/i.test(ua)) {
    const v = ua.match(/Android (\d+(?:\.\d+)?)/i);
    os = v ? `Android ${v[1]}` : 'Android';
    deviceType = /Mobile/i.test(ua) ? 'mobile' : 'tablet';
  } else if (/Windows NT 10\.0/i.test(ua)) {
    os = 'Windows 10/11';
  } else if (/Windows NT 6\.3/i.test(ua)) {
    os = 'Windows 8.1';
  } else if (/Windows NT 6\.1/i.test(ua)) {
    os = 'Windows 7';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    const v = ua.match(/Mac OS X (\d+[_.]\d+)/i);
    os = v ? `macOS ${v[1].replace('_', '.')}` : 'macOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  } else if (!ua) {
    deviceType = 'unknown';
  }

  let browser = 'متصفح غير معروف';
  if (/EdgA?|Edge\//i.test(ua)) {
    browser = 'Edge';
  } else if (/OPR\/|Opera/i.test(ua)) {
    browser = 'Opera';
  } else if (/SamsungBrowser/i.test(ua)) {
    browser = 'Samsung Internet';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    browser = 'Firefox';
  } else if (/CriOS|Chrome/i.test(ua) && !/Chromium/i.test(ua)) {
    browser = 'Chrome';
  } else if (/Safari/i.test(ua) && !/Chrome|CriOS/i.test(ua)) {
    browser = 'Safari';
  } else if (/MSIE|Trident/i.test(ua)) {
    browser = 'Internet Explorer';
  }

  let labelPrefix = 'كمبيوتر';
  if (deviceType === 'mobile') {
    labelPrefix = os.startsWith('iOS') ? 'آيفون' : model ? `هاتف ${model}` : 'هاتف';
  } else if (deviceType === 'tablet') {
    labelPrefix = os.startsWith('iPadOS') ? 'آيباد' : 'تابلت';
  } else if (os.startsWith('macOS')) {
    labelPrefix = 'ماك';
  } else if (deviceType === 'unknown') {
    labelPrefix = 'جهاز';
  }

  const parts = [];
  if (labelPrefix && os !== 'غير معروف') {
    parts.push(`${labelPrefix} (${os})`);
  } else if (os !== 'غير معروف') {
    parts.push(os);
  } else {
    parts.push(labelPrefix);
  }
  if (browser !== 'متصفح غير معروف') parts.push(browser);

  const deviceName = parts.join(' • ').slice(0, 100) || 'جهاز غير معروف';
  return { deviceName, deviceType, os, browser };
}

function sanitizeDeviceId(raw) {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9_-]{8,64}$/.test(s)) return s;
  return '';
}

function sanitizeFingerprintHash(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/^fp_[a-f0-9]{16,64}$/.test(s)) return s;
  return '';
}

function parseCookieHeaderValue(cookieHeader, targetName) {
  if (!cookieHeader) return '';
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== targetName) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return part.slice(idx + 1).trim();
    }
  }
  return '';
}

function getCookieDeviceKey(req) {
  const raw = parseCookieHeaderValue(req?.headers?.cookie || '', DEVICE_COOKIE_NAME);
  if (!raw) return '';
  if (raw.startsWith('did_')) {
    const id = sanitizeDeviceId(raw.slice(4));
    return id ? `did_${id}` : '';
  }
  const id = sanitizeDeviceId(raw);
  return id ? `did_${id}` : '';
}

function setDeviceCookie(res, deviceKey, req) {
  if (!res || !deviceKey || !String(deviceKey).startsWith('did_')) return;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  const secure = Boolean(req?.secure || proto.includes('https') || process.env.VERCEL) ? '; Secure' : '';
  const cookieStr = `${DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceKey)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_COOKIE_TTL_SEC}${secure}`;
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(prev)) {
    if (!prev.some(c => String(c).startsWith(`${DEVICE_COOKIE_NAME}=`))) {
      res.setHeader('Set-Cookie', [...prev, cookieStr]);
    }
  } else {
    if (!String(prev).startsWith(`${DEVICE_COOKIE_NAME}=`)) {
      res.setHeader('Set-Cookie', [String(prev), cookieStr]);
    }
  }
}

function getDeviceInfo(req) {
  const ua = req?.headers?.['user-agent'] || '';
  const model = req?.headers?.['sec-ch-ua-model'] || '';
  const parsed = parseUserAgent(ua, model);
  const geo = extractGeoLocation(req);

  const explicitId = sanitizeDeviceId(req?.headers?.['x-device-id'] || req?.body?.device_id);
  const cookieDeviceKey = getCookieDeviceKey(req);
  const fingerprintHash = sanitizeFingerprintHash(req?.headers?.['x-device-fp'] || req?.body?.device_fp);

  let deviceKey = '';
  if (explicitId) {
    deviceKey = `did_${explicitId}`;
  } else if (cookieDeviceKey) {
    deviceKey = cookieDeviceKey;
  } else {
    const lang = String(req?.headers?.['accept-language'] || '').slice(0, 32);
    const ipBucket = geo.ip.includes('.') ? geo.ip.split('.').slice(0, 3).join('.') : geo.ip.slice(0, 24);
    const raw = `${parsed.deviceType}|${parsed.os}|${parsed.browser}|${lang}|${ipBucket}`;
    deviceKey = `fp_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
  }

  return {
    deviceKey,
    cookieDeviceKey,
    fingerprintHash,
    deviceName: parsed.deviceName,
    deviceType: parsed.deviceType,
    os: parsed.os,
    browser: parsed.browser,
    ipAddress: geo.ip,
    location: geo.location,
    countryCode: geo.countryCode
  };
}

function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('user_devices');
}

function isMissingBannedTableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('banned_devices');
}

function isMissingFingerprintColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('fingerprint_hash');
}

function invalidateBannedDevicesCache() {
  bannedDevicesCache = null;
}

function isDeviceBanRowActive(row, nowMs = Date.now()) {
  if (!row || !row.is_active) return false;
  if (!row.banned_until) return true;
  const untilMs = new Date(row.banned_until).getTime();
  if (Number.isNaN(untilMs)) return true;
  return untilMs > nowMs;
}

function formatDeviceBanError(ban) {
  const reason = ban?.reason || 'مخالفة قوانين المجلس';
  if (ban?.banned_until) {
    const d = new Date(ban.banned_until);
    if (!Number.isNaN(d.getTime())) {
      const until = d.toLocaleString('ar-EG', {
        timeZone: 'Africa/Cairo',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      return `تم حظر هذا الجهاز من دخول الموقع مؤقتاً حتى ${until} — السبب: ${reason}`;
    }
  }
  return `تم حظر هذا الجهاز نهائياً من دخول الموقع: ${reason}`;
}

function formatBannedDevice(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    device_key: row.device_key || null,
    fingerprint_hash: row.fingerprint_hash || null,
    ip_address: row.ip_address || '',
    device_name: row.device_name || 'جهاز محظور',
    reason: row.reason || 'تم حظر هذا الجهاز من دخول الموقع',
    banned_user_id: row.banned_user_id ? Number(row.banned_user_id) : null,
    banned_by: row.banned_by ? Number(row.banned_by) : null,
    banned_until: row.banned_until || null,
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function loadActiveBannedDevices() {
  const nowMs = Date.now();
  if (bannedDevicesCache && nowMs - bannedDevicesCache.fetchedAt < BANS_CACHE_TTL_MS) {
    return bannedDevicesCache.rows;
  }
  if (!isSupabaseConfigured()) return [];
  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('banned_devices')
      .select('id, device_key, fingerprint_hash, ip_address, device_name, reason, banned_user_id, banned_by, banned_until, is_active, created_at, updated_at')
      .eq('is_active', true)
      .order('id', { ascending: false })
      .limit(1000);
    if (error) {
      if (!isMissingBannedTableError(error)) {
        console.warn('[devices] loadActiveBannedDevices failed:', error.message);
      }
      return [];
    }
    const rows = data || [];
    bannedDevicesCache = { fetchedAt: nowMs, rows };
    return rows;
  } catch (err) {
    console.warn('[devices] loadActiveBannedDevices error:', err?.message || err);
    return [];
  }
}

async function checkDeviceBan(req) {
  if (!isSupabaseConfigured()) return null;
  const info = getDeviceInfo(req);
  const rows = await loadActiveBannedDevices();
  if (!rows.length) return null;

  const nowMs = Date.now();
  const keysToCheck = new Set();
  if (info.deviceKey) keysToCheck.add(info.deviceKey);
  if (info.cookieDeviceKey) keysToCheck.add(info.cookieDeviceKey);
  const fp = info.fingerprintHash || '';

  const expiredIds = [];
  let matched = null;

  for (const row of rows) {
    if (!isDeviceBanRowActive(row, nowMs)) {
      expiredIds.push(row.id);
      continue;
    }
    const keyMatch = row.device_key && keysToCheck.has(row.device_key);
    const fpMatch = fp && row.fingerprint_hash && row.fingerprint_hash.toLowerCase() === fp;
    if (keyMatch || fpMatch) {
      matched = row;
      break;
    }
  }

  // Opportunistically clean up expired temporary device bans
  if (expiredIds.length > 0) {
    invalidateBannedDevicesCache();
    try {
      await getSupabase()
        .from('banned_devices')
        .update({ is_active: false, updated_at: new Date(nowMs).toISOString() })
        .in('id', expiredIds);
    } catch {}
  }

  return matched ? formatBannedDevice(matched) : null;
}

async function banDeviceRecord({
  deviceKey = null,
  fingerprintHash = null,
  ipAddress = null,
  deviceName = 'جهاز محظور',
  reason = 'تم حظر هذا الجهاز من دخول الموقع',
  bannedUserId = null,
  bannedBy = null,
  bannedUntil = null
}) {
  const cleanKey = deviceKey ? String(deviceKey).trim().slice(0, 128) : null;
  const cleanFp = sanitizeFingerprintHash(fingerprintHash) || null;
  if (!cleanKey && !cleanFp) return null;

  const sb = getSupabase();
  const nowIso = new Date().toISOString();
  const cleanReason = String(reason || 'تم حظر هذا الجهاز من دخول الموقع').trim().slice(0, 200);
  const cleanName = String(deviceName || 'جهاز محظور').trim().slice(0, 100);

  // Check if an active ban already exists for the same device_key or fingerprint_hash
  const filters = [];
  if (cleanKey) filters.push(`device_key.eq.${cleanKey}`);
  if (cleanFp) filters.push(`fingerprint_hash.eq.${cleanFp}`);

  const { data: existingList, error: selErr } = await sb
    .from('banned_devices')
    .select('*')
    .eq('is_active', true)
    .or(filters.join(','))
    .limit(5);

  if (selErr) {
    if (isMissingBannedTableError(selErr)) {
      const e = new Error('يجب تشغيل ملف الترحيل supabase/migrations/20261225_banned_devices.sql أولاً لتفعيل حظر بصمة الجهاز');
      e.status = 503;
      throw e;
    }
    throw selErr;
  }

  let savedRow = null;
  if (existingList && existingList.length > 0) {
    const primary = existingList[0];
    const { data: updated, error: updErr } = await sb
      .from('banned_devices')
      .update({
        device_key: cleanKey || primary.device_key,
        fingerprint_hash: cleanFp || primary.fingerprint_hash,
        ip_address: ipAddress || primary.ip_address,
        device_name: cleanName || primary.device_name,
        reason: cleanReason,
        banned_user_id: bannedUserId || primary.banned_user_id,
        banned_by: bannedBy || primary.banned_by,
        banned_until: bannedUntil || null,
        is_active: true,
        updated_at: nowIso
      })
      .eq('id', primary.id)
      .select('*')
      .single();
    if (updErr) throw updErr;
    savedRow = updated;
  } else {
    const { data: inserted, error: insErr } = await sb
      .from('banned_devices')
      .insert({
        device_key: cleanKey,
        fingerprint_hash: cleanFp,
        ip_address: ipAddress || '',
        device_name: cleanName,
        reason: cleanReason,
        banned_user_id: bannedUserId || null,
        banned_by: bannedBy || null,
        banned_until: bannedUntil || null,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso
      })
      .select('*')
      .single();
    if (insErr) throw insErr;
    savedRow = inserted;
  }

  // Mark all matching rows across user_devices as revoked too (so multi-account users on this device get flagged)
  try {
    const revokeOr = [];
    if (cleanKey) revokeOr.push(`device_key.eq.${cleanKey}`);
    if (cleanFp) revokeOr.push(`fingerprint_hash.eq.${cleanFp}`);
    if (revokeOr.length > 0) {
      await sb.from('user_devices').update({ is_revoked: true }).or(revokeOr.join(','));
    }
  } catch {}

  invalidateBannedDevicesCache();
  return formatBannedDevice(savedRow);
}

async function banAllUserDevices(userId, { reason, bannedBy, bannedUntil = null }) {
  const sb = getSupabase();
  let devices = [];
  const { data, error } = await sb
    .from('user_devices')
    .select('id, user_id, device_key, fingerprint_hash, ip_address, device_name')
    .eq('user_id', Number(userId));

  if (error) {
    if (isMissingFingerprintColumnError(error)) {
      const retry = await sb
        .from('user_devices')
        .select('id, user_id, device_key, ip_address, device_name')
        .eq('user_id', Number(userId));
      if (!retry.error) devices = retry.data || [];
    } else if (!isMissingTableError(error)) {
      console.warn('[devices] banAllUserDevices select failed:', error.message);
    }
  } else {
    devices = data || [];
  }

  const banned = [];
  const skippedMigration = [];
  for (const d of devices) {
    try {
      const row = await banDeviceRecord({
        deviceKey: d.device_key,
        fingerprintHash: d.fingerprint_hash || null,
        ipAddress: d.ip_address || '',
        deviceName: d.device_name || 'جهاز محظور',
        reason,
        bannedUserId: Number(userId),
        bannedBy,
        bannedUntil
      });
      if (row) banned.push(row);
    } catch (err) {
      if (err?.status === 503) {
        skippedMigration.push(true);
        break;
      }
      console.warn('[devices] banDeviceRecord failed:', err?.message || err);
    }
  }

  return { banned, migrationRequired: skippedMigration.length > 0 };
}

async function unbanUserDevices(userId) {
  const sb = getSupabase();
  const { error } = await sb
    .from('banned_devices')
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('banned_user_id', Number(userId))
    .eq('is_active', true);
  if (error && !isMissingBannedTableError(error)) {
    throw error;
  }
  invalidateBannedDevicesCache();
}

async function recordUserDevice(req, userId, { isLogin = false } = {}) {
  if (!userId || !isSupabaseConfigured()) return null;
  const info = getDeviceInfo(req);
  const cacheKey = `${userId}:${info.deviceKey}:${info.fingerprintHash || ''}`;
  const nowMs = Date.now();

  if (!isLogin) {
    const lastTouched = recentTouchCache.get(cacheKey) || 0;
    if (nowMs - lastTouched < TOUCH_THROTTLE_MS) {
      return { deviceKey: info.deviceKey, fingerprintHash: info.fingerprintHash || null, skipped: true };
    }
  }
  recentTouchCache.set(cacheKey, nowMs);

  // Prevent unbounded Map growth in long-lived server processes
  if (recentTouchCache.size > 5000) {
    const cutoff = nowMs - TOUCH_THROTTLE_MS;
    for (const [k, ts] of recentTouchCache.entries()) {
      if (ts < cutoff) recentTouchCache.delete(k);
    }
  }

  try {
    const sb = getSupabase();
    let existing = null;
    let selErr = null;
    let supportsFp = true;

    const firstTry = await sb
      .from('user_devices')
      .select('id, login_count, is_trusted, is_revoked, fingerprint_hash')
      .eq('user_id', Number(userId))
      .eq('device_key', info.deviceKey)
      .maybeSingle();

    if (firstTry.error && isMissingFingerprintColumnError(firstTry.error)) {
      supportsFp = false;
      const fallbackTry = await sb
        .from('user_devices')
        .select('id, login_count, is_trusted, is_revoked')
        .eq('user_id', Number(userId))
        .eq('device_key', info.deviceKey)
        .maybeSingle();
      existing = fallbackTry.data;
      selErr = fallbackTry.error;
    } else {
      existing = firstTry.data;
      selErr = firstTry.error;
    }

    if (selErr) {
      if (!isMissingTableError(selErr)) {
        console.warn('[devices] select failed:', selErr.message);
      }
      return null;
    }

    const nowIso = new Date(nowMs).toISOString();
    if (existing) {
      const updatePayload = {
        device_name: info.deviceName,
        device_type: info.deviceType,
        os: info.os,
        browser: info.browser,
        ip_address: info.ipAddress,
        location: info.location,
        country_code: info.countryCode,
        last_seen: nowIso
      };
      if (supportsFp && info.fingerprintHash) {
        updatePayload.fingerprint_hash = info.fingerprintHash;
      }
      if (isLogin) {
        updatePayload.login_count = (Number(existing.login_count) || 1) + 1;
        updatePayload.is_revoked = false;
      }
      const { error: updErr } = await sb
        .from('user_devices')
        .update(updatePayload)
        .eq('id', existing.id);
      if (updErr && !isMissingTableError(updErr)) {
        console.warn('[devices] update failed:', updErr.message);
      }
      return {
        id: Number(existing.id),
        deviceKey: info.deviceKey,
        fingerprintHash: info.fingerprintHash || existing.fingerprint_hash || null,
        isTrusted: Boolean(existing.is_trusted),
        isRevoked: isLogin ? false : Boolean(existing.is_revoked)
      };
    }

    const insertPayload = {
      user_id: Number(userId),
      device_key: info.deviceKey,
      device_name: info.deviceName,
      device_type: info.deviceType,
      os: info.os,
      browser: info.browser,
      ip_address: info.ipAddress,
      location: info.location,
      country_code: info.countryCode,
      is_trusted: false,
      is_revoked: false,
      login_count: 1,
      first_seen: nowIso,
      last_seen: nowIso
    };
    if (supportsFp && info.fingerprintHash) {
      insertPayload.fingerprint_hash = info.fingerprintHash;
    }

    const { data: inserted, error: insErr } = await sb
      .from('user_devices')
      .insert(insertPayload)
      .select('id, is_trusted, is_revoked')
      .single();

    if (insErr) {
      if (!isMissingTableError(insErr)) {
        console.warn('[devices] insert failed:', insErr.message);
      }
      return null;
    }

    return {
      id: Number(inserted.id),
      deviceKey: info.deviceKey,
      fingerprintHash: info.fingerprintHash || null,
      isTrusted: Boolean(inserted.is_trusted),
      isRevoked: Boolean(inserted.is_revoked)
    };
  } catch (err) {
    console.warn('[devices] record error:', err?.message || err);
    return null;
  }
}

function formatDevice(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    device_key: row.device_key,
    fingerprint_hash: row.fingerprint_hash || null,
    device_name: row.device_name || 'جهاز غير معروف',
    device_type: row.device_type || 'desktop',
    browser: row.browser || '',
    os: row.os || '',
    ip_address: row.ip_address || '',
    location: row.location || 'غير معروف',
    country_code: row.country_code || '',
    is_trusted: Boolean(row.is_trusted),
    trusted_by: row.trusted_by ? Number(row.trusted_by) : null,
    trusted_at: row.trusted_at || null,
    is_revoked: Boolean(row.is_revoked),
    login_count: Number(row.login_count) || 1,
    first_seen: row.first_seen,
    last_seen: row.last_seen
  };
}

module.exports = {
  DEVICE_COOKIE_NAME,
  extractClientIp,
  extractGeoLocation,
  parseUserAgent,
  sanitizeDeviceId,
  sanitizeFingerprintHash,
  setDeviceCookie,
  getCookieDeviceKey,
  getDeviceInfo,
  recordUserDevice,
  checkDeviceBan,
  banDeviceRecord,
  banAllUserDevices,
  unbanUserDevices,
  invalidateBannedDevicesCache,
  isDeviceBanRowActive,
  formatDeviceBanError,
  formatDevice,
  formatBannedDevice,
  isMissingTableError,
  isMissingBannedTableError,
  isMissingFingerprintColumnError
};
