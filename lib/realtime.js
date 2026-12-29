const { getSupabaseConfig } = require('./supabase');
const { GLOBAL_CHANNEL, ROLE_RANK, getRoomChannel, getDmChannel, getUserChannel } = require('./auth');

/**
 * Publishes one or more real-time broadcast messages through Supabase Realtime's
 * HTTP Broadcast REST endpoint. Works seamlessly from stateless Vercel serverless
 * functions without holding open WebSocket connections.
 *
 * @param {Array<{topic: string, event: string, payload: object}>} messages
 */
const BROADCAST_TIMEOUT_MS = 4000;

async function broadcastBatch(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return;
  const { url, serviceRoleKey } = getSupabaseConfig();
  if (!url || !serviceRoleKey) return;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), BROADCAST_TIMEOUT_MS) : null;

  try {
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messages: messages.map(m => ({
          topic: m.topic,
          event: m.event,
          payload: m.payload || {},
          private: false
        }))
      }),
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.warn('[realtime] broadcast failed:', res.status, text.slice(0, 200));
    }
  } catch (err) {
    console.warn('[realtime] broadcast error:', err?.message || err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function broadcastGlobal(event, payload = {}) {
  return broadcastBatch([{ topic: GLOBAL_CHANNEL, event, payload }]);
}

function broadcastRoom(roomId, event, payload = {}) {
  return broadcastBatch([{ topic: getRoomChannel(roomId), event, payload }]);
}

function broadcastDm(threadId, event, payload = {}) {
  return broadcastBatch([{ topic: getDmChannel(threadId), event, payload }]);
}

function broadcastUser(userId, event, payload = {}) {
  return broadcastBatch([{ topic: getUserChannel(userId), event, payload }]);
}

function broadcastMessageTarget(msg, event, payload) {
  if (msg.room_id) return broadcastRoom(msg.room_id, event, payload);
  if (msg.dm_thread_id) return broadcastDm(msg.dm_thread_id, event, payload);
  return Promise.resolve();
}

function buildCompactNotifyMessage(message) {
  const author = message?.author || {};
  return {
    id: message?.id || null,
    user_id: message?.user_id || author.id || null,
    content: String(message?.content || '').slice(0, 300),
    type: message?.type || 'text',
    created_at: message?.created_at || new Date().toISOString(),
    author: {
      id: author.id || message?.user_id || null,
      display_name: author.display_name || 'عضو',
      username: author.username || '',
      avatar_url: typeof author.avatar_url === 'string' ? author.avatar_url : null
    }
  };
}

/**
 * Appends `room:notify` broadcast messages to `batch`.
 * - Public rooms (`min_role === 'member'`) broadcast once on GLOBAL_CHANNEL.
 * - Restricted rooms (`vip`, `moderator`, `admin`, `owner`) broadcast only to
 *   eligible users' private channels so restricted messages never leak globally.
 */
async function appendRoomNotifyBatch(batch, sb, room, message) {
  if (!Array.isArray(batch) || !room?.id || !message?.id) return;
  const minRole = room.min_role || 'member';
  const payload = {
    room_id: Number(room.id),
    room_name: room.name || 'غرفة عامة',
    room_min_role: minRole,
    message: buildCompactNotifyMessage(message)
  };
  const minRank = ROLE_RANK[minRole] || 0;
  if (minRank <= (ROLE_RANK.member || 0)) {
    batch.push({ topic: GLOBAL_CHANNEL, event: 'room:notify', payload });
    return;
  }
  if (!sb) return;
  try {
    const allowedRoles = Object.entries(ROLE_RANK)
      .filter(([, rank]) => rank >= minRank)
      .map(([role]) => role);
    const { data: users } = await sb
      .from('users')
      .select('id')
      .in('role', allowedRoles)
      .eq('is_banned', false);
    for (const u of users || []) {
      const uid = Number(u.id);
      if (uid && uid !== Number(message.user_id)) {
        batch.push({ topic: getUserChannel(uid), event: 'room:notify', payload });
      }
    }
  } catch (err) {
    console.warn('[realtime] restricted room notify skipped:', err?.message || err);
  }
}

module.exports = {
  GLOBAL_CHANNEL,
  getRoomChannel,
  getDmChannel,
  getUserChannel,
  broadcastBatch,
  broadcastGlobal,
  broadcastRoom,
  broadcastDm,
  broadcastUser,
  broadcastMessageTarget,
  buildCompactNotifyMessage,
  appendRoomNotifyBatch
};
