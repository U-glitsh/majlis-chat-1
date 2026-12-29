const express = require('express');
const db = require('../db');
const { getSupabase } = require('../supabase');
const { createAuthMiddleware, hasRole, getUserChannel, getRoomChannel, getDmChannel } = require('../auth');
const { GLOBAL_CHANNEL, broadcastBatch, broadcastGlobal, buildCompactNotifyMessage, appendRoomNotifyBatch } = require('../realtime');
const {
  ALLOWED_PAYMENT_METHODS,
  validateEgyptianPhone,
  validateScreenshotDataUrl,
  getWalletMethods,
  getPaymentMethodLabel,
  formatCoinPackage,
  decodeDataUrlToBuffer
} = require('../payments');

const EQUIP_COLUMN = {
  theme: 'active_theme_id',
  frame: 'equipped_frame_id',
  badge: 'equipped_badge_id',
  bubble: 'equipped_bubble_id',
  name_color: 'equipped_name_color_id'
};

function createStoreRouter() {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.get('/items', requireAuth, async (req, res, next) => {
    try {
      const category = req.query.category ? String(req.query.category) : '';
      const sb = getSupabase();
      let itemsQuery = sb.from('store_items').select('*').eq('is_active', true);
      if (category && category !== 'all') {
        itemsQuery = itemsQuery.eq('category', category).order('sort_order', { ascending: true }).order('price', { ascending: true });
      } else {
        itemsQuery = itemsQuery.order('category', { ascending: true }).order('sort_order', { ascending: true }).order('price', { ascending: true });
      }

      const [invRes, itemsRes, userRes] = await Promise.all([
        sb.from('user_inventory').select('item_id').eq('user_id', req.user.id),
        itemsQuery,
        sb.from('users').select('coins, active_theme_id, equipped_frame_id, equipped_badge_id, equipped_bubble_id, equipped_name_color_id').eq('id', req.user.id).single()
      ]);
      db.throwIfError(invRes.error);
      db.throwIfError(itemsRes.error);
      db.throwIfError(userRes.error);

      const ownedSet = new Set((invRes.data || []).map(r => Number(r.item_id)));
      const userRow = userRes.data;
      const items = (itemsRes.data || []).map(r => {
        const h = db.hydrateItem(r);
        const col = EQUIP_COLUMN[h.category];
        return {
          ...h,
          owned: h.category !== 'gift' && (h.is_free || ownedSet.has(h.id)),
          equipped: Boolean(col && Number(userRow[col]) === h.id)
        };
      });

      res.json({ items, coins: Number(userRow.coins) || 0 });
    } catch (err) {
      next(err);
    }
  });

  router.get('/inventory', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const [userRes, invRes] = await Promise.all([
        sb.from('users').select('active_theme_id, equipped_frame_id, equipped_badge_id, equipped_bubble_id, equipped_name_color_id').eq('id', req.user.id).single(),
        sb.from('user_inventory')
          .select('purchased_at, price_paid, store_items(*)')
          .eq('user_id', req.user.id)
          .order('purchased_at', { ascending: false })
      ]);
      db.throwIfError(userRes.error);
      db.throwIfError(invRes.error);

      const userRow = userRes.data;
      const items = (invRes.data || [])
        .filter(r => r.store_items)
        .map(r => {
          const h = db.hydrateItem(r.store_items);
          const col = EQUIP_COLUMN[h.category];
          return {
            ...h,
            purchased_at: r.purchased_at,
            price_paid: Number(r.price_paid) || 0,
            owned: true,
            equipped: Boolean(col && Number(userRow[col]) === h.id)
          };
        });

      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/purchase', requireAuth, async (req, res) => {
    try {
      const itemId = Number(req.body.item_id);
      if (!itemId) return res.status(400).json({ error: 'معرّف العنصر غير صالح' });
      const sb = getSupabase();

      const item = await db.getItemById(itemId);
      if (!item || !item.is_active) return res.status(404).json({ error: 'العنصر غير متاح في المتجر' });

      const { data, error } = await sb.rpc('purchase_store_item', {
        p_user_id: req.user.id,
        p_item_id: itemId,
        p_auto_equip: req.body.auto_equip !== false
      });
      if (error) throw new Error(error.message);

      const coins = Number(data.coins);
      const price = Number(data.price);
      const updatedPrivate = await db.getPublicUserById(req.user.id, true);
      const updatedPublic = db.toPublicAuthor(updatedPrivate);

      await broadcastBatch([
        {
          topic: getUserChannel(req.user.id),
          event: 'coins:updated',
          payload: { coins, delta: -price, reason: `شراء ${item.name}` }
        },
        {
          topic: GLOBAL_CHANNEL,
          event: 'user:updated',
          payload: updatedPublic
        }
      ]);

      res.json({ ok: true, item, coins, user: updatedPrivate });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/equip', requireAuth, async (req, res, next) => {
    try {
      const category = String(req.body.category || '');
      const col = EQUIP_COLUMN[category];
      if (!col) return res.status(400).json({ error: 'فئة غير صالحة' });

      const sb = getSupabase();
      const itemId = req.body.item_id ? Number(req.body.item_id) : null;

      if (itemId === null) {
        if (category === 'theme') {
          const settings = await db.getSettings();
          const def = (await db.getItemBySku(settings.default_theme_sku)) || (await db.getItemBySku('theme_slate_teal'));
          const { error } = await sb.from('users').update({ active_theme_id: def?.id || null }).eq('id', req.user.id);
          db.throwIfError(error);
        } else {
          const { error } = await sb.from('users').update({ [col]: null }).eq('id', req.user.id);
          db.throwIfError(error);
        }
        const [updatedPrivate, updatedPublic] = await Promise.all([
          db.getPublicUserById(req.user.id, true),
          db.getPublicUserById(req.user.id, false)
        ]);
        await broadcastGlobal('user:updated', updatedPublic);
        return res.json({ ok: true, user: updatedPrivate });
      }

      const item = await db.getItemById(itemId);
      if (!item || item.category !== category) {
        return res.status(404).json({ error: 'العنصر غير موجود' });
      }

      if (!item.is_free) {
        const { data: inv, error: invErr } = await sb
          .from('user_inventory')
          .select('id')
          .eq('user_id', req.user.id)
          .eq('item_id', item.id)
          .maybeSingle();
        db.throwIfError(invErr);
        if (!inv) {
          return res.status(403).json({ error: 'يجب شراء هذا العنصر من المتجر أولاً' });
        }
      }

      const { error } = await sb.from('users').update({ [col]: item.id }).eq('id', req.user.id);
      db.throwIfError(error);

      const [updatedPrivate, updatedPublic] = await Promise.all([
        db.getPublicUserById(req.user.id, true),
        db.getPublicUserById(req.user.id, false)
      ]);
      await broadcastGlobal('user:updated', updatedPublic);
      res.json({ ok: true, user: updatedPrivate });
    } catch (err) {
      next(err);
    }
  });

  router.post('/send-gift', requireAuth, async (req, res) => {
    try {
      const itemId = Number(req.body.item_id);
      const recipientId = Number(req.body.recipient_id);
      const roomId = req.body.room_id ? Number(req.body.room_id) : null;
      const dmThreadId = req.body.dm_thread_id ? Number(req.body.dm_thread_id) : null;
      const note = String(req.body.note || '').trim().slice(0, 120);

      const sb = getSupabase();
      const [gift, recipientRes] = await Promise.all([
        db.getItemById(itemId),
        sb.from('users').select('id, display_name').eq('id', recipientId).maybeSingle()
      ]);
      if (!gift || gift.category !== 'gift' || !gift.is_active) {
        return res.status(404).json({ error: 'الهدية غير متوفرة' });
      }
      if (!recipientRes.data) {
        return res.status(404).json({ error: 'المستلم غير موجود' });
      }

      if (dmThreadId) {
        const { data: thread } = await sb.from('dm_threads').select('user_a, user_b').eq('id', dmThreadId).maybeSingle();
        if (!thread || (Number(thread.user_a) !== req.user.id && Number(thread.user_b) !== req.user.id)) {
          return res.status(403).json({ error: 'المحادثة غير متاحة' });
        }
      }

      const { data, error } = await sb.rpc('send_gift', {
        p_sender_id: req.user.id,
        p_recipient_id: recipientId,
        p_item_id: itemId,
        p_room_id: roomId,
        p_dm_thread_id: dmThreadId,
        p_note: note
      });
      if (error) throw new Error(error.message);

      const senderBalance = Number(data.sender_balance);
      const recipientBalance = Number(data.recipient_balance);
      const rewardCoins = Number(data.reward_coins);

      const msgRes = await sb.from('messages').select('*').eq('id', Number(data.message_id)).single();
      db.throwIfError(msgRes.error);
      const message = await db.formatMessage(msgRes.data);

      const giftBatch = [
        {
          topic: getUserChannel(req.user.id),
          event: 'coins:updated',
          payload: {
            coins: senderBalance,
            delta: -gift.price,
            reason: `هدية إلى ${recipientRes.data.display_name}`
          }
        },
        {
          topic: getUserChannel(recipientId),
          event: 'coins:updated',
          payload: {
            coins: recipientBalance,
            delta: rewardCoins,
            reason: `🎁 استلمت ${gift.name} من ${req.user.display_name}`,
            notify_skip: Boolean(message.room_id || message.dm_thread_id)
          }
        }
      ];
      if (message.room_id || message.dm_thread_id) {
        giftBatch.unshift({
          topic: message.room_id ? getRoomChannel(message.room_id) : getDmChannel(message.dm_thread_id),
          event: 'message:new',
          payload: message
        });
      }
      if (message.room_id) {
        const { data: roomRow } = await sb.from('rooms').select('id, name, min_role').eq('id', Number(message.room_id)).maybeSingle();
        if (roomRow) await appendRoomNotifyBatch(giftBatch, sb, roomRow, message);
      } else if (message.dm_thread_id) {
        const notifyPayload = {
          thread_id: Number(message.dm_thread_id),
          message: buildCompactNotifyMessage(message)
        };
        giftBatch.push({ topic: getUserChannel(recipientId), event: 'dm:notify', payload: notifyPayload });
        if (recipientId !== req.user.id) {
          giftBatch.push({ topic: getUserChannel(req.user.id), event: 'dm:notify', payload: notifyPayload });
        }
      }
      await broadcastBatch(giftBatch);

      res.json({ ok: true, coins: senderBalance, message, reward_coins: rewardCoins });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // COIN PURCHASE VIA EGYPTIAN MOBILE WALLETS (Vodafone Cash / Orange Cash)
  router.get('/coin-packages', requireAuth, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const sb = getSupabase();
      const [settings, pkgRes, myReqsRes] = await Promise.all([
        db.getSettings({ fresh: true }),
        sb.from('coin_packages')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('price_egp', { ascending: true }),
        sb.from('coin_purchase_requests')
          .select('id, package_id, package_name, coins_amount, price_egp, payment_method, target_wallet_number, sender_phone, screenshot_mime, screenshot_size, notes, status, review_note, reviewed_at, created_at')
          .eq('user_id', req.user.id)
          .order('id', { ascending: false })
          .limit(20)
      ]);
      db.throwIfError(pkgRes.error);
      db.throwIfError(myReqsRes.error);

      const enabled = settings.coin_purchase_enabled !== '0' && settings.coin_purchase_enabled !== false;
      const wallets = getWalletMethods(settings);
      const packages = (pkgRes.data || []).map(formatCoinPackage);
      const myRequests = (myReqsRes.data || []).map(r => ({
        ...r,
        id: Number(r.id),
        package_id: r.package_id ? Number(r.package_id) : null,
        coins_amount: Number(r.coins_amount) || 0,
        price_egp: Number(r.price_egp) || 0,
        payment_method_label: getPaymentMethodLabel(r.payment_method),
        screenshot_url: `/api/store/coin-requests/${Number(r.id)}/screenshot`
      }));

      res.json({ enabled, wallets, packages, my_requests: myRequests });
    } catch (err) {
      next(err);
    }
  });

  router.post('/coin-purchase', requireAuth, async (req, res, next) => {
    try {
      const settings = await db.getSettings({ fresh: true });
      if (settings.coin_purchase_enabled === '0' || settings.coin_purchase_enabled === false) {
        return res.status(403).json({ error: 'شراء العملات متوقف مؤقتاً من قبل الإدارة' });
      }

      const packageId = Number(req.body?.package_id);
      if (!Number.isInteger(packageId) || packageId <= 0) {
        return res.status(400).json({ error: 'اختر باقة عملات صالحة أولاً' });
      }

      const paymentMethod = String(req.body?.payment_method || '').trim();
      if (!ALLOWED_PAYMENT_METHODS[paymentMethod]) {
        return res.status(400).json({ error: 'اختر محفظة دفع صالحة (فودافون كاش أو أورنج كاش)' });
      }

      const phoneCheck = validateEgyptianPhone(req.body?.sender_phone);
      if (!phoneCheck.valid) {
        return res.status(400).json({ error: phoneCheck.error });
      }

      const shotCheck = validateScreenshotDataUrl(req.body?.screenshot);
      if (!shotCheck.valid) {
        return res.status(400).json({ error: shotCheck.error });
      }

      const notes = String(req.body?.notes || '').trim().slice(0, 240);
      const sb = getSupabase();

      const [pkgRes, pendingCountRes] = await Promise.all([
        sb.from('coin_packages').select('*').eq('id', packageId).eq('is_active', true).maybeSingle(),
        sb.from('coin_purchase_requests').select('id', { count: 'exact', head: true }).eq('user_id', req.user.id).eq('status', 'pending')
      ]);
      db.throwIfError(pkgRes.error);
      db.throwIfError(pendingCountRes.error);

      if (!pkgRes.data) {
        return res.status(404).json({ error: 'الباقة المختارة غير متاحة حالياً' });
      }
      if ((pendingCountRes.count || 0) >= 5) {
        return res.status(429).json({ error: 'لديك 5 طلبات قيد المراجعة بالفعل — يرجى انتظار اعتمادها قبل إرسال طلب جديد' });
      }

      const pkg = formatCoinPackage(pkgRes.data);
      const wallets = getWalletMethods(settings);
      const chosenWallet = wallets.find(w => w.id === paymentMethod);
      const targetWalletNumber = chosenWallet?.number || ALLOWED_PAYMENT_METHODS[paymentMethod].default_number;

      const { data: inserted, error: insErr } = await sb
        .from('coin_purchase_requests')
        .insert({
          user_id: req.user.id,
          package_id: pkg.id,
          package_name: pkg.name,
          coins_amount: pkg.total_coins,
          price_egp: pkg.price_egp,
          payment_method: paymentMethod,
          target_wallet_number: targetWalletNumber,
          sender_phone: phoneCheck.phone,
          screenshot_data: shotCheck.dataUrl,
          screenshot_mime: shotCheck.mime,
          screenshot_size: shotCheck.size,
          notes,
          status: 'pending'
        })
        .select('id, package_id, package_name, coins_amount, price_egp, payment_method, target_wallet_number, sender_phone, screenshot_mime, screenshot_size, notes, status, review_note, reviewed_at, created_at')
        .single();
      db.throwIfError(insErr);

      await db.logAudit(req.user.id, 'coin_purchase_submitted', 'coin_request', inserted.id, {
        package_name: pkg.name,
        coins_amount: pkg.total_coins,
        price_egp: pkg.price_egp,
        payment_method: paymentMethod,
        sender_phone: phoneCheck.phone
      });

      // Notify admins/owners privately (without leaking phone/receipt on global channel)
      try {
        const { data: adminRows } = await sb
          .from('users')
          .select('id')
          .in('role', ['admin', 'owner'])
          .eq('is_banned', false);
        if (adminRows?.length) {
          await Promise.all(adminRows.map(a =>
            broadcastUser(Number(a.id), 'coin_request:new', {
              request_id: Number(inserted.id),
              user_display_name: req.user.display_name || req.user.username,
              package_name: pkg.name,
              coins_amount: pkg.total_coins,
              price_egp: pkg.price_egp
            })
          ));
        }
      } catch {}

      res.status(201).json({
        ok: true,
        request: {
          ...inserted,
          id: Number(inserted.id),
          package_id: inserted.package_id ? Number(inserted.package_id) : null,
          coins_amount: Number(inserted.coins_amount) || 0,
          price_egp: Number(inserted.price_egp) || 0,
          payment_method_label: getPaymentMethodLabel(inserted.payment_method),
          screenshot_url: `/api/store/coin-requests/${Number(inserted.id)}/screenshot`
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/coin-requests/:id/screenshot', requireAuth, async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
      }
      const sb = getSupabase();
      const { data, error } = await sb
        .from('coin_purchase_requests')
        .select('id, user_id, screenshot_data, screenshot_mime')
        .eq('id', id)
        .maybeSingle();
      db.throwIfError(error);
      if (!data) {
        return res.status(404).json({ error: 'الطلب غير موجود' });
      }

      const isOwner = Number(data.user_id) === req.user.id;
      const isAdminUser = hasRole(req.user, 'admin');
      if (!isOwner && !isAdminUser) {
        return res.status(403).json({ error: 'غير مصرح لك بعرض هذا الإيصال' });
      }

      const decoded = decodeDataUrlToBuffer(data.screenshot_data, data.screenshot_mime);
      if (!decoded) {
        return res.status(404).json({ error: 'صورة الإيصال غير صالحة أو مفقودة' });
      }

      res.setHeader('Content-Type', decoded.mime);
      res.setHeader('Content-Length', decoded.buffer.length);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(decoded.buffer);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createStoreRouter };
