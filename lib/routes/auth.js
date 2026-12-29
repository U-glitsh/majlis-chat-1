const express = require('express');
const db = require('../db');
const { getSupabase, getSupabaseConfig, isSupabaseConfigured } = require('../supabase');
const {
  hashPassword,
  verifyPassword,
  signToken,
  setSessionCookie,
  clearSessionCookie,
  isDemoLoginEnabled,
  isBanActive,
  formatBanError,
  createAuthMiddleware
} = require('../auth');
const {
  GLOBAL_CHANNEL,
  getUserChannel,
  broadcastGlobal,
  broadcastBatch
} = require('../realtime');
const { validateImageDataUrl } = require('../payments');
const {
  recordUserDevice,
  setDeviceCookie,
  getDeviceInfo,
  formatDeviceBanError
} = require('../devices');

const AVATAR_COLORS = ['#14b8a6', '#d99b38', '#38bdf8', '#e07a5f', '#52b788', '#c08457', '#60a5fa'];
const ALLOWED_GENDERS = new Set(['male', 'female']);
const ALLOWED_REL_STATUSES = new Set(['none', 'single', 'in_relationship', 'engaged']);
const REL_PARTNER_TYPES = new Set(['in_relationship', 'engaged']);

function formatRelStatusWord(status, gender) {
  const isFemale = gender === 'female';
  if (status === 'engaged') return isFemale ? 'مخطوبة' : 'مخطوب';
  if (status === 'in_relationship') return isFemale ? 'مرتبطة' : 'مرتبط';
  if (status === 'single') return isFemale ? 'عزباء' : 'أعزب';
  return 'غير محدد';
}

function buildRealtimeClientConfig(userId = null) {
  const { url, anonKey } = getSupabaseConfig();
  return {
    enabled: Boolean(url && anonKey),
    url: url || '',
    anonKey: anonKey || '',
    globalChannel: GLOBAL_CHANNEL,
    userChannel: userId ? getUserChannel(userId) : null
  };
}

function createAuthRouter() {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.get('/config', async (req, res, next) => {
    try {
      if (!isSupabaseConfigured()) {
        return res.json({
          configured: false,
          settings: db.buildPublicSettings(db.DEFAULT_SETTINGS),
          defaultTheme: null,
          freeThemes: [],
          demo_login_enabled: false,
          realtime: buildRealtimeClientConfig(null)
        });
      }
      res.setHeader('Cache-Control', 'no-store');
      const settingsRaw = await db.getSettings({ fresh: true });
      const settings = db.buildPublicSettings(settingsRaw);
      const sb = getSupabase();
      const [defThemeRes, freeThemesRes] = await Promise.all([
        sb.from('store_items').select('*').eq('sku', settings.default_theme_sku).maybeSingle(),
        sb.from('store_items').select('*').eq('category', 'theme').eq('is_active', true).eq('is_free', true).order('sort_order', { ascending: true })
      ]);
      db.throwIfError(defThemeRes.error);
      db.throwIfError(freeThemesRes.error);
      const defaultTheme = db.hydrateItem(defThemeRes.data) || await db.getItemBySku('theme_slate_teal');
      const freeThemes = (freeThemesRes.data || []).map(db.hydrateItem);
      const devInfo = getDeviceInfo(req);
      setDeviceCookie(res, devInfo.deviceKey, req);
      res.json({
        configured: true,
        settings,
        defaultTheme,
        freeThemes,
        demo_login_enabled: isDemoLoginEnabled(),
        device_banned: Boolean(req.deviceBan),
        ban_error: req.deviceBan ? formatDeviceBanError(req.deviceBan) : null,
        banned_until: req.deviceBan?.banned_until || null,
        realtime: buildRealtimeClientConfig(null)
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      if (!isSupabaseConfigured()) {
        return res.json({
          configured: false,
          user: null,
          settings: db.buildPublicSettings(db.DEFAULT_SETTINGS),
          defaultTheme: null,
          demo_login_enabled: false,
          realtime: buildRealtimeClientConfig(null)
        });
      }
      const settingsRaw = await db.getSettings({ fresh: true });
      const settings = db.buildPublicSettings(settingsRaw);
      const defaultTheme = (await db.getItemBySku(settings.default_theme_sku)) || (await db.getItemBySku('theme_slate_teal'));
      if (req.deviceBan) {
        clearSessionCookie(res, req);
        setDeviceCookie(res, getDeviceInfo(req).deviceKey, req);
        return res.json({
          configured: true,
          user: null,
          device_banned: true,
          ban_error: formatDeviceBanError(req.deviceBan),
          banned_until: req.deviceBan.banned_until || null,
          settings,
          defaultTheme,
          demo_login_enabled: isDemoLoginEnabled(),
          realtime: buildRealtimeClientConfig(null)
        });
      }
      if (!req.user) {
        setDeviceCookie(res, getDeviceInfo(req).deviceKey, req);
        return res.json({
          configured: true,
          user: null,
          settings,
          defaultTheme,
          demo_login_enabled: isDemoLoginEnabled(),
          realtime: buildRealtimeClientConfig(null)
        });
      }
      const sb = getSupabase();
      const [{ data: invRows, error }, devInfo] = await Promise.all([
        sb.from('user_inventory').select('item_id').eq('user_id', req.user.id),
        recordUserDevice(req, req.user.id, { isLogin: false })
      ]);
      db.throwIfError(error);

      if (devInfo?.isRevoked) {
        clearSessionCookie(res, req);
        setDeviceCookie(res, devInfo.deviceKey, req);
        return res.json({
          configured: true,
          user: null,
          settings,
          defaultTheme,
          demo_login_enabled: isDemoLoginEnabled(),
          realtime: buildRealtimeClientConfig(null)
        });
      }

      setDeviceCookie(res, devInfo?.deviceKey || getDeviceInfo(req).deviceKey, req);
      const ownedIds = (invRows || []).map(r => Number(r.item_id));
      const today = new Date().toISOString().slice(0, 10);
      const canClaimDaily = req.user.last_daily_claim !== today;

      res.json({
        configured: true,
        user: req.user,
        device_key: devInfo?.deviceKey || null,
        owned_item_ids: ownedIds,
        can_claim_daily: canClaimDaily,
        settings,
        defaultTheme,
        demo_login_enabled: isDemoLoginEnabled(),
        realtime: buildRealtimeClientConfig(req.user.id)
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/register', async (req, res, next) => {
    try {
      if (req.deviceBan) {
        return res.status(403).json({
          error: formatDeviceBanError(req.deviceBan),
          code: 'DEVICE_BANNED',
          banned_until: req.deviceBan.banned_until || null
        });
      }
      const settings = await db.getSettings({ fresh: true });
      if (settings.allow_registration !== '1') {
        return res.status(403).json({ error: 'التسجيل مغلق مؤقتاً من قبل الإدارة' });
      }
      const username = String(req.body.username || '').trim().toLowerCase();
      const displayName = String(req.body.display_name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');

      if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون 3-20 حرفاً إنجليزياً أو أرقام أو _' });
      }
      if (displayName.length < 2 || displayName.length > 32) {
        return res.status(400).json({ error: 'الاسم الظاهر يجب أن يكون بين حرفين و32 حرفاً' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'البريد الإلكتروني غير صالح' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'كلمة المرور يجب أن لا تقل عن 6 أحرف' });
      }

      const sb = getSupabase();
      const [uCheck, eCheck] = await Promise.all([
        sb.from('users').select('id').ilike('username', username).maybeSingle(),
        sb.from('users').select('id').ilike('email', email).maybeSingle()
      ]);
      db.throwIfError(uCheck.error);
      db.throwIfError(eCheck.error);
      if (uCheck.data || eCheck.data) {
        return res.status(409).json({ error: 'اسم المستخدم أو البريد الإلكتروني مسجل مسبقاً' });
      }

      const signupBonus = Number(settings.signup_bonus) || 0;
      const defaultTheme = (await db.getItemBySku(settings.default_theme_sku)) || (await db.getItemBySku('theme_slate_teal'));
      const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

      const { data: userId, error } = await sb.rpc('register_user_atomic', {
        p_username: username,
        p_display_name: displayName,
        p_email: email,
        p_password_hash: hashPassword(password),
        p_avatar_color: avatarColor,
        p_default_theme_id: defaultTheme?.id || null,
        p_signup_bonus: signupBonus
      });
      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'اسم المستخدم أو البريد الإلكتروني مسجل مسبقاً' });
        }
        throw error;
      }

      const [user, publicUser, devInfo] = await Promise.all([
        db.getPublicUserById(userId, true),
        db.getPublicUserById(userId, false),
        recordUserDevice(req, userId, { isLogin: true })
      ]);
      const token = signToken({ uid: user.id, role: user.role, did: devInfo?.deviceKey || null });
      setSessionCookie(res, token, req);
      setDeviceCookie(res, devInfo?.deviceKey || getDeviceInfo(req).deviceKey, req);
      await broadcastGlobal('user:joined', { user: publicUser });

      res.status(201).json({
        user,
        token,
        device_key: devInfo?.deviceKey || null,
        realtime: buildRealtimeClientConfig(user.id)
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      if (req.deviceBan) {
        return res.status(403).json({
          error: formatDeviceBanError(req.deviceBan),
          code: 'DEVICE_BANNED',
          banned_until: req.deviceBan.banned_until || null
        });
      }
      const identifier = String(req.body.identifier || req.body.username || req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      if (!identifier || !password) {
        return res.status(400).json({ error: 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور' });
      }
      const sb = getSupabase();
      const col = identifier.includes('@') ? 'email' : 'username';
      const { data: row, error } = await sb
        .from('users')
        .select('*')
        .ilike(col, identifier)
        .maybeSingle();
      db.throwIfError(error);

      if (!row || !verifyPassword(password, row.password_hash)) {
        return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
      }
      if (row.is_banned) {
        if (isBanActive(row)) {
          return res.status(403).json({ error: formatBanError(row) });
        }
        await sb.from('users').update({ is_banned: false, banned_until: null, ban_reason: '' }).eq('id', row.id);
        row.is_banned = false;
        row.banned_until = null;
        row.ban_reason = '';
      }
      const settings = await db.getSettings({ fresh: true });
      if (settings.maintenance_mode === '1' && !['admin', 'owner'].includes(row.role)) {
        return res.status(503).json({ error: 'الموقع في وضع الصيانة حالياً — الدخول متاح للإدارة فقط' });
      }

      const [, user, devInfo] = await Promise.all([
        sb.from('users').update({ last_seen: new Date().toISOString() }).eq('id', row.id),
        db.formatUser(row, true),
        recordUserDevice(req, row.id, { isLogin: true })
      ]);
      const token = signToken({ uid: user.id, role: user.role, did: devInfo?.deviceKey || null });
      setSessionCookie(res, token, req);
      setDeviceCookie(res, devInfo?.deviceKey || getDeviceInfo(req).deviceKey, req);
      res.json({
        user,
        token,
        device_key: devInfo?.deviceKey || null,
        realtime: buildRealtimeClientConfig(user.id)
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/demo-login', async (req, res, next) => {
    try {
      if (req.deviceBan) {
        return res.status(403).json({
          error: formatDeviceBanError(req.deviceBan),
          code: 'DEVICE_BANNED',
          banned_until: req.deviceBan.banned_until || null
        });
      }
      if (!isDemoLoginEnabled()) {
        return res.status(403).json({ error: 'الدخول التجريبي معطّل في بيئة الإنتاج — سجّل دخولك باسم المستخدم وكلمة المرور.' });
      }
      const username = String(req.body.username || 'admin').trim().toLowerCase();
      if (!['admin', 'sara', 'khaled', 'layla'].includes(username)) {
        return res.status(400).json({ error: 'حساب تجريبي غير متاح' });
      }
      const sb = getSupabase();
      const { data: row, error } = await sb.from('users').select('*').ilike('username', username).maybeSingle();
      db.throwIfError(error);
      if (!row || isBanActive(row)) {
        return res.status(404).json({ error: 'الحساب التجريبي غير متاح حالياً' });
      }
      if (row.is_banned) {
        await sb.from('users').update({ is_banned: false, banned_until: null, ban_reason: '' }).eq('id', row.id);
        row.is_banned = false;
        row.banned_until = null;
        row.ban_reason = '';
      }
      const [, user, devInfo] = await Promise.all([
        sb.from('users').update({ last_seen: new Date().toISOString() }).eq('id', row.id),
        db.formatUser(row, true),
        recordUserDevice(req, row.id, { isLogin: true })
      ]);
      const token = signToken({ uid: user.id, role: user.role, did: devInfo?.deviceKey || null });
      setSessionCookie(res, token, req);
      setDeviceCookie(res, devInfo?.deviceKey || getDeviceInfo(req).deviceKey, req);
      res.json({
        user,
        token,
        device_key: devInfo?.deviceKey || null,
        realtime: buildRealtimeClientConfig(user.id)
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/heartbeat', requireAuth, async (req, res) => {
    try {
      const nowIso = new Date().toISOString();
      const sb = getSupabase();
      const { error } = await sb.from('users').update({ last_seen: nowIso }).eq('id', req.user.id);
      db.throwIfError(error);
      res.json({ ok: true, last_seen: nowIso });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/offline', requireAuth, async (req, res) => {
    try {
      const nowIso = new Date().toISOString();
      const sb = getSupabase();
      await sb.from('users').update({ last_seen: nowIso }).eq('id', req.user.id);
      await broadcastGlobal('presence:offline', {
        user_id: req.user.id,
        last_seen: nowIso,
        force_offline: false
      }).catch(() => {});
      res.json({ ok: true, last_seen: nowIso });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/logout', async (req, res) => {
    try {
      if (req.user?.id && isSupabaseConfigured()) {
        const nowIso = new Date().toISOString();
        const sb = getSupabase();
        await sb.from('users').update({ last_seen: nowIso }).eq('id', req.user.id).catch(() => {});
        await broadcastGlobal('presence:offline', {
          user_id: req.user.id,
          last_seen: nowIso,
          force_offline: true
        }).catch(() => {});
      }
    } catch {}
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  router.patch('/profile', requireAuth, async (req, res, next) => {
    try {
      const displayName = req.body.display_name !== undefined ? String(req.body.display_name).trim() : req.user.display_name;
      const bio = req.body.bio !== undefined ? String(req.body.bio).trim().slice(0, 240) : req.user.bio;
      const avatarColor = req.body.avatar_color !== undefined && /^#[0-9a-fA-F]{6}$/.test(req.body.avatar_color)
        ? req.body.avatar_color
        : req.user.avatar_color;

      let gender = req.user.gender || null;
      if (req.body.gender !== undefined) {
        const rawGender = req.body.gender === null ? '' : String(req.body.gender).trim().toLowerCase();
        if (!rawGender) {
          gender = null;
        } else if (ALLOWED_GENDERS.has(rawGender)) {
          gender = rawGender;
        } else {
          return res.status(400).json({ error: 'قيمة نوع الجنس غير صالحة' });
        }
      }

      let relStatus = req.user.relationship_status || 'none';
      const relStatusProvided = req.body.relationship_status !== undefined;
      if (relStatusProvided) {
        const rawStatus = String(req.body.relationship_status || 'none').trim().toLowerCase();
        if (!ALLOWED_REL_STATUSES.has(rawStatus)) {
          return res.status(400).json({ error: 'الحالة الاجتماعية غير صالحة' });
        }
        relStatus = rawStatus;
      }

      if (displayName.length < 2 || displayName.length > 32) {
        return res.status(400).json({ error: 'الاسم الظاهر يجب أن يكون بين حرفين و32 حرفاً' });
      }

      const sb = getSupabase();
      const prevPartnerId = req.user.relationship_partner_id ? Number(req.user.relationship_partner_id) : null;
      const prevStatus = req.user.relationship_status || 'none';
      const updatePayload = {
        display_name: displayName,
        bio,
        avatar_color: avatarColor,
        gender,
        relationship_status: relStatus
      };

      let partnerAction = null;
      if (prevPartnerId && relStatusProvided && relStatus !== prevStatus) {
        if (!REL_PARTNER_TYPES.has(relStatus)) {
          // User switched to none/single — unlink both sides symmetrically
          updatePayload.relationship_partner_id = null;
          updatePayload.relationship_since = null;
          partnerAction = 'unlinked';
        } else {
          // User switched between in_relationship <-> engaged — sync partner too
          partnerAction = 'status_changed';
        }
      }

      const { error } = await sb
        .from('users')
        .update(updatePayload)
        .eq('id', req.user.id);
      db.throwIfError(error);

      const batch = [];
      if (prevPartnerId && partnerAction === 'unlinked') {
        const { error: pErr } = await sb
          .from('users')
          .update({
            relationship_status: 'none',
            relationship_partner_id: null,
            relationship_since: null
          })
          .eq('id', prevPartnerId)
          .eq('relationship_partner_id', req.user.id);
        db.throwIfError(pErr);
        const partnerPub = await db.getPublicUserById(prevPartnerId, false);
        if (partnerPub) {
          batch.push({ topic: GLOBAL_CHANNEL, event: 'user:updated', payload: partnerPub });
          batch.push({
            topic: getUserChannel(prevPartnerId),
            event: 'relationship:updated',
            payload: {
              action: 'unlinked',
              actor_name: displayName,
              actor_username: req.user.username,
              message: `قام ${displayName} بفك الارتباط`
            }
          });
        }
      } else if (prevPartnerId && partnerAction === 'status_changed') {
        const { error: pErr } = await sb
          .from('users')
          .update({ relationship_status: relStatus })
          .eq('id', prevPartnerId)
          .eq('relationship_partner_id', req.user.id);
        db.throwIfError(pErr);
        const partnerPub = await db.getPublicUserById(prevPartnerId, false);
        if (partnerPub) {
          batch.push({ topic: GLOBAL_CHANNEL, event: 'user:updated', payload: partnerPub });
          const word = formatRelStatusWord(relStatus, partnerPub.gender);
          batch.push({
            topic: getUserChannel(prevPartnerId),
            event: 'relationship:updated',
            payload: {
              action: 'status_changed',
              status_type: relStatus,
              actor_name: displayName,
              actor_username: req.user.username,
              message: `حدّث ${displayName} حالة العلاقة المشتركة إلى «${word}»`
            }
          });
        }
      }

      const [privateUser, publicUser] = await Promise.all([
        db.getPublicUserById(req.user.id, true),
        db.getPublicUserById(req.user.id, false)
      ]);
      batch.push({ topic: GLOBAL_CHANNEL, event: 'user:updated', payload: publicUser });
      await broadcastBatch(batch);
      res.json({ user: privateUser });
    } catch (err) {
      next(err);
    }
  });

  // RELATIONSHIP REQUESTS (Facebook-style mutual linking)
  router.get('/relationship/requests', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const uid = req.user.id;
      const { data: rows, error } = await sb
        .from('relationship_requests')
        .select('id, requester_id, recipient_id, status_type, state, created_at')
        .eq('state', 'pending')
        .or(`requester_id.eq.${uid},recipient_id.eq.${uid}`)
        .order('id', { ascending: false });
      db.throwIfError(error);

      const list = rows || [];
      const userIds = Array.from(new Set(
        list.flatMap(r => [Number(r.requester_id), Number(r.recipient_id)]).filter(Boolean)
      ));
      const userMap = new Map();
      if (userIds.length > 0) {
        const { data: uRows, error: uErr } = await sb
          .from('users')
          .select('id, username, display_name, gender, avatar_color, avatar_updated_at, role')
          .in('id', userIds);
        db.throwIfError(uErr);
        for (const u of uRows || []) {
          userMap.set(Number(u.id), db.toPartnerBrief(u));
        }
      }

      const incoming = [];
      const outgoing = [];
      for (const r of list) {
        const formatted = {
          id: Number(r.id),
          status_type: r.status_type,
          state: r.state,
          created_at: r.created_at,
          requester: userMap.get(Number(r.requester_id)) || null,
          recipient: userMap.get(Number(r.recipient_id)) || null
        };
        if (Number(r.recipient_id) === uid) incoming.push(formatted);
        else outgoing.push(formatted);
      }
      res.json({ incoming, outgoing });
    } catch (err) {
      next(err);
    }
  });

  router.post('/relationship/request', requireAuth, async (req, res, next) => {
    try {
      const partnerId = Number(req.body?.partner_id);
      const statusType = String(req.body?.status_type || '').trim().toLowerCase();
      if (!Number.isInteger(partnerId) || partnerId <= 0) {
        return res.status(400).json({ error: 'اختر عضواً صالحاً لإرسال الطلب' });
      }
      if (partnerId === req.user.id) {
        return res.status(400).json({ error: 'لا يمكنك إرسال طلب علاقة لنفسك' });
      }
      if (!REL_PARTNER_TYPES.has(statusType)) {
        return res.status(400).json({ error: 'نوع العلاقة يجب أن يكون مرتبط أو مخطوب' });
      }
      if (req.user.relationship_partner_id) {
        return res.status(400).json({ error: 'لديك علاقة مرتبطة حالياً — قم بفك الارتباط أولاً لإرسال طلب جديد' });
      }

      const sb = getSupabase();
      const { data: partnerRow, error: pErr } = await sb
        .from('users')
        .select('id, username, display_name, gender, is_banned, relationship_status, relationship_partner_id')
        .eq('id', partnerId)
        .maybeSingle();
      db.throwIfError(pErr);
      if (!partnerRow || partnerRow.is_banned) {
        return res.status(404).json({ error: 'هذا العضو غير متاح حالياً' });
      }
      if (partnerRow.relationship_partner_id && REL_PARTNER_TYPES.has(partnerRow.relationship_status)) {
        const { data: otherCheck } = await sb
          .from('users')
          .select('relationship_partner_id, relationship_status')
          .eq('id', Number(partnerRow.relationship_partner_id))
          .maybeSingle();
        if (
          otherCheck &&
          Number(otherCheck.relationship_partner_id) === partnerId &&
          otherCheck.relationship_status === partnerRow.relationship_status
        ) {
          return res.status(409).json({ error: 'هذا العضو مرتبط بحساب آخر حالياً' });
        }
      }

      // Check if partner already sent a pending request to the requester
      const { data: existingBetween, error: eErr } = await sb
        .from('relationship_requests')
        .select('id, requester_id, recipient_id, status_type')
        .eq('state', 'pending')
        .or(`and(requester_id.eq.${req.user.id},recipient_id.eq.${partnerId}),and(requester_id.eq.${partnerId},recipient_id.eq.${req.user.id})`)
        .maybeSingle();
      db.throwIfError(eErr);

      if (existingBetween) {
        if (Number(existingBetween.requester_id) === partnerId) {
          return res.status(409).json({ error: 'لديك بالفعل طلب علاقة وارد من هذا العضو — اقبله من قسم الطلبات الواردة' });
        }
        return res.status(409).json({ error: 'لقد أرسلت طلباً بالفعل لهذا العضو وهو قيد الانتظار' });
      }

      const nowIso = new Date().toISOString();
      // Cancel any previous outgoing pending request from this user so only one is active
      await sb
        .from('relationship_requests')
        .update({ state: 'cancelled', updated_at: nowIso })
        .eq('requester_id', req.user.id)
        .eq('state', 'pending');

      const { data: created, error: insErr } = await sb
        .from('relationship_requests')
        .insert({
          requester_id: req.user.id,
          recipient_id: partnerId,
          status_type: statusType,
          state: 'pending',
          updated_at: nowIso
        })
        .select('id, requester_id, recipient_id, status_type, state, created_at')
        .single();
      db.throwIfError(insErr);

      const word = formatRelStatusWord(statusType, partnerRow.gender);
      const icon = statusType === 'engaged' ? '💍' : '❤️';
      await broadcastBatch([{
        topic: getUserChannel(partnerId),
        event: 'relationship:updated',
        payload: {
          action: 'request_received',
          request_id: Number(created.id),
          status_type: statusType,
          actor_name: req.user.display_name,
          actor_username: req.user.username,
          message: `${icon} أرسل لك ${req.user.display_name} (@${req.user.username}) طلب علاقة (${word})`
        }
      }]);

      res.status(201).json({ ok: true, request: { ...created, id: Number(created.id) } });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'يوجد طلب علاقة معلّق بالفعل بينكما' });
      }
      next(err);
    }
  });

  router.post('/relationship/requests/:id/respond', requireAuth, async (req, res, next) => {
    try {
      const requestId = Number(req.params.id);
      const action = String(req.body?.action || '').trim().toLowerCase();
      if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
      }
      if (action !== 'accept' && action !== 'reject') {
        return res.status(400).json({ error: 'الإجراء يجب أن يكون accept أو reject' });
      }

      const sb = getSupabase();
      const { data: relReq, error: gErr } = await sb
        .from('relationship_requests')
        .select('*')
        .eq('id', requestId)
        .maybeSingle();
      db.throwIfError(gErr);
      if (!relReq || relReq.state !== 'pending' || Number(relReq.recipient_id) !== req.user.id) {
        return res.status(404).json({ error: 'الطلب غير موجود أو تمت معالجته مسبقاً' });
      }

      const requesterId = Number(relReq.requester_id);
      const recipientId = req.user.id;
      const nowIso = new Date().toISOString();

      if (action === 'reject') {
        const { error: updErr } = await sb
          .from('relationship_requests')
          .update({ state: 'rejected', updated_at: nowIso })
          .eq('id', requestId);
        db.throwIfError(updErr);
        await broadcastBatch([{
          topic: getUserChannel(requesterId),
          event: 'relationship:updated',
          payload: {
            action: 'rejected',
            request_id: requestId,
            actor_name: req.user.display_name,
            actor_username: req.user.username,
            message: `اعتذر ${req.user.display_name} عن قبول طلب العلاقة`
          }
        }]);
        return res.json({ ok: true, action: 'rejected', user: await db.getPublicUserById(recipientId, true) });
      }

      // Accept: verify neither user is currently linked mutually
      const [meCheck, otherCheck] = await Promise.all([
        db.getPublicUserById(recipientId, false),
        db.getPublicUserById(requesterId, false)
      ]);
      if (!otherCheck || otherCheck.is_banned) {
        return res.status(404).json({ error: 'العضو المرسل غير متاح حالياً' });
      }
      if (meCheck?.relationship_partner_id) {
        return res.status(400).json({ error: 'لديك علاقة مرتبطة حالياً — قم بفك الارتباط أولاً' });
      }
      if (otherCheck?.relationship_partner_id) {
        return res.status(409).json({ error: 'هذا العضو مرتبط بحساب آخر حالياً' });
      }

      // Link both users symmetrically
      const [u1Res, u2Res, reqRes] = await Promise.all([
        sb.from('users').update({
          relationship_status: relReq.status_type,
          relationship_partner_id: requesterId,
          relationship_since: nowIso
        }).eq('id', recipientId),
        sb.from('users').update({
          relationship_status: relReq.status_type,
          relationship_partner_id: recipientId,
          relationship_since: nowIso
        }).eq('id', requesterId),
        sb.from('relationship_requests').update({ state: 'accepted', updated_at: nowIso }).eq('id', requestId)
      ]);
      db.throwIfError(u1Res.error);
      db.throwIfError(u2Res.error);
      db.throwIfError(reqRes.error);

      // Cancel any other pending requests involving either user
      await sb
        .from('relationship_requests')
        .update({ state: 'cancelled', updated_at: nowIso })
        .eq('state', 'pending')
        .or(`requester_id.eq.${recipientId},recipient_id.eq.${recipientId},requester_id.eq.${requesterId},recipient_id.eq.${requesterId}`);

      const [mePrivate, mePublic, otherPublic] = await Promise.all([
        db.getPublicUserById(recipientId, true),
        db.getPublicUserById(recipientId, false),
        db.getPublicUserById(requesterId, false)
      ]);
      const icon = relReq.status_type === 'engaged' ? '💍' : '❤️';
      const prep = relReq.status_type === 'engaged' ? 'لـ' : 'بـ';
      const requesterWord = formatRelStatusWord(relReq.status_type, otherPublic?.gender);
      const recipientWord = formatRelStatusWord(relReq.status_type, mePublic?.gender);

      await broadcastBatch([
        { topic: GLOBAL_CHANNEL, event: 'user:updated', payload: mePublic },
        { topic: GLOBAL_CHANNEL, event: 'user:updated', payload: otherPublic },
        {
          topic: getUserChannel(requesterId),
          event: 'relationship:updated',
          payload: {
            action: 'accepted',
            status_type: relReq.status_type,
            actor_name: mePublic.display_name,
            actor_username: mePublic.username,
            message: `${icon} قبل ${mePublic.display_name} طلبك! أصبحت الآن ${requesterWord} ${prep} ${mePublic.display_name}`
          }
        },
        {
          topic: getUserChannel(recipientId),
          event: 'relationship:updated',
          payload: {
            action: 'accepted',
            status_type: relReq.status_type,
            actor_name: otherPublic.display_name,
            actor_username: otherPublic.username,
            message: `${icon} تم تأكيد العلاقة! أصبحت الآن ${recipientWord} ${prep} ${otherPublic.display_name}`
          }
        }
      ]);

      res.json({ ok: true, action: 'accepted', user: mePrivate });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/relationship/requests/:id', requireAuth, async (req, res, next) => {
    try {
      const requestId = Number(req.params.id);
      if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
      }
      const sb = getSupabase();
      const { data: relReq, error: gErr } = await sb
        .from('relationship_requests')
        .select('id, requester_id, recipient_id, state')
        .eq('id', requestId)
        .maybeSingle();
      db.throwIfError(gErr);
      if (!relReq || relReq.state !== 'pending' || Number(relReq.requester_id) !== req.user.id) {
        return res.status(404).json({ error: 'الطلب غير موجود أو تم إلغاؤه مسبقاً' });
      }
      const { error } = await sb
        .from('relationship_requests')
        .update({ state: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', requestId);
      db.throwIfError(error);

      await broadcastBatch([{
        topic: getUserChannel(Number(relReq.recipient_id)),
        event: 'relationship:updated',
        payload: { action: 'cancelled', request_id: requestId }
      }]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/relationship/unlink', requireAuth, async (req, res, next) => {
    try {
      const partnerId = req.user.relationship_partner_id ? Number(req.user.relationship_partner_id) : null;
      const sb = getSupabase();
      const clearPayload = {
        relationship_status: 'none',
        relationship_partner_id: null,
        relationship_since: null
      };
      const updates = [sb.from('users').update(clearPayload).eq('id', req.user.id)];
      if (partnerId) {
        updates.push(
          sb.from('users').update(clearPayload).eq('id', partnerId).eq('relationship_partner_id', req.user.id)
        );
      }
      const results = await Promise.all(updates);
      for (const r of results) db.throwIfError(r.error);

      const [mePrivate, mePublic, partnerPublic] = await Promise.all([
        db.getPublicUserById(req.user.id, true),
        db.getPublicUserById(req.user.id, false),
        partnerId ? db.getPublicUserById(partnerId, false) : Promise.resolve(null)
      ]);
      const batch = [{ topic: GLOBAL_CHANNEL, event: 'user:updated', payload: mePublic }];
      if (partnerPublic) {
        batch.push({ topic: GLOBAL_CHANNEL, event: 'user:updated', payload: partnerPublic });
        batch.push({
          topic: getUserChannel(partnerId),
          event: 'relationship:updated',
          payload: {
            action: 'unlinked',
            actor_name: mePublic.display_name,
            actor_username: mePublic.username,
            message: `قام ${mePublic.display_name} بفك الارتباط`
          }
        });
      }
      await broadcastBatch(batch);
      res.json({ ok: true, user: mePrivate });
    } catch (err) {
      next(err);
    }
  });

  router.post('/profile/media', requireAuth, async (req, res, next) => {
    try {
      const kind = String(req.body?.kind || '').trim();
      if (kind !== 'avatar' && kind !== 'cover') {
        return res.status(400).json({ error: 'نوع الصورة يجب أن يكون avatar أو cover' });
      }
      const isAvatar = kind === 'avatar';
      const check = validateImageDataUrl(req.body?.data_url, {
        maxBytes: isAvatar ? 1024 * 1024 : 2 * 1024 * 1024,
        minBytes: 100,
        label: isAvatar ? 'الصورة الشخصية' : 'صورة الغلاف'
      });
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }

      const nowIso = new Date().toISOString();
      const payload = isAvatar
        ? { avatar_data: check.dataUrl, avatar_mime: check.mime, avatar_updated_at: nowIso }
        : { cover_data: check.dataUrl, cover_mime: check.mime, cover_updated_at: nowIso };

      const sb = getSupabase();
      const { error } = await sb.from('users').update(payload).eq('id', req.user.id);
      db.throwIfError(error);

      const [privateUser, publicUser] = await Promise.all([
        db.getPublicUserById(req.user.id, true),
        db.getPublicUserById(req.user.id, false)
      ]);
      await broadcastGlobal('user:updated', publicUser);
      res.json({ ok: true, kind, user: privateUser });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/profile/media/:kind', requireAuth, async (req, res, next) => {
    try {
      const kind = String(req.params.kind || '').trim();
      if (kind !== 'avatar' && kind !== 'cover') {
        return res.status(400).json({ error: 'نوع الصورة يجب أن يكون avatar أو cover' });
      }
      const payload = kind === 'avatar'
        ? { avatar_data: null, avatar_mime: null, avatar_updated_at: null }
        : { cover_data: null, cover_mime: null, cover_updated_at: null };

      const sb = getSupabase();
      const { error } = await sb.from('users').update(payload).eq('id', req.user.id);
      db.throwIfError(error);

      const [privateUser, publicUser] = await Promise.all([
        db.getPublicUserById(req.user.id, true),
        db.getPublicUserById(req.user.id, false)
      ]);
      await broadcastGlobal('user:updated', publicUser);
      res.json({ ok: true, kind, user: privateUser });
    } catch (err) {
      next(err);
    }
  });

  router.post('/change-password', requireAuth, async (req, res, next) => {
    try {
      const currentPassword = String(req.body.current_password || '');
      const newPassword = String(req.body.new_password || '');
      if (newPassword.length < 6) {
        return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف' });
      }
      const sb = getSupabase();
      const { data: row, error } = await sb.from('users').select('id, password_hash').eq('id', req.user.id).single();
      db.throwIfError(error);
      if (!verifyPassword(currentPassword, row.password_hash)) {
        return res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
      }
      const { error: updErr } = await sb
        .from('users')
        .update({ password_hash: hashPassword(newPassword) })
        .eq('id', req.user.id);
      db.throwIfError(updErr);
      await db.logAudit(req.user.id, 'password_change', 'user', req.user.id, {});
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter };
