const express = require('express');
const db = require('../db');
const { getSupabase } = require('../supabase');
const { createAuthMiddleware, getUserChannel } = require('../auth');
const { broadcastBatch } = require('../realtime');

function sanitizeFilterTerm(str) {
  return String(str || '').replace(/[%_(),.*\\]/g, '').trim().slice(0, 60);
}

function isUserOnline(lastSeen) {
  return lastSeen ? new Date(lastSeen).getTime() > (Date.now() - 1000 * 60 * 2) : false;
}

function toFriendBrief(row) {
  if (!row) return null;
  const uid = Number(row.id);
  const avatarTs = row.avatar_updated_at ? new Date(row.avatar_updated_at).getTime() : 0;
  return {
    id: uid,
    username: row.username,
    display_name: row.display_name,
    role: row.role || 'member',
    bio: row.bio || '',
    avatar_color: row.avatar_color || '#14b8a6',
    avatar_url: avatarTs && !Number.isNaN(avatarTs) ? `/api/users/${uid}/avatar?v=${avatarTs}` : null,
    level: Number(row.level) || 1,
    online: isUserOnline(row.last_seen),
    last_seen: row.last_seen || null
  };
}

/**
 * Returns the friendship status between viewerId and targetId.
 * Safe to call from /api/users/:id as well as /api/friends/status/:userId.
 */
async function getFriendshipStatus(viewerId, targetId) {
  const me = Number(viewerId);
  const other = Number(targetId);
  if (!Number.isInteger(me) || !Number.isInteger(other) || me <= 0 || other <= 0) {
    return { status: 'none', request_id: null, since: null };
  }
  if (me === other) {
    return { status: 'self', request_id: null, since: null };
  }
  const sb = getSupabase();
  const { data: row, error } = await sb
    .from('friend_requests')
    .select('id, requester_id, recipient_id, state, created_at, updated_at')
    .in('state', ['pending', 'accepted'])
    .or(`and(requester_id.eq.${me},recipient_id.eq.${other}),and(requester_id.eq.${other},recipient_id.eq.${me})`)
    .maybeSingle();
  db.throwIfError(error);
  if (!row) return { status: 'none', request_id: null, since: null };
  if (row.state === 'accepted') {
    return {
      status: 'friends',
      request_id: Number(row.id),
      since: row.updated_at || row.created_at || null
    };
  }
  return {
    status: Number(row.requester_id) === me ? 'outgoing_pending' : 'incoming_pending',
    request_id: Number(row.id),
    since: row.created_at || null
  };
}

async function getFriendsCount(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return 0;
  const sb = getSupabase();
  const { count, error } = await sb
    .from('friend_requests')
    .select('id', { count: 'exact', head: true })
    .eq('state', 'accepted')
    .or(`requester_id.eq.${uid},recipient_id.eq.${uid}`);
  db.throwIfError(error);
  return Number(count) || 0;
}

function createFriendsRouter() {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(db);

  // Full friends overview (accepted friends + incoming + outgoing pending requests)
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const uid = req.user.id;
      const { data: rows, error } = await sb
        .from('friend_requests')
        .select('id, requester_id, recipient_id, state, created_at, updated_at')
        .in('state', ['pending', 'accepted'])
        .or(`requester_id.eq.${uid},recipient_id.eq.${uid}`)
        .order('updated_at', { ascending: false })
        .order('id', { ascending: false });
      db.throwIfError(error);

      const list = rows || [];
      const userIds = Array.from(new Set(
        list
          .map(r => (Number(r.requester_id) === uid ? Number(r.recipient_id) : Number(r.requester_id)))
          .filter(Boolean)
      ));

      const userMap = new Map();
      if (userIds.length > 0) {
        const { data: uRows, error: uErr } = await sb
          .from('users')
          .select(db.USER_SELECT)
          .in('id', userIds);
        db.throwIfError(uErr);
        const formatted = await db.formatUsersBatch(uRows || [], false);
        for (const u of formatted) {
          userMap.set(u.id, { ...u, online: isUserOnline(u.last_seen) });
        }
      }

      const friends = [];
      const incoming = [];
      const outgoing = [];

      for (const r of list) {
        const isRequester = Number(r.requester_id) === uid;
        const otherId = isRequester ? Number(r.recipient_id) : Number(r.requester_id);
        const other = userMap.get(otherId) || null;
        if (!other || other.is_banned) continue;

        if (r.state === 'accepted') {
          friends.push({
            ...other,
            friendship_id: Number(r.id),
            friends_since: r.updated_at || r.created_at
          });
        } else if (r.state === 'pending') {
          if (isRequester) {
            outgoing.push({
              id: Number(r.id),
              state: r.state,
              created_at: r.created_at,
              recipient: other
            });
          } else {
            incoming.push({
              id: Number(r.id),
              state: r.state,
              created_at: r.created_at,
              requester: other
            });
          }
        }
      }

      res.json({
        friends,
        incoming,
        outgoing,
        counts: {
          friends: friends.length,
          incoming: incoming.length,
          outgoing: outgoing.length
        }
      });
    } catch (err) {
      next(err);
    }
  });

  // Lightweight counts endpoint for navigation rail badge
  router.get('/summary', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const uid = req.user.id;
      const [friendsRes, incomingRes, outgoingRes] = await Promise.all([
        sb.from('friend_requests').select('id', { count: 'exact', head: true }).eq('state', 'accepted').or(`requester_id.eq.${uid},recipient_id.eq.${uid}`),
        sb.from('friend_requests').select('id', { count: 'exact', head: true }).eq('state', 'pending').eq('recipient_id', uid),
        sb.from('friend_requests').select('id', { count: 'exact', head: true }).eq('state', 'pending').eq('requester_id', uid)
      ]);
      db.throwIfError(friendsRes.error);
      db.throwIfError(incomingRes.error);
      db.throwIfError(outgoingRes.error);
      res.json({
        friends_count: Number(friendsRes.count) || 0,
        incoming_count: Number(incomingRes.count) || 0,
        outgoing_count: Number(outgoingRes.count) || 0
      });
    } catch (err) {
      next(err);
    }
  });

  // Discover non-friend members (Facebook-style "People you may know")
  router.get('/suggestions', requireAuth, async (req, res, next) => {
    try {
      const q = sanitizeFilterTerm(req.query.q || '');
      const sb = getSupabase();
      const uid = req.user.id;

      const [{ data: activeRels, error: relErr }, usersRes] = await Promise.all([
        sb.from('friend_requests')
          .select('id, requester_id, recipient_id, state')
          .in('state', ['pending', 'accepted'])
          .or(`requester_id.eq.${uid},recipient_id.eq.${uid}`),
        (() => {
          let query = sb
            .from('users')
            .select(db.USER_SELECT)
            .eq('is_banned', false)
            .neq('id', uid);
          if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
          return query.order('level', { ascending: false }).order('id', { ascending: true }).limit(80);
        })()
      ]);
      db.throwIfError(relErr);
      db.throwIfError(usersRes.error);

      const relMap = new Map();
      for (const r of activeRels || []) {
        const isReq = Number(r.requester_id) === uid;
        const otherId = isReq ? Number(r.recipient_id) : Number(r.requester_id);
        relMap.set(otherId, {
          status: r.state === 'accepted' ? 'friends' : (isReq ? 'outgoing_pending' : 'incoming_pending'),
          request_id: Number(r.id)
        });
      }

      const rawCandidates = (usersRes.data || [])
        .filter(u => {
          const rel = relMap.get(Number(u.id));
          if (!q) return !rel;
          return true;
        })
        .slice(0, 48);

      const formatted = await db.formatUsersBatch(rawCandidates, false);
      const users = formatted.map(u => ({
        ...u,
        online: isUserOnline(u.last_seen),
        friendship: relMap.get(u.id) || { status: 'none', request_id: null }
      }));

      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  // Check friendship status with a single member
  router.get('/status/:userId', requireAuth, async (req, res, next) => {
    try {
      const targetId = Number(req.params.userId);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'معرّف العضو غير صالح' });
      }
      const status = await getFriendshipStatus(req.user.id, targetId);
      res.json({ friendship: status });
    } catch (err) {
      next(err);
    }
  });

  // Send a friend request
  router.post('/request', requireAuth, async (req, res, next) => {
    try {
      const targetId = Number(req.body?.user_id);
      if (!Number.isInteger(targetId) || targetId <= 0) {
        return res.status(400).json({ error: 'اختر عضواً صالحاً لإرسال طلب الصداقة' });
      }
      if (targetId === req.user.id) {
        return res.status(400).json({ error: 'لا يمكنك إرسال طلب صداقة لنفسك' });
      }

      const sb = getSupabase();
      const { data: targetRow, error: tErr } = await sb
        .from('users')
        .select('id, username, display_name, role, bio, avatar_color, avatar_updated_at, level, last_seen, is_banned')
        .eq('id', targetId)
        .maybeSingle();
      db.throwIfError(tErr);
      if (!targetRow || targetRow.is_banned) {
        return res.status(404).json({ error: 'هذا العضو غير متاح حالياً' });
      }

      const { data: existing, error: eErr } = await sb
        .from('friend_requests')
        .select('id, requester_id, recipient_id, state')
        .in('state', ['pending', 'accepted'])
        .or(`and(requester_id.eq.${req.user.id},recipient_id.eq.${targetId}),and(requester_id.eq.${targetId},recipient_id.eq.${req.user.id})`)
        .maybeSingle();
      db.throwIfError(eErr);

      if (existing) {
        if (existing.state === 'accepted') {
          return res.status(409).json({ error: 'أنتما أصدقاء بالفعل' });
        }
        if (Number(existing.requester_id) === req.user.id) {
          return res.status(409).json({ error: 'لقد أرسلت طلب صداقة لهذا العضو بالفعل' });
        }
        return res.status(409).json({ error: 'لديك طلب صداقة وارد من هذا العضو — يمكنك قبوله من الطلبات الواردة' });
      }

      const nowIso = new Date().toISOString();
      const { data: created, error: insErr } = await sb
        .from('friend_requests')
        .insert({
          requester_id: req.user.id,
          recipient_id: targetId,
          state: 'pending',
          created_at: nowIso,
          updated_at: nowIso
        })
        .select('id, requester_id, recipient_id, state, created_at, updated_at')
        .single();
      db.throwIfError(insErr);

      const reqId = Number(created.id);
      const actorBrief = toFriendBrief(req.user);
      const targetBrief = toFriendBrief(targetRow);

      await broadcastBatch([
        {
          topic: getUserChannel(targetId),
          event: 'friends:updated',
          payload: {
            action: 'request_received',
            request_id: reqId,
            user_id: req.user.id,
            actor: actorBrief,
            message: `أرسل لك ${req.user.display_name} (@${req.user.username}) طلب صداقة`
          }
        },
        {
          topic: getUserChannel(req.user.id),
          event: 'friends:updated',
          payload: {
            action: 'request_sent',
            request_id: reqId,
            user_id: targetId,
            target: targetBrief
          }
        }
      ]);

      res.status(201).json({
        ok: true,
        request: {
          id: reqId,
          state: 'pending',
          created_at: created.created_at,
          recipient: targetBrief
        },
        friendship: {
          status: 'outgoing_pending',
          request_id: reqId,
          since: created.created_at
        }
      });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'يوجد طلب صداقة أو صداقة قائمة بالفعل بينكما' });
      }
      next(err);
    }
  });

  // Accept or reject an incoming friend request
  router.post('/requests/:id/respond', requireAuth, async (req, res, next) => {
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
      const { data: freq, error: gErr } = await sb
        .from('friend_requests')
        .select('id, requester_id, recipient_id, state')
        .eq('id', requestId)
        .maybeSingle();
      db.throwIfError(gErr);
      if (!freq || freq.state !== 'pending' || Number(freq.recipient_id) !== req.user.id) {
        return res.status(404).json({ error: 'طلب الصداقة غير موجود أو تمت معالجته مسبقاً' });
      }

      const requesterId = Number(freq.requester_id);
      const recipientId = req.user.id;
      const nowIso = new Date().toISOString();

      if (action === 'reject') {
        const { data: updRows, error: uErr } = await sb
          .from('friend_requests')
          .update({ state: 'rejected', updated_at: nowIso })
          .eq('id', requestId)
          .eq('state', 'pending')
          .select('id');
        db.throwIfError(uErr);
        if (!updRows || updRows.length === 0) {
          return res.status(409).json({ error: 'تمت معالجة هذا الطلب مسبقاً' });
        }

        await broadcastBatch([
          {
            topic: getUserChannel(requesterId),
            event: 'friends:updated',
            payload: {
              action: 'rejected',
              request_id: requestId,
              user_id: recipientId
            }
          },
          {
            topic: getUserChannel(recipientId),
            event: 'friends:updated',
            payload: {
              action: 'rejected',
              request_id: requestId,
              user_id: requesterId
            }
          }
        ]);

        return res.json({
          ok: true,
          action: 'rejected',
          friendship: { status: 'none', request_id: null, since: null }
        });
      }

      const requesterPub = await db.getPublicUserById(requesterId, false);
      if (!requesterPub || requesterPub.is_banned) {
        return res.status(404).json({ error: 'العضو المرسل غير متاح حالياً' });
      }

      const { data: updRows, error: uErr } = await sb
        .from('friend_requests')
        .update({ state: 'accepted', updated_at: nowIso })
        .eq('id', requestId)
        .eq('state', 'pending')
        .select('id');
      db.throwIfError(uErr);
      if (!updRows || updRows.length === 0) {
        return res.status(409).json({ error: 'تمت معالجة هذا الطلب مسبقاً' });
      }

      await broadcastBatch([
        {
          topic: getUserChannel(requesterId),
          event: 'friends:updated',
          payload: {
            action: 'accepted',
            request_id: requestId,
            user_id: recipientId,
            actor: toFriendBrief(req.user),
            message: `قبل ${req.user.display_name} (@${req.user.username}) طلب صداقتك! أصبحتما أصدقاء الآن`
          }
        },
        {
          topic: getUserChannel(recipientId),
          event: 'friends:updated',
          payload: {
            action: 'accepted_self',
            request_id: requestId,
            user_id: requesterId
          }
        }
      ]);

      res.json({
        ok: true,
        action: 'accepted',
        request_id: requestId,
        friend: { ...requesterPub, online: isUserOnline(requesterPub.last_seen), friendship_id: requestId, friends_since: nowIso },
        friendship: { status: 'friends', request_id: requestId, since: nowIso }
      });
    } catch (err) {
      next(err);
    }
  });

  // Cancel an outgoing pending friend request
  router.delete('/requests/:id', requireAuth, async (req, res, next) => {
    try {
      const requestId = Number(req.params.id);
      if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
      }

      const sb = getSupabase();
      const { data: freq, error: gErr } = await sb
        .from('friend_requests')
        .select('id, requester_id, recipient_id, state')
        .eq('id', requestId)
        .maybeSingle();
      db.throwIfError(gErr);
      if (!freq || freq.state !== 'pending' || Number(freq.requester_id) !== req.user.id) {
        return res.status(404).json({ error: 'الطلب غير موجود أو تم إلغاؤه مسبقاً' });
      }

      const recipientId = Number(freq.recipient_id);
      const { data: updRows, error: uErr } = await sb
        .from('friend_requests')
        .update({ state: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', requestId)
        .eq('state', 'pending')
        .select('id');
      db.throwIfError(uErr);
      if (!updRows || updRows.length === 0) {
        return res.status(409).json({ error: 'تم إلغاء هذا الطلب أو معالجته مسبقاً' });
      }

      await broadcastBatch([
        {
          topic: getUserChannel(recipientId),
          event: 'friends:updated',
          payload: {
            action: 'cancelled',
            request_id: requestId,
            user_id: req.user.id
          }
        },
        {
          topic: getUserChannel(req.user.id),
          event: 'friends:updated',
          payload: {
            action: 'cancelled',
            request_id: requestId,
            user_id: recipientId
          }
        }
      ]);

      res.json({
        ok: true,
        action: 'cancelled',
        friendship: { status: 'none', request_id: null, since: null }
      });
    } catch (err) {
      next(err);
    }
  });

  // Unfriend an accepted friend by userId
  router.delete('/:userId', requireAuth, async (req, res, next) => {
    try {
      const otherId = Number(req.params.userId);
      if (!Number.isInteger(otherId) || otherId <= 0 || otherId === req.user.id) {
        return res.status(400).json({ error: 'معرّف العضو غير صالح' });
      }

      const sb = getSupabase();
      const { data: rel, error: gErr } = await sb
        .from('friend_requests')
        .select('id, requester_id, recipient_id, state')
        .eq('state', 'accepted')
        .or(`and(requester_id.eq.${req.user.id},recipient_id.eq.${otherId}),and(requester_id.eq.${otherId},recipient_id.eq.${req.user.id})`)
        .maybeSingle();
      db.throwIfError(gErr);
      if (!rel) {
        return res.status(404).json({ error: 'هذا العضو ليس ضمن قائمة أصدقائك' });
      }

      const { error: uErr } = await sb
        .from('friend_requests')
        .update({ state: 'removed', updated_at: new Date().toISOString() })
        .eq('id', rel.id);
      db.throwIfError(uErr);

      await broadcastBatch([
        {
          topic: getUserChannel(otherId),
          event: 'friends:updated',
          payload: {
            action: 'removed',
            request_id: Number(rel.id),
            user_id: req.user.id
          }
        },
        {
          topic: getUserChannel(req.user.id),
          event: 'friends:updated',
          payload: {
            action: 'removed',
            request_id: Number(rel.id),
            user_id: otherId
          }
        }
      ]);

      res.json({
        ok: true,
        action: 'removed',
        friendship: { status: 'none', request_id: null, since: null }
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createFriendsRouter,
  getFriendshipStatus,
  getFriendsCount
};
