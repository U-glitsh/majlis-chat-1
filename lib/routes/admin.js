const express = require('express');
const db = require('../db');
const { getSupabase } = require('../supabase');
const { createAuthMiddleware, hasRole, formatBanError, getRoomChannel } = require('../auth');
const { broadcastGlobal, broadcastUser } = require('../realtime');
const { validateEgyptianPhone, getPaymentMethodLabel, formatCoinPackage } = require('../payments');
const {
  formatDevice,
  formatBannedDevice,
  formatDeviceBanError,
  getDeviceInfo,
  banDeviceRecord,
  banAllUserDevices,
  unbanUserDevices,
  invalidateBannedDevicesCache,
  isDeviceBanRowActive,
  isMissingTableError,
  isMissingBannedTableError,
  isMissingFingerprintColumnError
} = require('../devices');

function sanitizeFilterTerm(str) {
  return String(str || '').replace(/[%_(),.*\\]/g, '').trim().slice(0, 60);
}

function createAdminRouter() {
  const router = express.Router();
  const { requireRole } = createAuthMiddleware(db);

  // All admin routes require at least moderator; sensitive mutations require admin
  router.use(requireRole('moderator'));

  router.get('/overview', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const recentThresholdIso = new Date(Date.now() - 1000 * 60 * 5).toISOString();

      const [
        totalUsersRes,
        onlineUsersRes,
        bannedUsersRes,
        totalMsgsRes,
        totalRoomsRes,
        totalItemsRes,
        pendingReportsRes,
        pendingCoinReqsRes,
        coinsRowsRes,
        storeRowsRes,
        revenueTxRes,
        roomsRes,
        logsRes
      ] = await Promise.all([
        sb.from('users').select('id', { count: 'exact', head: true }),
        sb.from('users').select('id', { count: 'exact', head: true }).gte('last_seen', recentThresholdIso),
        sb.from('users').select('id', { count: 'exact', head: true }).eq('is_banned', true).or(`banned_until.is.null,banned_until.gt.${new Date().toISOString()}`),
        sb.from('messages').select('id', { count: 'exact', head: true }).eq('is_deleted', false),
        sb.from('rooms').select('id', { count: 'exact', head: true }),
        sb.from('store_items').select('id', { count: 'exact', head: true }).eq('is_active', true),
        sb.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        sb.from('coin_purchase_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        sb.from('users').select('coins'),
        sb.from('store_items').select('id, name, category, icon, price, sales_count').order('sales_count', { ascending: false }),
        sb.from('transactions').select('amount').in('type', ['purchase', 'gift_sent']),
        sb.from('rooms').select('id, name, icon'),
        sb.from('audit_logs').select('*').order('id', { ascending: false }).limit(10)
      ]);

      const totalCoins = (coinsRowsRes.data || []).reduce((acc, r) => acc + (Number(r.coins) || 0), 0);
      const totalSales = (storeRowsRes.data || []).reduce((acc, r) => acc + (Number(r.sales_count) || 0), 0);
      const revenueCoins = (revenueTxRes.data || []).reduce((acc, r) => acc + Math.abs(Number(r.amount) || 0), 0);
      const topItems = (storeRowsRes.data || []).slice(0, 5);

      const roomStats = await Promise.all((roomsRes.data || []).map(async r => {
        const cRes = await sb.from('messages').select('id', { count: 'exact', head: true }).eq('room_id', r.id).eq('is_deleted', false);
        return { id: Number(r.id), name: r.name, icon: r.icon, message_count: cRes.count || 0 };
      }));
      roomStats.sort((a, b) => b.message_count - a.message_count);

      const logsRaw = logsRes.data || [];
      const actorIds = Array.from(new Set(logsRaw.map(l => l.actor_id).filter(Boolean)));
      const { data: actors } = actorIds.length ? await sb.from('users').select('id, display_name, username').in('id', actorIds) : { data: [] };
      const actorMap = new Map((actors || []).map(a => [Number(a.id), a]));
      const recentLogs = logsRaw.map(a => {
        const actor = a.actor_id ? actorMap.get(Number(a.actor_id)) : null;
        return {
          ...a,
          id: Number(a.id),
          details: typeof a.details === 'string' ? a.details : JSON.stringify(a.details || {}),
          actor_name: actor?.display_name || null,
          actor_username: actor?.username || null
        };
      });

      res.json({
        kpis: {
          total_users: totalUsersRes.count || 0,
          online_users: onlineUsersRes.count || 0,
          banned_users: bannedUsersRes.count || 0,
          total_messages: totalMsgsRes.count || 0,
          total_rooms: totalRoomsRes.count || 0,
          total_items: totalItemsRes.count || 0,
          pending_reports: pendingReportsRes.count || 0,
          pending_coin_requests: pendingCoinReqsRes.count || 0,
          total_coins: totalCoins,
          total_sales: totalSales,
          revenue_coins: revenueCoins
        },
        top_items: topItems,
        room_stats: roomStats,
        recent_logs: recentLogs
      });
    } catch (err) {
      next(err);
    }
  });

  // USERS MANAGEMENT
  router.get('/users', async (req, res, next) => {
    try {
      const q = sanitizeFilterTerm(req.query.q || '');
      const sb = getSupabase();
      let query = sb.from('users').select('*');
      if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%,email.ilike.%${q}%`);
      const { data: rows, error } = await query.order('id', { ascending: true }).limit(200);
      db.throwIfError(error);

      const recentThreshold = Date.now() - 1000 * 60 * 3;
      const users = (await db.formatUsersBatch(rows || [], true)).map(u => ({
        ...u,
        online: u.last_seen ? new Date(u.last_seen).getTime() > recentThreshold : false
      }));
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  router.post('/users/:id/coins', requireRole('admin'), async (req, res) => {
    try {
      const targetId = Number(req.params.id);
      const amount = Math.trunc(Number(req.body.amount));
      const reason = String(req.body.reason || 'تعديل من لوحة الإدارة').trim().slice(0, 120);
      if (!Number.isFinite(amount) || amount === 0) {
        return res.status(400).json({ error: 'أدخل مبلغاً صحيحاً (موجب للإضافة أو سالب للخصم)' });
      }
      const sb = getSupabase();
      const { data: nextCoinsRaw, error } = await sb.rpc('adjust_coins', {
        p_user_id: targetId,
        p_amount: amount,
        p_type: amount > 0 ? 'admin_grant' : 'admin_deduct',
        p_description: reason,
        p_related_user_id: req.user.id,
        p_related_item_id: null
      });
      if (error) throw new Error(error.message);
      const nextCoins = Number(nextCoinsRaw);

      await Promise.all([
        db.logAudit(req.user.id, amount > 0 ? 'coins_grant' : 'coins_deduct', 'user', targetId, { amount, reason, balance_after: nextCoins }),
        broadcastUser(targetId, 'coins:updated', { coins: nextCoins, delta: amount, reason })
      ]);

      const user = await db.getPublicUserById(targetId, true);
      res.json({ ok: true, coins: nextCoins, user });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/users/:id', async (req, res, next) => {
    try {
      const targetId = Number(req.params.id);
      const sb = getSupabase();
      const { data: target, error: gErr } = await sb.from('users').select('*').eq('id', targetId).maybeSingle();
      db.throwIfError(gErr);
      if (!target) return res.status(404).json({ error: 'المستخدم غير موجود' });

      if (target.role === 'owner' && req.user.role !== 'owner') {
        return res.status(403).json({ error: 'لا يمكن تعديل حساب المالك' });
      }

      const updates = {};
      const audit = {};

      if (req.body.role !== undefined && hasRole(req.user, 'admin')) {
        const allowedRoles = req.user.role === 'owner'
          ? ['member', 'vip', 'moderator', 'admin', 'owner']
          : ['member', 'vip', 'moderator'];
        if (allowedRoles.includes(req.body.role)) {
          updates.role = req.body.role;
          audit.role = req.body.role;
        }
      }

      if (req.body.is_banned !== undefined || req.body.ban_minutes !== undefined) {
        const banMinutes = req.body.ban_minutes !== undefined ? Math.trunc(Number(req.body.ban_minutes)) : null;

        if (banMinutes !== null && Number.isFinite(banMinutes) && banMinutes > 0) {
          if (targetId === req.user.id) {
            return res.status(400).json({ error: 'لا يمكنك حظر حسابك بنفسك' });
          }
          const cappedMins = Math.min(banMinutes, 60 * 24 * 365);
          const until = new Date(Date.now() + cappedMins * 60000).toISOString();
          updates.is_banned = true;
          updates.banned_until = until;
          updates.ban_reason = String(req.body.ban_reason || 'مخالفة قوانين المجلس').trim().slice(0, 160);
          audit.is_banned = true;
          audit.banned_until = until;
          audit.ban_minutes = cappedMins;
        } else if (req.body.is_banned !== undefined) {
          const banned = Boolean(req.body.is_banned);
          if (banned && targetId === req.user.id) {
            return res.status(400).json({ error: 'لا يمكنك حظر حسابك بنفسك' });
          }
          updates.is_banned = banned;
          updates.banned_until = null;
          updates.ban_reason = banned ? String(req.body.ban_reason || 'مخالفة قوانين المجلس').trim().slice(0, 160) : '';
          audit.is_banned = banned;
          audit.banned_until = null;
        }
      }

      if (req.body.mute_minutes !== undefined) {
        const mins = Math.trunc(Number(req.body.mute_minutes));
        if (Number.isFinite(mins) && mins > 0) {
          if (targetId === req.user.id) {
            return res.status(400).json({ error: 'لا يمكنك كتم حسابك بنفسك' });
          }
          const cappedMins = Math.min(mins, 60 * 24 * 30);
          const until = new Date(Date.now() + cappedMins * 60000).toISOString();
          updates.muted_until = until;
          audit.muted_until = until;
          audit.mute_minutes = cappedMins;
        } else {
          updates.muted_until = null;
          audit.muted_until = null;
        }
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'لا توجد تعديلات صالحة' });
      }

      const { error: uErr } = await sb.from('users').update(updates).eq('id', targetId);
      db.throwIfError(uErr);

      let deviceBanSummary = null;
      if (audit.is_banned === true && req.body.ban_device !== false) {
        deviceBanSummary = await banAllUserDevices(targetId, {
          reason: updates.ban_reason,
          bannedBy: req.user.id,
          bannedUntil: updates.banned_until || null
        });
        audit.ban_device = true;
        audit.banned_devices_count = deviceBanSummary.banned.length;
      } else if (audit.is_banned === false && req.body.unban_devices !== false) {
        await unbanUserDevices(targetId).catch(() => {});
        audit.unban_devices = true;
      }

      const [updatedPrivate, updatedPublic] = await Promise.all([
        db.getPublicUserById(targetId, true),
        db.getPublicUserById(targetId, false)
      ]);

      const tasks = [
        db.logAudit(req.user.id, 'user_update', 'user', targetId, audit),
        broadcastGlobal('user:updated', updatedPublic)
      ];
      if (audit.is_banned) {
        tasks.push(broadcastUser(targetId, 'force:logout', {
          reason: formatBanError(updatedPublic),
          device_banned: req.body.ban_device !== false,
          banned_until: updates.banned_until || null
        }));
      }
      await Promise.all(tasks);

      res.json({
        ok: true,
        user: updatedPrivate,
        banned_devices_count: deviceBanSummary?.banned?.length || 0,
        banned_migration_required: Boolean(deviceBanSummary?.migrationRequired)
      });
    } catch (err) {
      next(err);
    }
  });

  // ROOMS CRUD
  router.get('/rooms', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const { data: rows, error } = await sb.from('rooms').select('*').order('sort_order', { ascending: true }).order('id', { ascending: true });
      db.throwIfError(error);
      const rooms = await Promise.all((rows || []).map(async r => {
        const cRes = await sb.from('messages').select('id', { count: 'exact', head: true }).eq('room_id', r.id).eq('is_deleted', false);
        return { ...db.formatRoom(r), message_count: cRes.count || 0 };
      }));
      res.json({ rooms });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms', requireRole('admin'), async (req, res, next) => {
    try {
      const name = String(req.body.name || '').trim();
      const description = String(req.body.description || '').trim().slice(0, 180);
      const icon = String(req.body.icon || '💬').trim().slice(0, 8);
      const category = ['general', 'tech', 'games', 'vip'].includes(req.body.category) ? req.body.category : 'general';
      const minRole = ['member', 'vip', 'moderator', 'admin'].includes(req.body.min_role) ? req.body.min_role : 'member';
      const slowMode = Math.max(0, Math.min(300, Math.trunc(Number(req.body.slow_mode_seconds) || 0)));
      const coinReward = req.body.coin_reward === '' || req.body.coin_reward == null ? null : Math.max(0, Math.trunc(Number(req.body.coin_reward) || 0));
      if (name.length < 2 || name.length > 40) return res.status(400).json({ error: 'اسم الغرفة غير صالح' });
      const slug = `room-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const sortOrder = Math.trunc(Number(req.body.sort_order) || 10);

      const sb = getSupabase();
      const { data, error } = await sb
        .from('rooms')
        .insert({
          slug, name, description, icon, category,
          min_role: minRole,
          slow_mode_seconds: slowMode,
          coin_reward: coinReward,
          created_by: req.user.id,
          sort_order: sortOrder
        })
        .select('*')
        .single();
      db.throwIfError(error);

      const room = { ...db.formatRoom(data), realtime_channel: getRoomChannel(data.id) };
      await Promise.all([
        db.logAudit(req.user.id, 'room_create', 'room', room.id, { name }),
        broadcastGlobal('room:created', room)
      ]);
      res.status(201).json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/rooms/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('rooms').select('*').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'الغرفة غير موجودة' });

      const payload = {
        name: req.body.name !== undefined ? String(req.body.name).trim() : existing.name,
        description: req.body.description !== undefined ? String(req.body.description).trim() : existing.description,
        icon: req.body.icon !== undefined ? String(req.body.icon).trim() : existing.icon,
        category: req.body.category !== undefined ? req.body.category : existing.category,
        min_role: req.body.min_role !== undefined ? req.body.min_role : existing.min_role,
        is_locked: req.body.is_locked !== undefined ? Boolean(req.body.is_locked) : Boolean(existing.is_locked),
        slow_mode_seconds: req.body.slow_mode_seconds !== undefined
          ? Math.max(0, Math.min(300, Math.trunc(Number(req.body.slow_mode_seconds) || 0)))
          : existing.slow_mode_seconds,
        coin_reward: req.body.coin_reward === undefined
          ? existing.coin_reward
          : (req.body.coin_reward === '' || req.body.coin_reward === null ? null : Math.max(0, Math.trunc(Number(req.body.coin_reward) || 0)))
      };

      const { data: updated, error: uErr } = await sb.from('rooms').update(payload).eq('id', id).select('*').single();
      db.throwIfError(uErr);

      const room = { ...db.formatRoom(updated), realtime_channel: getRoomChannel(updated.id) };
      await Promise.all([
        db.logAudit(req.user.id, 'room_update', 'room', id, { name: room.name, is_locked: room.is_locked }),
        broadcastGlobal('room:updated', room)
      ]);
      res.json({ room });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/rooms/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('rooms').select('id, name').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'الغرفة غير موجودة' });

      const { error: dErr } = await sb.from('rooms').delete().eq('id', id);
      db.throwIfError(dErr);

      await Promise.all([
        db.logAudit(req.user.id, 'room_delete', 'room', id, { name: existing.name }),
        broadcastGlobal('room:deleted', { id })
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // STORE ITEMS & CUSTOM THEMES CRUD
  router.get('/store', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('store_items')
        .select('*')
        .order('category', { ascending: true })
        .order('sort_order', { ascending: true })
        .order('id', { ascending: false });
      db.throwIfError(error);
      res.json({ items: (data || []).map(db.hydrateItem) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/store', requireRole('admin'), async (req, res) => {
    try {
      const name = String(req.body.name || '').trim();
      const description = String(req.body.description || '').trim().slice(0, 200);
      const category = ['theme', 'frame', 'badge', 'bubble', 'name_color', 'gift'].includes(req.body.category)
        ? req.body.category
        : 'badge';
      const price = Math.max(0, Math.trunc(Number(req.body.price) || 0));
      const isFree = price === 0 || Boolean(req.body.is_free);
      const rarity = ['common', 'rare', 'epic', 'legendary'].includes(req.body.rarity) ? req.body.rarity : 'common';
      const icon = String(req.body.icon || '✨').trim().slice(0, 8);
      const previewData = typeof req.body.preview_data === 'object' && req.body.preview_data !== null
        ? req.body.preview_data
        : {};
      if (name.length < 2) return res.status(400).json({ error: 'أدخل اسم العنصر' });
      const sku = `${category}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      const sb = getSupabase();
      const { data, error } = await sb
        .from('store_items')
        .insert({
          sku, name, description, category,
          price: isFree ? 0 : price,
          rarity, icon,
          preview_data: previewData,
          is_active: true,
          is_free: isFree,
          sort_order: 99
        })
        .select('*')
        .single();
      db.throwIfError(error);

      const item = db.hydrateItem(data);
      db.invalidateCosmeticsCache(item.id);
      await Promise.all([
        db.logAudit(req.user.id, 'store_item_create', 'store_item', item.id, { name, category, price: item.price }),
        broadcastGlobal('store:updated', { id: item.id })
      ]);
      res.status(201).json({ item });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/store/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('store_items').select('*').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'العنصر غير موجود' });

      const price = req.body.price !== undefined ? Math.max(0, Math.trunc(Number(req.body.price) || 0)) : Number(existing.price);
      const isFree = req.body.is_free !== undefined ? Boolean(req.body.is_free) : price === 0;
      const payload = {
        name: req.body.name !== undefined ? String(req.body.name).trim() : existing.name,
        description: req.body.description !== undefined ? String(req.body.description).trim() : existing.description,
        price: isFree ? 0 : price,
        is_free: isFree,
        is_active: req.body.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(existing.is_active),
        rarity: req.body.rarity !== undefined ? req.body.rarity : existing.rarity,
        icon: req.body.icon !== undefined ? String(req.body.icon).trim() : existing.icon,
        preview_data: req.body.preview_data !== undefined ? req.body.preview_data : existing.preview_data
      };

      const { data, error: uErr } = await sb.from('store_items').update(payload).eq('id', id).select('*').single();
      db.throwIfError(uErr);

      const item = db.hydrateItem(data);
      db.invalidateCosmeticsCache(item.id);
      await Promise.all([
        db.logAudit(req.user.id, 'store_item_update', 'store_item', id, { name: item.name, price: item.price, is_active: item.is_active }),
        broadcastGlobal('store:updated', { id: item.id })
      ]);
      res.json({ item });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/store/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('store_items').select('id, name').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'العنصر غير موجود' });

      // ON DELETE SET NULL handles users.* references automatically in PostgreSQL
      const { error: dErr } = await sb.from('store_items').delete().eq('id', id);
      db.throwIfError(dErr);

      db.invalidateCosmeticsCache(id);
      await Promise.all([
        db.logAudit(req.user.id, 'store_item_delete', 'store_item', id, { name: existing.name }),
        broadcastGlobal('store:updated', { id })
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // SETTINGS & ANNOUNCEMENT
  router.get('/settings', async (_req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ settings: await db.getSettings({ fresh: true }) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/settings', requireRole('admin'), async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const allowedKeys = [
        'site_name', 'site_tagline', 'welcome_message', 'announcement', 'announcement_enabled',
        'coins_per_message', 'message_coin_cooldown_sec', 'daily_bonus_base', 'daily_streak_bonus',
        'signup_bonus', 'min_transfer_amount', 'transfer_fee_percent', 'default_theme_sku',
        'allow_registration', 'maintenance_mode', 'max_message_length',
        'coin_purchase_enabled', 'vodafone_cash_number', 'orange_cash_number'
      ];
      const boolKeys = new Set([
        'announcement_enabled',
        'allow_registration',
        'maintenance_mode',
        'coin_purchase_enabled'
      ]);
      const phoneKeys = new Map([
        ['vodafone_cash_number', 'فودافون كاش'],
        ['orange_cash_number', 'أورنج كاش']
      ]);
      const changed = {};
      for (const k of allowedKeys) {
        if (req.body[k] === undefined) continue;
        if (boolKeys.has(k)) {
          const raw = req.body[k];
          changed[k] = raw === true || raw === 1 || raw === '1' || raw === 'true' ? '1' : '0';
        } else if (phoneKeys.has(k)) {
          const check = validateEgyptianPhone(req.body[k]);
          if (!check.valid) {
            return res.status(400).json({ error: `${phoneKeys.get(k)}: ${check.error}` });
          }
          changed[k] = check.phone;
        } else {
          changed[k] = String(req.body[k]);
        }
      }
      if (Object.keys(changed).length === 0) {
        return res.status(400).json({ error: 'لا توجد إعدادات صالحة للحفظ' });
      }
      await db.setSettingsBatch(changed);
      const updated = await db.getSettings({ fresh: true });
      const publicSettings = db.buildPublicSettings(updated);
      await Promise.all([
        db.logAudit(req.user.id, 'settings_update', 'site', 'settings', changed),
        broadcastGlobal('settings:updated', publicSettings)
      ]);
      res.json({ ok: true, settings: updated, public_settings: publicSettings });
    } catch (err) {
      next(err);
    }
  });

  // BROADCAST SYSTEM MESSAGE
  router.post('/broadcast', requireRole('admin'), async (req, res, next) => {
    try {
      const content = String(req.body.content || '').trim().slice(0, 500);
      if (!content) return res.status(400).json({ error: 'اكتب نص الإعلان أو الرسالة' });
      await Promise.all([
        db.logAudit(req.user.id, 'site_broadcast', 'site', 'all', { content }),
        broadcastGlobal('site:broadcast', {
          content,
          from: req.user.display_name,
          at: new Date().toISOString()
        })
      ]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // MODERATION: REPORTS & MESSAGES
  router.get('/reports', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const { data: rows, error } = await sb.from('reports').select('*').order('id', { ascending: false }).limit(100);
      db.throwIfError(error);

      const list = rows || [];
      const userIds = Array.from(new Set(list.flatMap(r => [r.reporter_id, r.reported_user_id]).filter(Boolean)));
      const roomIds = Array.from(new Set(list.map(r => r.room_id).filter(Boolean)));
      const msgIds = Array.from(new Set(list.map(r => r.message_id).filter(Boolean)));

      const [usersRes, roomsRes, msgsRes] = await Promise.all([
        userIds.length ? sb.from('users').select('id, display_name, username').in('id', userIds) : Promise.resolve({ data: [] }),
        roomIds.length ? sb.from('rooms').select('id, name').in('id', roomIds) : Promise.resolve({ data: [] }),
        msgIds.length ? sb.from('messages').select('id, content').in('id', msgIds) : Promise.resolve({ data: [] })
      ]);

      const uMap = new Map((usersRes.data || []).map(u => [Number(u.id), u]));
      const rMap = new Map((roomsRes.data || []).map(r => [Number(r.id), r]));
      const mMap = new Map((msgsRes.data || []).map(m => [Number(m.id), m]));

      const reports = list.map(rp => {
        const rep = rp.reporter_id ? uMap.get(Number(rp.reporter_id)) : null;
        const tgt = rp.reported_user_id ? uMap.get(Number(rp.reported_user_id)) : null;
        const rm = rp.room_id ? rMap.get(Number(rp.room_id)) : null;
        const mg = rp.message_id ? mMap.get(Number(rp.message_id)) : null;
        return {
          ...rp,
          id: Number(rp.id),
          reporter_name: rep?.display_name || null,
          reporter_username: rep?.username || null,
          reported_name: tgt?.display_name || null,
          reported_username: tgt?.username || null,
          room_name: rm?.name || null,
          message_content: mg?.content || null
        };
      });
      reports.sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return b.id - a.id;
      });

      res.json({ reports });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/reports/:id', async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const status = ['resolved', 'dismissed', 'pending'].includes(req.body.status) ? req.body.status : 'resolved';
      const note = String(req.body.resolution_note || '').trim().slice(0, 200);
      const sb = getSupabase();
      const { error } = await sb
        .from('reports')
        .update({ status, resolution_note: note, resolved_by: req.user.id, resolved_at: new Date().toISOString() })
        .eq('id', id);
      db.throwIfError(error);
      await db.logAudit(req.user.id, 'report_update', 'report', id, { status, note });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/messages', async (req, res, next) => {
    try {
      const q = sanitizeFilterTerm(req.query.q || '');
      const sb = getSupabase();
      let query = sb.from('messages').select('*').eq('is_deleted', false);
      if (q) query = query.ilike('content', `%${q}%`);
      const { data: rows, error } = await query.order('id', { ascending: false }).limit(60);
      db.throwIfError(error);

      const list = rows || [];
      const userIds = Array.from(new Set(list.map(m => m.user_id).filter(Boolean)));
      const roomIds = Array.from(new Set(list.map(m => m.room_id).filter(Boolean)));
      const [usersRes, roomsRes] = await Promise.all([
        userIds.length ? sb.from('users').select('id, display_name, username').in('id', userIds) : Promise.resolve({ data: [] }),
        roomIds.length ? sb.from('rooms').select('id, name').in('id', roomIds) : Promise.resolve({ data: [] })
      ]);
      const uMap = new Map((usersRes.data || []).map(u => [Number(u.id), u]));
      const rMap = new Map((roomsRes.data || []).map(r => [Number(r.id), r]));

      const messages = list.map(m => ({
        ...m,
        id: Number(m.id),
        display_name: uMap.get(Number(m.user_id))?.display_name || 'عضو',
        username: uMap.get(Number(m.user_id))?.username || '',
        room_name: m.room_id ? rMap.get(Number(m.room_id))?.name || null : 'رسالة خاصة'
      }));
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.get('/logs', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const { data: rows, error } = await sb.from('audit_logs').select('*').order('id', { ascending: false }).limit(120);
      db.throwIfError(error);
      const list = rows || [];
      const actorIds = Array.from(new Set(list.map(l => l.actor_id).filter(Boolean)));
      const { data: actors } = actorIds.length ? await sb.from('users').select('id, display_name, username').in('id', actorIds) : { data: [] };
      const actorMap = new Map((actors || []).map(a => [Number(a.id), a]));
      const logs = list.map(a => {
        const actor = a.actor_id ? actorMap.get(Number(a.actor_id)) : null;
        return {
          ...a,
          id: Number(a.id),
          details: typeof a.details === 'string' ? a.details : JSON.stringify(a.details || {}),
          actor_name: actor?.display_name || null,
          actor_username: actor?.username || null
        };
      });
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  });

  // COIN PURCHASE REQUESTS REVIEW (admin/owner only)
  router.get('/coin-requests', requireRole('admin'), async (req, res, next) => {
    try {
      const statusFilter = ['pending', 'approved', 'rejected'].includes(String(req.query.status || ''))
        ? String(req.query.status)
        : '';
      const sb = getSupabase();
      let query = sb
        .from('coin_purchase_requests')
        .select('id, user_id, package_id, package_name, coins_amount, price_egp, payment_method, target_wallet_number, sender_phone, screenshot_mime, screenshot_size, notes, status, reviewed_by, review_note, reviewed_at, created_at')
        .order('id', { ascending: false })
        .limit(120);
      if (statusFilter) query = query.eq('status', statusFilter);

      const { data: rows, error } = await query;
      db.throwIfError(error);

      const list = rows || [];
      const userIds = Array.from(new Set(list.flatMap(r => [r.user_id, r.reviewed_by]).filter(Boolean)));
      const { data: users } = userIds.length
        ? await sb.from('users').select('id, display_name, username, email, coins').in('id', userIds)
        : { data: [] };
      const uMap = new Map((users || []).map(u => [Number(u.id), u]));

      const requests = list.map(r => {
        const u = uMap.get(Number(r.user_id));
        const rev = r.reviewed_by ? uMap.get(Number(r.reviewed_by)) : null;
        return {
          ...r,
          id: Number(r.id),
          user_id: Number(r.user_id),
          package_id: r.package_id ? Number(r.package_id) : null,
          coins_amount: Number(r.coins_amount) || 0,
          price_egp: Number(r.price_egp) || 0,
          screenshot_size: Number(r.screenshot_size) || 0,
          payment_method_label: getPaymentMethodLabel(r.payment_method),
          screenshot_url: `/api/store/coin-requests/${Number(r.id)}/screenshot`,
          user_display_name: u?.display_name || 'عضو',
          user_username: u?.username || '',
          user_email: u?.email || '',
          user_coins: Number(u?.coins) || 0,
          reviewer_name: rev?.display_name || null
        };
      });

      requests.sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return b.id - a.id;
      });

      res.json({ requests });
    } catch (err) {
      next(err);
    }
  });

  router.post('/coin-requests/:id/review', requireRole('admin'), async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
      }
      const action = String(req.body?.action || '').trim();
      if (action !== 'approve' && action !== 'reject') {
        return res.status(400).json({ error: 'إجراء المراجعة يجب أن يكون approve أو reject' });
      }
      const reviewNote = String(req.body?.review_note || '').trim().slice(0, 240);

      const sb = getSupabase();
      const { data, error } = await sb.rpc('review_coin_purchase_request', {
        p_request_id: id,
        p_reviewer_id: req.user.id,
        p_action: action,
        p_review_note: reviewNote
      });
      if (error) throw new Error(error.message);

      const targetUserId = Number(data.user_id);
      const coinsAmount = Number(data.coins_amount) || 0;
      const newCoins = Number(data.coins) || 0;
      const status = data.status;

      const tasks = [
        db.logAudit(req.user.id, action === 'approve' ? 'coin_request_approve' : 'coin_request_reject', 'coin_request', id, {
          user_id: targetUserId,
          coins_amount: coinsAmount,
          package_name: data.package_name,
          review_note: reviewNote
        }),
        broadcastUser(targetUserId, 'coin_request:updated', {
          request_id: id,
          status,
          coins_amount: coinsAmount,
          package_name: data.package_name,
          review_note: reviewNote
        })
      ];

      if (action === 'approve') {
        tasks.push(
          broadcastUser(targetUserId, 'coins:updated', {
            coins: newCoins,
            delta: coinsAmount,
            reason: `تم اعتماد طلب شراء ${data.package_name} 🎉`
          })
        );
      }

      // Refresh badge/list for all admins/owners privately
      try {
        const { data: adminRows } = await sb
          .from('users')
          .select('id')
          .in('role', ['admin', 'owner'])
          .eq('is_banned', false);
        for (const a of (adminRows || [])) {
          tasks.push(broadcastUser(Number(a.id), 'coin_request:reviewed', {
            request_id: id,
            status
          }));
        }
      } catch {}

      await Promise.all(tasks);

      res.json({ ok: true, result: data });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // COIN PACKAGES CRUD
  router.get('/coin-packages', async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('coin_packages')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('price_egp', { ascending: true });
      db.throwIfError(error);
      res.json({ packages: (data || []).map(formatCoinPackage) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/coin-packages', requireRole('admin'), async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim().slice(0, 60);
      const coins = Math.trunc(Number(req.body?.coins));
      const bonusCoins = Math.max(0, Math.trunc(Number(req.body?.bonus_coins) || 0));
      const priceEgp = Number(req.body?.price_egp);
      const badge = String(req.body?.badge || '').trim().slice(0, 40);
      const sortOrder = Math.trunc(Number(req.body?.sort_order) || 10);

      if (name.length < 2) return res.status(400).json({ error: 'أدخل اسم الباقة' });
      if (!Number.isFinite(coins) || coins <= 0) return res.status(400).json({ error: 'عدد العملات يجب أن يكون أكبر من صفر' });
      if (!Number.isFinite(priceEgp) || priceEgp <= 0) return res.status(400).json({ error: 'السعر بالجنيه يجب أن يكون أكبر من صفر' });

      const sb = getSupabase();
      const { data, error } = await sb
        .from('coin_packages')
        .insert({ name, coins, bonus_coins: bonusCoins, price_egp: priceEgp, badge, is_active: true, sort_order: sortOrder })
        .select('*')
        .single();
      db.throwIfError(error);

      const pkg = formatCoinPackage(data);
      await db.logAudit(req.user.id, 'coin_package_create', 'coin_package', pkg.id, { name, coins, bonus_coins: bonusCoins, price_egp: priceEgp });
      res.status(201).json({ package: pkg });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/coin-packages/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('coin_packages').select('*').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'الباقة غير موجودة' });

      const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : existing.name;
      const coins = req.body?.coins !== undefined ? Math.trunc(Number(req.body.coins)) : Number(existing.coins);
      const bonusCoins = req.body?.bonus_coins !== undefined ? Math.max(0, Math.trunc(Number(req.body.bonus_coins) || 0)) : Number(existing.bonus_coins);
      const priceEgp = req.body?.price_egp !== undefined ? Number(req.body.price_egp) : Number(existing.price_egp);
      const badge = req.body?.badge !== undefined ? String(req.body.badge).trim().slice(0, 40) : existing.badge;
      const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(existing.is_active);
      const sortOrder = req.body?.sort_order !== undefined ? Math.trunc(Number(req.body.sort_order) || 0) : Number(existing.sort_order);

      if (name.length < 2) return res.status(400).json({ error: 'اسم الباقة غير صالح' });
      if (!Number.isFinite(coins) || coins <= 0) return res.status(400).json({ error: 'عدد العملات يجب أن يكون أكبر من صفر' });
      if (!Number.isFinite(priceEgp) || priceEgp <= 0) return res.status(400).json({ error: 'السعر بالجنيه يجب أن يكون أكبر من صفر' });

      const { data, error: uErr } = await sb
        .from('coin_packages')
        .update({ name, coins, bonus_coins: bonusCoins, price_egp: priceEgp, badge, is_active: isActive, sort_order: sortOrder })
        .eq('id', id)
        .select('*')
        .single();
      db.throwIfError(uErr);

      const pkg = formatCoinPackage(data);
      await db.logAudit(req.user.id, 'coin_package_update', 'coin_package', id, { name, coins, price_egp: priceEgp, is_active: isActive });
      res.json({ package: pkg });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/coin-packages/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const sb = getSupabase();
      const { data: existing, error: gErr } = await sb.from('coin_packages').select('id, name').eq('id', id).maybeSingle();
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'الباقة غير موجودة' });

      const { error: dErr } = await sb.from('coin_packages').delete().eq('id', id);
      db.throwIfError(dErr);

      await db.logAudit(req.user.id, 'coin_package_delete', 'coin_package', id, { name: existing.name });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ACCOUNT DEVICES & TRUSTED DEVICES MANAGEMENT + DEVICE FINGERPRINT BANS
  router.get('/devices', async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
      const filter = String(req.query.filter || 'all').trim().toLowerCase();
      const sb = getSupabase();

      const [usersRes, devicesRes, bannedRes] = await Promise.all([
        sb.from('users').select(db.USER_SELECT).order('id', { ascending: true }).limit(500),
        sb.from('user_devices').select('*').order('last_seen', { ascending: false }).limit(2000),
        sb.from('banned_devices').select('*').eq('is_active', true).order('id', { ascending: false }).limit(1000)
      ]);

      if (devicesRes.error && isMissingTableError(devicesRes.error)) {
        return res.json({
          migration_required: true,
          banned_migration_required: Boolean(bannedRes.error && isMissingBannedTableError(bannedRes.error)),
          summary: {
            total_accounts: 0,
            multi_device_accounts: 0,
            total_devices: 0,
            trusted_devices: 0,
            untrusted_devices: 0,
            banned_devices_count: 0
          },
          accounts: [],
          banned_devices: []
        });
      }
      db.throwIfError(usersRes.error);
      db.throwIfError(devicesRes.error);

      const bannedMigrationRequired = Boolean(bannedRes.error && isMissingBannedTableError(bannedRes.error));
      if (bannedRes.error && !bannedMigrationRequired) {
        console.warn('[admin/devices] banned_devices select failed:', bannedRes.error.message);
      }

      const recentThreshold = Date.now() - 1000 * 60 * 3;
      const nowMs = Date.now();
      const allUsers = usersRes.data || [];
      const userMap = new Map(allUsers.map(u => [Number(u.id), u]));

      // Build fast ban lookup maps by device_key & fingerprint_hash
      const banByKey = new Map();
      const banByFp = new Map();
      const activeBannedDevices = [];
      for (const rawBan of (bannedRes.data || [])) {
        if (!isDeviceBanRowActive(rawBan, nowMs)) continue;
        const b = formatBannedDevice(rawBan);
        if (!b) continue;
        b.banned_user_name = b.banned_user_id ? (userMap.get(b.banned_user_id)?.display_name || null) : null;
        b.banned_user_username = b.banned_user_id ? (userMap.get(b.banned_user_id)?.username || null) : null;
        b.banned_by_name = b.banned_by ? (userMap.get(b.banned_by)?.display_name || null) : null;
        activeBannedDevices.push(b);
        if (b.device_key && !banByKey.has(b.device_key)) banByKey.set(b.device_key, b);
        if (b.fingerprint_hash && !banByFp.has(b.fingerprint_hash.toLowerCase())) {
          banByFp.set(b.fingerprint_hash.toLowerCase(), b);
        }
      }

      // Group devices by user_id
      const devicesByUser = new Map();
      let totalDevices = 0;
      let trustedDevices = 0;
      let untrustedDevices = 0;

      for (const raw of devicesRes.data || []) {
        const dev = formatDevice(raw);
        if (!dev) continue;
        totalDevices += 1;
        if (dev.is_trusted) trustedDevices += 1;
        else untrustedDevices += 1;
        const trustedByUser = dev.trusted_by ? userMap.get(dev.trusted_by) : null;
        dev.trusted_by_name = trustedByUser?.display_name || null;

        const matchedBan =
          (dev.device_key && banByKey.get(dev.device_key)) ||
          (dev.fingerprint_hash && banByFp.get(dev.fingerprint_hash.toLowerCase())) ||
          null;
        dev.is_device_banned = Boolean(matchedBan);
        dev.ban_id = matchedBan?.id || null;
        dev.ban_reason = matchedBan?.reason || '';
        dev.banned_until = matchedBan?.banned_until || null;

        if (!devicesByUser.has(dev.user_id)) devicesByUser.set(dev.user_id, []);
        devicesByUser.get(dev.user_id).push(dev);
      }

      let multiDeviceAccounts = 0;
      let accounts = allUsers.map(u => {
        const uid = Number(u.id);
        const devices = devicesByUser.get(uid) || [];
        const trustedCount = devices.filter(d => d.is_trusted).length;
        const untrustedCount = devices.length - trustedCount;
        const bannedCount = devices.filter(d => d.is_device_banned).length;
        if (devices.length > 1) multiDeviceAccounts += 1;
        return {
          user: {
            id: uid,
            username: u.username,
            display_name: u.display_name,
            email: u.email,
            role: u.role,
            avatar_color: u.avatar_color || '#14b8a6',
            last_seen: u.last_seen,
            online: u.last_seen ? new Date(u.last_seen).getTime() > recentThreshold : false
          },
          device_count: devices.length,
          trusted_count: trustedCount,
          untrusted_count: untrustedCount,
          banned_count: bannedCount,
          devices
        };
      });

      const summary = {
        total_accounts: accounts.length,
        multi_device_accounts: multiDeviceAccounts,
        total_devices: totalDevices,
        trusted_devices: trustedDevices,
        untrusted_devices: untrustedDevices,
        banned_devices_count: activeBannedDevices.length
      };

      if (filter === 'multi') {
        accounts = accounts.filter(a => a.device_count > 1);
      } else if (filter === 'untrusted') {
        accounts = accounts.filter(a => a.untrusted_count > 0);
      } else if (filter === 'trusted') {
        accounts = accounts.filter(a => a.trusted_count > 0);
      } else if (filter === 'banned') {
        accounts = accounts.filter(a => a.banned_count > 0);
      } else if (filter === 'active_devices') {
        accounts = accounts.filter(a => a.device_count > 0);
      }

      if (q) {
        accounts = accounts.filter(a => {
          const userMatch =
            (a.user.display_name || '').toLowerCase().includes(q) ||
            (a.user.username || '').toLowerCase().includes(q) ||
            (a.user.email || '').toLowerCase().includes(q);
          if (userMatch) return true;
          return a.devices.some(d =>
            (d.device_name || '').toLowerCase().includes(q) ||
            (d.location || '').toLowerCase().includes(q) ||
            (d.ip_address || '').toLowerCase().includes(q) ||
            (d.browser || '').toLowerCase().includes(q) ||
            (d.os || '').toLowerCase().includes(q) ||
            (d.fingerprint_hash || '').toLowerCase().includes(q) ||
            (d.device_key || '').toLowerCase().includes(q)
          );
        });
      }

      accounts.sort((a, b) => {
        if (b.device_count !== a.device_count) return b.device_count - a.device_count;
        const aTime = a.devices[0]?.last_seen ? new Date(a.devices[0].last_seen).getTime() : 0;
        const bTime = b.devices[0]?.last_seen ? new Date(b.devices[0].last_seen).getTime() : 0;
        if (bTime !== aTime) return bTime - aTime;
        return a.user.id - b.user.id;
      });

      res.json({
        migration_required: false,
        banned_migration_required: bannedMigrationRequired,
        summary,
        accounts,
        banned_devices: activeBannedDevices
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/devices/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرف الجهاز غير صالح' });
      const sb = getSupabase();

      const { data: existing, error: gErr } = await sb.from('user_devices').select('*').eq('id', id).maybeSingle();
      if (gErr && isMissingTableError(gErr)) {
        return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_user_devices.sql أولاً' });
      }
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'سجل الجهاز غير موجود' });

      const updates = {};
      if (req.body?.is_trusted !== undefined) {
        const trusted = Boolean(req.body.is_trusted);
        updates.is_trusted = trusted;
        updates.trusted_by = trusted ? req.user.id : null;
        updates.trusted_at = trusted ? new Date().toISOString() : null;
      }
      if (req.body?.device_name !== undefined) {
        const cleanName = String(req.body.device_name || '').trim().slice(0, 100);
        if (cleanName.length >= 2) updates.device_name = cleanName;
      }
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'لا توجد تعديلات صالحة' });
      }

      const { data: updated, error: uErr } = await sb
        .from('user_devices')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();
      db.throwIfError(uErr);

      const action = updates.is_trusted === true
        ? 'device_trust'
        : updates.is_trusted === false
          ? 'device_untrust'
          : 'device_update';
      await db.logAudit(req.user.id, action, 'user_device', id, {
        user_id: Number(existing.user_id),
        device_name: updated.device_name,
        is_trusted: Boolean(updated.is_trusted)
      });

      const device = formatDevice(updated);
      device.trusted_by_name = device.is_trusted ? req.user.display_name : null;
      res.json({ ok: true, device });
    } catch (err) {
      next(err);
    }
  });

  router.post('/devices/:id/revoke', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرف الجهاز غير صالح' });
      const sb = getSupabase();

      let existing = null;
      const firstTry = await sb.from('user_devices').select('*').eq('id', id).maybeSingle();
      if (firstTry.error && isMissingTableError(firstTry.error)) {
        return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_user_devices.sql أولاً' });
      }
      db.throwIfError(firstTry.error);
      existing = firstTry.data;
      if (!existing) return res.status(404).json({ error: 'سجل الجهاز غير موجود' });

      // Prevent admin from accidentally banning their own current device
      const currentDev = getDeviceInfo(req);
      const isSelfKey = existing.device_key && currentDev.deviceKey && existing.device_key === currentDev.deviceKey;
      const isSelfFp = existing.fingerprint_hash && currentDev.fingerprintHash
        && existing.fingerprint_hash.toLowerCase() === currentDev.fingerprintHash.toLowerCase();
      if (isSelfKey || isSelfFp) {
        return res.status(400).json({ error: 'لا يمكنك طرد أو حظر جهازك الحالي' });
      }

      const reason = String(req.body?.reason || 'تم طرد وحظر هذا الجهاز من دخول الموقع').trim().slice(0, 200);
      let bannedUntil = null;
      if (req.body?.ban_minutes !== undefined) {
        const mins = Math.trunc(Number(req.body.ban_minutes));
        if (Number.isFinite(mins) && mins > 0) {
          bannedUntil = new Date(Date.now() + Math.min(mins, 60 * 24 * 365) * 60000).toISOString();
        }
      }

      const shouldBanDevice = req.body?.ban_device !== false;
      let banRecord = null;
      let bannedMigrationRequired = false;

      if (shouldBanDevice) {
        try {
          banRecord = await banDeviceRecord({
            deviceKey: existing.device_key,
            fingerprintHash: existing.fingerprint_hash || null,
            ipAddress: existing.ip_address || '',
            deviceName: existing.device_name || 'جهاز محظور',
            reason,
            bannedUserId: Number(existing.user_id),
            bannedBy: req.user.id,
            bannedUntil
          });
        } catch (err) {
          if (err?.status === 503) {
            bannedMigrationRequired = true;
          } else {
            throw err;
          }
        }
      }

      const { data: updated, error: uErr } = await sb
        .from('user_devices')
        .update({ is_revoked: true })
        .eq('id', id)
        .select('*')
        .single();
      db.throwIfError(uErr);

      // Kick every user sharing this device_key or fingerprint_hash right away
      const affectedUserIds = new Set([Number(existing.user_id)]);
      try {
        const orFilters = [];
        if (existing.device_key) orFilters.push(`device_key.eq.${existing.device_key}`);
        if (existing.fingerprint_hash) orFilters.push(`fingerprint_hash.eq.${existing.fingerprint_hash}`);
        if (orFilters.length > 0) {
          const { data: peers } = await sb
            .from('user_devices')
            .select('user_id')
            .or(orFilters.join(','));
          for (const p of (peers || [])) {
            if (p.user_id) affectedUserIds.add(Number(p.user_id));
          }
        }
      } catch {}

      const msgText = banRecord ? formatDeviceBanError(banRecord) : reason;
      const tasks = [
        db.logAudit(req.user.id, banRecord ? 'device_ban' : 'device_revoke', 'user_device', id, {
          user_id: Number(existing.user_id),
          device_name: existing.device_name,
          device_key: existing.device_key,
          fingerprint_hash: existing.fingerprint_hash || null,
          reason,
          banned_until: bannedUntil,
          affected_users: Array.from(affectedUserIds)
        })
      ];
      for (const uid of affectedUserIds) {
        tasks.push(
          broadcastUser(uid, 'force:logout', {
            device_key: existing.device_key,
            fingerprint_hash: existing.fingerprint_hash || null,
            device_banned: Boolean(banRecord),
            banned_until: bannedUntil,
            reason: msgText
          })
        );
      }
      await Promise.all(tasks);

      res.json({
        ok: true,
        device: formatDevice(updated),
        ban: banRecord,
        banned_migration_required: bannedMigrationRequired
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/devices/:id/unban', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرف الجهاز غير صالح' });
      const sb = getSupabase();

      const { data: existing, error: gErr } = await sb.from('user_devices').select('*').eq('id', id).maybeSingle();
      if (gErr && isMissingTableError(gErr)) {
        return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_user_devices.sql أولاً' });
      }
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'سجل الجهاز غير موجود' });

      const orFilters = [];
      if (existing.device_key) orFilters.push(`device_key.eq.${existing.device_key}`);
      if (existing.fingerprint_hash) orFilters.push(`fingerprint_hash.eq.${existing.fingerprint_hash}`);

      if (orFilters.length > 0) {
        const { error: banErr } = await sb
          .from('banned_devices')
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq('is_active', true)
          .or(orFilters.join(','));
        if (banErr && isMissingBannedTableError(banErr)) {
          return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_banned_devices.sql أولاً' });
        }
        db.throwIfError(banErr);

        await sb.from('user_devices').update({ is_revoked: false }).or(orFilters.join(','));
      }
      invalidateBannedDevicesCache();

      await db.logAudit(req.user.id, 'device_unban', 'user_device', id, {
        user_id: Number(existing.user_id),
        device_name: existing.device_name,
        device_key: existing.device_key,
        fingerprint_hash: existing.fingerprint_hash || null
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/banned-devices/:banId', requireRole('admin'), async (req, res, next) => {
    try {
      const banId = Number(req.params.banId);
      if (!banId) return res.status(400).json({ error: 'معرف الحظر غير صالح' });
      const sb = getSupabase();

      const { data: existing, error: gErr } = await sb
        .from('banned_devices')
        .select('*')
        .eq('id', banId)
        .maybeSingle();
      if (gErr && isMissingBannedTableError(gErr)) {
        return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_banned_devices.sql أولاً' });
      }
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'سجل حظر الجهاز غير موجود' });

      const { error: uErr } = await sb
        .from('banned_devices')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', banId);
      db.throwIfError(uErr);

      const orFilters = [];
      if (existing.device_key) orFilters.push(`device_key.eq.${existing.device_key}`);
      if (existing.fingerprint_hash) orFilters.push(`fingerprint_hash.eq.${existing.fingerprint_hash}`);
      if (orFilters.length > 0) {
        try {
          await sb.from('user_devices').update({ is_revoked: false }).or(orFilters.join(','));
        } catch (err) {
          if (!isMissingFingerprintColumnError(err)) {
            console.warn('[admin/unban] clear is_revoked failed:', err?.message || err);
          }
        }
      }
      invalidateBannedDevicesCache();

      await db.logAudit(req.user.id, 'device_unban', 'banned_device', banId, {
        device_name: existing.device_name,
        device_key: existing.device_key,
        fingerprint_hash: existing.fingerprint_hash || null
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/devices/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرف الجهاز غير صالح' });
      const sb = getSupabase();

      const { data: existing, error: gErr } = await sb.from('user_devices').select('id, user_id, device_name').eq('id', id).maybeSingle();
      if (gErr && isMissingTableError(gErr)) {
        return res.status(503).json({ error: 'يجب تشغيل ملف الترحيل supabase/migrations/20261225_user_devices.sql أولاً' });
      }
      db.throwIfError(gErr);
      if (!existing) return res.status(404).json({ error: 'سجل الجهاز غير موجود' });

      const { error: dErr } = await sb.from('user_devices').delete().eq('id', id);
      db.throwIfError(dErr);

      await db.logAudit(req.user.id, 'device_delete', 'user_device', id, {
        user_id: Number(existing.user_id),
        device_name: existing.device_name
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createAdminRouter };
