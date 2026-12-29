const express = require('express');
const db = require('../db');
const { getSupabase } = require('../supabase');
const { createAuthMiddleware, hasRole, isBanActive, formatBanError, getRoomChannel, getDmChannel, getUserChannel } = require('../auth');
const {
  broadcastBatch,
  broadcastGlobal,
  broadcastRoom,
  broadcastMessageTarget,
  buildCompactNotifyMessage,
  appendRoomNotifyBatch
} = require('../realtime');
const { decodeDataUrlToBuffer } = require('../payments');
const { getFriendshipStatus, getFriendsCount } = require('./friends');

function sanitizeFilterTerm(str) {
  return String(str || '').replace(/[%_(),.*\\]/g, '').trim().slice(0, 60);
}

function createChatRouter() {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.get('/rooms', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const { data: roomsRaw, error } = await sb
        .from('rooms')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true });
      db.throwIfError(error);

      const roomStats = await Promise.all((roomsRaw || []).map(async room => {
        const [lastRes, countRes] = await Promise.all([
          sb.from('messages')
            .select('content, type, created_at, user_id')
            .eq('room_id', room.id)
            .eq('is_deleted', false)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle(),
          sb.from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('room_id', room.id)
            .eq('is_deleted', false)
        ]);
        return { room, last: lastRes.data || null, count: countRes.count || 0 };
      }));

      const lastAuthorIds = Array.from(new Set(roomStats.map(s => s.last?.user_id).filter(Boolean).map(Number)));
      const authorNameMap = new Map();
      if (lastAuthorIds.length > 0) {
        const { data: authorRows } = await sb.from('users').select('id, display_name').in('id', lastAuthorIds);
        for (const a of authorRows || []) {
          authorNameMap.set(Number(a.id), a.display_name || 'عضو');
        }
      }

      const rooms = roomStats.map(({ room, last, count }) => ({
        ...db.formatRoom(room),
        realtime_channel: getRoomChannel(room.id),
        can_access: hasRole(req.user, room.min_role),
        message_count: count,
        last_message: last ? {
          content: last.content,
          type: last.type,
          created_at: last.created_at,
          display_name: authorNameMap.get(Number(last.user_id)) || 'عضو'
        } : null
      }));

      res.json({ rooms });
    } catch (err) {
      next(err);
    }
  });

  router.get('/rooms/:id/messages', requireAuth, async (req, res, next) => {
    try {
      const roomId = Number(req.params.id);
      const sb = getSupabase();
      const { data: roomRow, error: rErr } = await sb.from('rooms').select('*').eq('id', roomId).maybeSingle();
      db.throwIfError(rErr);
      if (!roomRow) return res.status(404).json({ error: 'الغرفة غير موجودة' });
      if (!hasRole(req.user, roomRow.min_role)) {
        return res.status(403).json({ error: `هذه الغرفة مخصصة لرتبة ${roomRow.min_role} فأعلى` });
      }

      const afterId = Number(req.query.after_id) || 0;
      const beforeId = Number(req.query.before_id) || 0;
      const limit = Math.min(Number(req.query.limit) || 60, 100);

      if (afterId > 0) {
        const { data: newerRows, error: nErr } = await sb
          .from('messages')
          .select('*')
          .eq('room_id', roomId)
          .gt('id', afterId)
          .order('id', { ascending: true })
          .limit(limit);
        db.throwIfError(nErr);
        const messages = await db.formatMessagesBatch(newerRows || []);
        return res.json({
          room: { ...db.formatRoom(roomRow), realtime_channel: getRoomChannel(roomRow.id) },
          messages
        });
      }

      let msgQuery = sb.from('messages').select('*').eq('room_id', roomId);
      if (beforeId > 0) msgQuery = msgQuery.lt('id', beforeId);
      msgQuery = msgQuery.order('id', { ascending: false }).limit(limit);

      const [msgsRes, pinnedRes] = await Promise.all([
        msgQuery,
        sb.from('messages')
          .select('*')
          .eq('room_id', roomId)
          .eq('is_pinned', true)
          .eq('is_deleted', false)
          .order('id', { ascending: false })
          .limit(5)
      ]);
      db.throwIfError(msgsRes.error);
      db.throwIfError(pinnedRes.error);

      const [messages, pinned] = await Promise.all([
        db.formatMessagesBatch((msgsRes.data || []).slice().reverse()),
        db.formatMessagesBatch(pinnedRes.data || [])
      ]);

      res.json({
        room: { ...db.formatRoom(roomRow), realtime_channel: getRoomChannel(roomRow.id) },
        messages,
        pinned
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rooms', requireAuth, async (req, res, next) => {
    try {
      if (!hasRole(req.user, 'moderator')) {
        return res.status(403).json({ error: 'إنشاء الغرف متاح للمشرفين والإدارة فقط' });
      }
      const name = String(req.body.name || '').trim();
      const description = String(req.body.description || '').trim().slice(0, 180);
      const icon = String(req.body.icon || '💬').trim().slice(0, 8);
      const category = ['general', 'tech', 'games', 'vip'].includes(req.body.category) ? req.body.category : 'general';
      const minRole = ['member', 'vip', 'moderator', 'admin'].includes(req.body.min_role) ? req.body.min_role : 'member';
      if (name.length < 2 || name.length > 40) {
        return res.status(400).json({ error: 'اسم الغرفة يجب أن يكون بين حرفين و40 حرفاً' });
      }

      const sb = getSupabase();
      const { data: maxRow } = await sb.from('rooms').select('sort_order').order('sort_order', { ascending: false }).limit(1).maybeSingle();
      const sortOrder = (Number(maxRow?.sort_order) || 0) + 1;
      const slug = `room-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const { data: created, error } = await sb
        .from('rooms')
        .insert({ slug, name, description, icon, category, min_role: minRole, created_by: req.user.id, sort_order: sortOrder })
        .select('*')
        .single();
      db.throwIfError(error);

      const room = { ...db.formatRoom(created), realtime_channel: getRoomChannel(created.id) };
      await Promise.all([
        db.logAudit(req.user.id, 'room_create', 'room', room.id, { name }),
        broadcastGlobal('room:created', room)
      ]);
      res.status(201).json({ room });
    } catch (err) {
      next(err);
    }
  });

  // DM Threads
  router.get('/dm', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const { data: rows, error } = await sb
        .from('dm_threads')
        .select('*')
        .or(`user_a.eq.${req.user.id},user_b.eq.${req.user.id}`)
        .order('updated_at', { ascending: false })
        .order('id', { ascending: false });
      db.throwIfError(error);

      const threadRows = rows || [];
      const otherIds = Array.from(new Set(threadRows.map(t => (Number(t.user_a) === req.user.id ? Number(t.user_b) : Number(t.user_a))).filter(Boolean)));

      const [otherUsersRes, lastMsgs] = await Promise.all([
        otherIds.length
          ? sb.from('users').select(db.USER_SELECT).in('id', otherIds)
          : Promise.resolve({ data: [], error: null }),
        Promise.all(threadRows.map(t =>
          sb.from('messages')
            .select('content, type, created_at, user_id')
            .eq('dm_thread_id', t.id)
            .eq('is_deleted', false)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle()
        ))
      ]);
      db.throwIfError(otherUsersRes.error);

      const formattedOthers = await db.formatUsersBatch(otherUsersRes.data || [], false);
      const otherMap = new Map(formattedOthers.map(u => [u.id, u]));

      const threads = threadRows.map((t, idx) => {
        const otherId = Number(t.user_a) === req.user.id ? Number(t.user_b) : Number(t.user_a);
        return {
          id: Number(t.id),
          realtime_channel: getDmChannel(t.id),
          other_user: otherMap.get(otherId) || null,
          last_message: lastMsgs[idx]?.data || null,
          updated_at: t.updated_at
        };
      });

      res.json({ threads });
    } catch (err) {
      next(err);
    }
  });

  router.post('/dm', requireAuth, async (req, res, next) => {
    try {
      const targetId = Number(req.body.user_id);
      if (!targetId || targetId === req.user.id) {
        return res.status(400).json({ error: 'اختر مستخدماً صالحاً للمحادثة الخاصة' });
      }
      const target = await db.getPublicUserById(targetId, false);
      if (!target) return res.status(404).json({ error: 'المستخدم غير موجود' });

      const [a, b] = req.user.id < targetId ? [req.user.id, targetId] : [targetId, req.user.id];
      const sb = getSupabase();
      let { data: thread, error } = await sb
        .from('dm_threads')
        .select('*')
        .eq('user_a', a)
        .eq('user_b', b)
        .maybeSingle();
      db.throwIfError(error);

      if (!thread) {
        const ins = await sb
          .from('dm_threads')
          .insert({ user_a: a, user_b: b })
          .select('*')
          .single();
        db.throwIfError(ins.error);
        thread = ins.data;
      }

      res.json({
        thread: {
          id: Number(thread.id),
          realtime_channel: getDmChannel(thread.id),
          other_user: target,
          updated_at: thread.updated_at
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/dm/:threadId/messages', requireAuth, async (req, res, next) => {
    try {
      const threadId = Number(req.params.threadId);
      const sb = getSupabase();
      const { data: thread, error: tErr } = await sb.from('dm_threads').select('*').eq('id', threadId).maybeSingle();
      db.throwIfError(tErr);
      if (!thread || (Number(thread.user_a) !== req.user.id && Number(thread.user_b) !== req.user.id)) {
        return res.status(404).json({ error: 'المحادثة غير موجودة' });
      }

      const afterId = Number(req.query.after_id) || 0;
      const limit = Math.min(Number(req.query.limit) || 80, 100);

      if (afterId > 0) {
        const { data: newerRows, error: nErr } = await sb
          .from('messages')
          .select('*')
          .eq('dm_thread_id', threadId)
          .gt('id', afterId)
          .order('id', { ascending: true })
          .limit(limit);
        db.throwIfError(nErr);
        const messages = await db.formatMessagesBatch(newerRows || []);
        return res.json({
          thread: {
            ...thread,
            id: Number(thread.id),
            realtime_channel: getDmChannel(thread.id)
          },
          messages
        });
      }

      const otherId = Number(thread.user_a) === req.user.id ? Number(thread.user_b) : Number(thread.user_a);
      const [msgsRes, other] = await Promise.all([
        sb.from('messages').select('*').eq('dm_thread_id', threadId).order('id', { ascending: false }).limit(limit),
        db.getPublicUserById(otherId, false)
      ]);
      db.throwIfError(msgsRes.error);

      const messages = await db.formatMessagesBatch((msgsRes.data || []).slice().reverse());
      res.json({
        thread: {
          ...thread,
          id: Number(thread.id),
          realtime_channel: getDmChannel(thread.id),
          other_user: other
        },
        messages
      });
    } catch (err) {
      next(err);
    }
  });

  // Send message (replaces Socket.IO message:send)
  router.post('/messages', requireAuth, async (req, res, next) => {
    try {
      const userRow = req.user;
      if (!userRow || isBanActive(userRow)) {
        return res.status(403).json({ error: userRow ? formatBanError(userRow) : 'حسابك محظور أو غير متاح' });
      }
      if (userRow.muted_until && new Date(userRow.muted_until).getTime() > Date.now()) {
        return res.status(403).json({ error: `تم كتمك مؤقتاً حتى ${new Date(userRow.muted_until).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` });
      }

      const roomId = req.body?.room_id ? Number(req.body.room_id) : null;
      const dmThreadId = req.body?.dm_thread_id ? Number(req.body.dm_thread_id) : null;
      const replyToId = req.body?.reply_to_id ? Number(req.body.reply_to_id) : null;

      if ((!roomId && !dmThreadId) || (roomId && dmThreadId)) {
        return res.status(400).json({ error: 'وجهة الرسالة غير محددة' });
      }

      const content = String(req.body?.content || '').trim();
      if (!content) return res.status(400).json({ error: 'لا يمكن إرسال رسالة فارغة' });

      const sb = getSupabase();
      const [settings, targetRes, replyRes] = await Promise.all([
        db.getSettings(),
        roomId
          ? sb.from('rooms').select('*').eq('id', roomId).maybeSingle()
          : sb.from('dm_threads').select('*').eq('id', dmThreadId).maybeSingle(),
        replyToId
          ? sb.from('messages').select('id, user_id, content, type, is_deleted').eq('id', replyToId).maybeSingle()
          : Promise.resolve({ data: null, error: null })
      ]);

      if (settings.maintenance_mode === '1' && !['admin', 'owner'].includes(userRow.role)) {
        return res.status(503).json({ error: 'الموقع في وضع الصيانة حالياً' });
      }

      const maxLen = Number(settings.max_message_length) || 1000;
      if (content.length > maxLen) return res.status(400).json({ error: `الرسالة أطول من الحد المسموح (${maxLen} حرف)` });

      let room = null;
      let thread = null;
      if (roomId) {
        room = targetRes.data;
        if (!room) return res.status(404).json({ error: 'الغرفة غير موجودة' });
        if (!hasRole(userRow, room.min_role)) return res.status(403).json({ error: 'ليس لديك صلاحية الكتابة في هذه الغرفة' });
        if (room.is_locked && !hasRole(userRow, 'moderator')) {
          return res.status(403).json({ error: 'هذه الغرفة مقفلة مؤقتاً من قبل الإدارة' });
        }
        // Persistent DB-backed slow mode (works reliably across all Vercel serverless instances)
        if (Number(room.slow_mode_seconds) > 0 && !hasRole(userRow, 'moderator')) {
          const { data: recentMsg } = await sb
            .from('messages')
            .select('created_at')
            .eq('room_id', roomId)
            .eq('user_id', req.user.id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (recentMsg?.created_at) {
            const elapsed = (Date.now() - new Date(recentMsg.created_at).getTime()) / 1000;
            if (elapsed < room.slow_mode_seconds) {
              return res.status(429).json({
                error: `الوضع البطيء مفعّل — انتظر ${Math.ceil(room.slow_mode_seconds - elapsed)} ثانية`
              });
            }
          }
        }
      } else if (dmThreadId) {
        thread = targetRes.data;
        if (!thread || (Number(thread.user_a) !== req.user.id && Number(thread.user_b) !== req.user.id)) {
          return res.status(404).json({ error: 'المحادثة غير موجودة' });
        }
      }

      const nowMs = Date.now();
      const cooldownMs = Math.max(0, Number(settings.message_coin_cooldown_sec) || 8) * 1000;
      const coinReward = room
        ? (room.coin_reward !== null && room.coin_reward !== undefined ? Number(room.coin_reward) : Number(settings.coins_per_message) || 0)
        : Math.max(1, Math.floor((Number(settings.coins_per_message) || 0) / 2));

      const [rpcRes, replyAuthor] = await Promise.all([
        sb.rpc('send_message_atomic', {
          p_user_id: req.user.id,
          p_room_id: roomId,
          p_dm_thread_id: dmThreadId,
          p_content: content,
          p_reply_to_id: replyToId,
          p_coin_reward: coinReward,
          p_cooldown_ms: cooldownMs,
          p_now_ms: nowMs,
          p_reward_reason: room ? `مكافأة رسالة في ${room.name}` : 'مكافأة تفاعل في رسالة خاصة'
        }),
        replyRes.data
          ? (Number(replyRes.data.user_id) === req.user.id
            ? Promise.resolve({ display_name: userRow.display_name, username: userRow.username })
            : sb.from('users').select('display_name, username').eq('id', Number(replyRes.data.user_id)).maybeSingle().then(r => r.data))
          : Promise.resolve(null)
      ]);
      if (rpcRes.error) throw new Error(rpcRes.error.message);

      const result = rpcRes.data || {};
      const earnedCoins = Number(result.earned_coins) || 0;
      const newCoins = Number(result.coins) || 0;
      const nextXp = (Number(userRow.xp) || 0) + 10;
      const nextLevel = Math.max(1, Math.floor(nextXp / 100) + 1);
      const authorPublic = {
        ...db.toPublicAuthor(userRow),
        coins: newCoins,
        xp: nextXp,
        level: nextLevel,
        messages_count: (Number(userRow.messages_count) || 0) + 1
      };

      const replyTo = replyRes.data
        ? {
            id: Number(replyRes.data.id),
            content: replyRes.data.is_deleted ? 'تم حذف هذه الرسالة' : String(replyRes.data.content || '').slice(0, 120),
            type: replyRes.data.type,
            display_name: replyAuthor?.display_name || 'عضو',
            username: replyAuthor?.username || ''
          }
        : null;

      const message = {
        id: Number(result.message_id),
        room_id: roomId || null,
        dm_thread_id: dmThreadId || null,
        user_id: req.user.id,
        author: authorPublic,
        content,
        type: 'text',
        metadata: {},
        reply_to_id: replyToId || null,
        reply_to: replyTo,
        is_deleted: false,
        is_pinned: false,
        created_at: new Date(nowMs).toISOString(),
        edited_at: null,
        reactions: []
      };

      const batch = [{
        topic: roomId ? getRoomChannel(roomId) : getDmChannel(dmThreadId),
        event: 'message:new',
        payload: message
      }];

      if (roomId && room) {
        await appendRoomNotifyBatch(batch, sb, room, message);
      } else if (dmThreadId && thread) {
        const otherId = Number(thread.user_a) === req.user.id ? Number(thread.user_b) : Number(thread.user_a);
        const notifyPayload = {
          thread_id: dmThreadId,
          message: buildCompactNotifyMessage(message)
        };
        batch.push({ topic: getUserChannel(otherId), event: 'dm:notify', payload: notifyPayload });
        batch.push({ topic: getUserChannel(req.user.id), event: 'dm:notify', payload: notifyPayload });
      }
      if (earnedCoins > 0) {
        batch.push({
          topic: getUserChannel(req.user.id),
          event: 'coins:updated',
          payload: { coins: newCoins, delta: earnedCoins, reason: 'مكافأة تفاعل', silent: true }
        });
      }
      await broadcastBatch(batch);

      res.status(201).json({ ok: true, message, earned_coins: earnedCoins, coins: newCoins });
    } catch (err) {
      next(err);
    }
  });

  // Edit own text message (replaces Socket.IO message:edit)
  router.patch('/messages/:id', requireAuth, async (req, res, next) => {
    try {
      const msgId = Number(req.params.id);
      const clean = String(req.body?.content || '').trim();
      if (!msgId || !clean) return res.status(400).json({ error: 'النص فارغ' });

      const sb = getSupabase();
      const { data: msg, error: gErr } = await sb.from('messages').select('*').eq('id', msgId).maybeSingle();
      db.throwIfError(gErr);
      if (!msg || Number(msg.user_id) !== req.user.id || msg.type !== 'text' || msg.is_deleted) {
        return res.status(403).json({ error: 'لا يمكنك تعديل هذه الرسالة' });
      }

      const settings = await db.getSettings();
      const maxLen = Number(settings.max_message_length) || 1000;
      const { data: updatedRow, error: uErr } = await sb
        .from('messages')
        .update({ content: clean.slice(0, maxLen), edited_at: new Date().toISOString() })
        .eq('id', msgId)
        .select('*')
        .single();
      db.throwIfError(uErr);

      const updated = await db.formatMessage(updatedRow);
      await broadcastMessageTarget(updated, 'message:updated', updated);
      res.json({ ok: true, message: updated });
    } catch (err) {
      next(err);
    }
  });

  // Toggle emoji reaction (replaces Socket.IO message:react)
  router.post('/messages/:id/react', requireAuth, async (req, res, next) => {
    try {
      const msgId = Number(req.params.id);
      const cleanEmoji = String(req.body?.emoji || '').trim().slice(0, 12);
      if (!msgId || !cleanEmoji) return res.status(400).json({ error: 'بيانات غير صالحة' });

      const sb = getSupabase();
      const { data: msg, error: gErr } = await sb.from('messages').select('*').eq('id', msgId).maybeSingle();
      db.throwIfError(gErr);
      if (!msg || msg.is_deleted) return res.status(404).json({ error: 'الرسالة غير موجودة' });

      if (msg.room_id) {
        const { data: room } = await sb.from('rooms').select('min_role').eq('id', msg.room_id).maybeSingle();
        if (!room || !hasRole(req.user, room.min_role)) {
          return res.status(403).json({ error: 'ليس لديك صلاحية التفاعل في هذه الغرفة' });
        }
      } else if (msg.dm_thread_id) {
        const { data: thread } = await sb.from('dm_threads').select('user_a, user_b').eq('id', msg.dm_thread_id).maybeSingle();
        if (!thread || (Number(thread.user_a) !== req.user.id && Number(thread.user_b) !== req.user.id)) {
          return res.status(403).json({ error: 'ليس لديك صلاحية التفاعل في هذه المحادثة' });
        }
      }

      const { error: rpcErr } = await sb.rpc('toggle_reaction_atomic', {
        p_message_id: msgId,
        p_user_id: req.user.id,
        p_emoji: cleanEmoji
      });
      if (rpcErr) throw new Error(rpcErr.message);

      const formatted = await db.formatMessage(msg);
      await broadcastMessageTarget(formatted, 'message:updated', formatted);
      res.json({ ok: true, message: formatted });
    } catch (err) {
      next(err);
    }
  });

  // Delete message
  router.delete('/messages/:id', requireAuth, async (req, res, next) => {
    try {
      const msgId = Number(req.params.id);
      const sb = getSupabase();
      const { data: msg, error: gErr } = await sb.from('messages').select('*').eq('id', msgId).maybeSingle();
      db.throwIfError(gErr);
      if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });

      const isOwner = Number(msg.user_id) === req.user.id;
      const isMod = hasRole(req.user, 'moderator');
      if (!isOwner && !isMod) {
        return res.status(403).json({ error: 'لا يمكنك حذف هذه الرسالة' });
      }
      const { error: uErr } = await sb.from('messages').update({ is_deleted: true, content: '' }).eq('id', msgId);
      db.throwIfError(uErr);

      const tasks = [
        broadcastMessageTarget(msg, 'message:deleted', {
          id: msgId,
          room_id: msg.room_id ? Number(msg.room_id) : null,
          dm_thread_id: msg.dm_thread_id ? Number(msg.dm_thread_id) : null
        })
      ];
      if (!isOwner) {
        tasks.push(db.logAudit(req.user.id, 'message_delete', 'message', msgId, { room_id: msg.room_id, author_id: msg.user_id }));
      }
      await Promise.all(tasks);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Pin message
  router.post('/messages/:id/pin', requireAuth, async (req, res, next) => {
    try {
      if (!hasRole(req.user, 'moderator')) {
        return res.status(403).json({ error: 'تثبيت الرسائل متاح للمشرفين والإدارة فقط' });
      }
      const msgId = Number(req.params.id);
      const sb = getSupabase();
      const { data: msg, error: gErr } = await sb.from('messages').select('*').eq('id', msgId).maybeSingle();
      db.throwIfError(gErr);
      if (!msg || !msg.room_id) return res.status(404).json({ error: 'الرسالة غير موجودة' });

      const { data: updatedRow, error: uErr } = await sb
        .from('messages')
        .update({ is_pinned: !msg.is_pinned })
        .eq('id', msgId)
        .select('*')
        .single();
      db.throwIfError(uErr);

      const formatted = await db.formatMessage(updatedRow);
      await broadcastRoom(Number(msg.room_id), 'message:updated', formatted);
      res.json({ message: formatted });
    } catch (err) {
      next(err);
    }
  });

  // Users directory (online status comes live from Supabase Realtime Presence on client)
  router.get('/users', requireAuth, async (req, res, next) => {
    try {
      const q = sanitizeFilterTerm(req.query.q || '');
      const sb = getSupabase();
      let query = sb.from('users').select(db.USER_SELECT);
      if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
      const { data: rows, error } = await query.order('level', { ascending: false }).order('id', { ascending: true }).limit(50);
      db.throwIfError(error);

      const recentThreshold = Date.now() - 1000 * 60 * 2;
      const users = (await db.formatUsersBatch(rows || [], false)).map(u => ({
        ...u,
        online: u.last_seen ? new Date(u.last_seen).getTime() > recentThreshold : false
      }));
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  async function serveUserMedia(req, res, next, kind) {
    try {
      const userId = Number(req.params.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ error: 'معرّف المستخدم غير صالح' });
      }
      const dataCol = kind === 'avatar' ? 'avatar_data' : 'cover_data';
      const mimeCol = kind === 'avatar' ? 'avatar_mime' : 'cover_mime';
      const sb = getSupabase();
      const { data: row, error } = await sb
        .from('users')
        .select(`${dataCol}, ${mimeCol}`)
        .eq('id', userId)
        .maybeSingle();
      db.throwIfError(error);
      if (!row || !row[dataCol]) {
        return res.status(404).end();
      }
      const decoded = decodeDataUrlToBuffer(row[dataCol], row[mimeCol] || 'image/jpeg');
      if (!decoded) {
        return res.status(404).end();
      }
      res.setHeader('Content-Type', decoded.mime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(decoded.buffer);
    } catch (err) {
      next(err);
    }
  }

  router.get('/users/:id/avatar', (req, res, next) => serveUserMedia(req, res, next, 'avatar'));
  router.get('/users/:id/cover', (req, res, next) => serveUserMedia(req, res, next, 'cover'));

  router.get('/users/:id', requireAuth, async (req, res, next) => {
    try {
      const targetId = Number(req.params.id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'معرّف المستخدم غير صالح' });
      }
      const [user, friendship, friendsCount] = await Promise.all([
        db.getPublicUserById(targetId, false),
        getFriendshipStatus(req.user.id, targetId).catch(() => ({ status: 'none', request_id: null, since: null })),
        getFriendsCount(targetId).catch(() => 0)
      ]);
      if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
      const online = user.last_seen ? new Date(user.last_seen).getTime() > (Date.now() - 1000 * 60 * 2) : false;
      res.json({
        user: {
          ...user,
          online,
          friends_count: friendsCount,
          friendship
        }
      });
    } catch (err) {
      next(err);
    }
  });

  // Reports
  router.post('/reports', requireAuth, async (req, res, next) => {
    try {
      const reportedUserId = Number(req.body.reported_user_id) || null;
      const messageId = Number(req.body.message_id) || null;
      const roomId = Number(req.body.room_id) || null;
      const reason = String(req.body.reason || '').trim().slice(0, 80);
      const details = String(req.body.details || '').trim().slice(0, 400);
      if (!reason) {
        return res.status(400).json({ error: 'اختر سبب البلاغ' });
      }
      const sb = getSupabase();
      const { data, error } = await sb
        .from('reports')
        .insert({
          reporter_id: req.user.id,
          reported_user_id: reportedUserId,
          message_id: messageId,
          room_id: roomId,
          reason,
          details
        })
        .select('id')
        .single();
      db.throwIfError(error);
      res.status(201).json({ ok: true, id: Number(data.id) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createChatRouter };
