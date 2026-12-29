<<<<<<< HEAD
import { state, triggerRender, isStaff } from './state.js';
import { api, getToken, setToken, getDeviceId, getDeviceFingerprintSync } from './api.js';
import { toast, ROLE_LABELS } from './ui.js';
import { notifyChatMessage } from './notifications.js';
=======
import { state, triggerRender } from './state.js';
import { api, isAbortError, setToken } from './api.js';
import { toast } from './ui.js';
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)

let sbClient = null;
let globalChannel = null;
let userChannel = null;
let activeChatChannel = null;
let activeChatTopic = '';
let chatChannelSubscribed = false;
let intentionalDisconnect = false;
let isGlobalSubscribed = false;
let isUserSubscribed = false;
let lastPresenceTimer = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let presenceClockTimer = null;
let lastHeartbeatAt = 0;
let reconnectAttempts = 0;
let lastTypingSentAt = 0;
let lastTypingTopic = '';
let sentTypingActive = false;
let lifecycleBound = false;
let syncMissedAbort = null;
let syncMissedSeq = 0;
const typingExpiryTimers = new Map();
const HEARTBEAT_INTERVAL_MS = 45000;
const PRESENCE_TICK_MS = 60000;

function unwrapPayload(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  return raw.payload !== undefined ? raw.payload : raw;
}

function chatKey(target) {
  return target ? `${target.kind}:${target.id}` : '';
}

function isCurrentTarget(roomId, dmThreadId) {
  const cur = state.currentChat;
  if (!cur) return false;
  if (roomId !== null && roomId !== undefined) return cur.kind === 'room' && cur.id === Number(roomId);
  if (dmThreadId !== null && dmThreadId !== undefined) return cur.kind === 'dm' && cur.id === Number(dmThreadId);
  return true;
}

function clearTypingExpiry(userId) {
  const t = typingExpiryTimers.get(userId);
  if (t) {
    clearTimeout(t);
    typingExpiryTimers.delete(userId);
  }
}

function clearAllTypingTimers() {
  for (const t of typingExpiryTimers.values()) clearTimeout(t);
  typingExpiryTimers.clear();
}

function schedulePresenceRender() {
  if (lastPresenceTimer) return;
  lastPresenceTimer = setTimeout(() => {
    lastPresenceTimer = null;
    triggerRender('presence');
  }, 120);
}

function getLastConfirmedMessageId() {
  let maxId = 0;
  for (const m of state.messages) {
    if (m && !m._optimistic && typeof m.id === 'number' && m.id > maxId) {
      maxId = m.id;
    }
  }
  return maxId;
}

export function abortMissedSync() {
  syncMissedSeq += 1;
  if (syncMissedAbort) {
    syncMissedAbort.abort();
    syncMissedAbort = null;
  }
}

export async function syncMissedMessages() {
  const cur = state.currentChat;
  if (!cur || !state.user) return;
  const lastId = getLastConfirmedMessageId();
  if (!lastId) return;

  abortMissedSync();
  const reqSeq = syncMissedSeq;
  const targetKey = chatKey(cur);
  const controller = new AbortController();
  syncMissedAbort = controller;

  try {
    const endpoint = cur.kind === 'room'
      ? `/rooms/${cur.id}/messages?after_id=${lastId}&limit=50`
      : `/dm/${cur.id}/messages?after_id=${lastId}&limit=50`;
    const res = await api(endpoint, { signal: controller.signal });
    // Strict anti-overlap guard: ignore if a newer sync or room switch happened
    if (reqSeq !== syncMissedSeq || chatKey(state.currentChat) !== targetKey) return;
    const incoming = res?.messages || [];
    for (const msg of incoming) {
      appendIncomingMessage(msg);
    }
  } catch (err) {
    if (isAbortError(err)) return;
    // Silent: next reconnect or visibility change will retry
  } finally {
    if (syncMissedAbort === controller) syncMissedAbort = null;
  }
}

function bindChannelLifecycle(channel, { onSubscribed, onDisconnected, isCurrent }) {
  channel.subscribe((status) => {
    if (isCurrent && !isCurrent()) return;
    if (status === 'SUBSCRIBED') {
      reconnectAttempts = 0;
      onSubscribed?.();
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      onDisconnected?.();
      scheduleReconnect();
    }
  });
}

function scheduleReconnect() {
  if (intentionalDisconnect || !state.user || reconnectTimer) return;
  const delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttempts));
  reconnectAttempts = Math.min(reconnectAttempts + 1, 5);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (intentionalDisconnect || !state.user) return;
    if (!sbClient) {
      connectSocket();
      return;
    }
    if (!isGlobalSubscribed && globalChannel?.state !== 'joining') {
      subscribeGlobal();
    }
    if (!isUserSubscribed && userChannel?.state !== 'joining') {
      subscribeUserChannel();
    }
    if (!chatChannelSubscribed && activeChatTopic && activeChatChannel?.state !== 'joining') {
      const topic = activeChatTopic;
      leaveActiveChat();
      joinChatChannel(topic, true);
    }
  }, delay);
}

function sendHeartbeat(force = false) {
  if (intentionalDisconnect || !state.user) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !force) return;
  const now = Date.now();
  if (!force && now - lastHeartbeatAt < 15000) return;
  lastHeartbeatAt = now;
  api('/auth/heartbeat', { method: 'POST' })
    .then(res => {
      if (state.user && res?.last_seen) {
        state.user.last_seen = res.last_seen;
      }
    })
    .catch(() => {});
}

function sendOfflineBeacon() {
  if (!state.user) return;
  try {
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const deviceId = getDeviceId();
    if (deviceId) headers['X-Device-Id'] = deviceId;
    const deviceFp = getDeviceFingerprintSync();
    if (deviceFp) headers['X-Device-Fp'] = deviceFp;
    fetch('/api/auth/offline', {
      method: 'POST',
      keepalive: true,
      credentials: 'include',
      headers,
      body: '{}'
    }).catch(() => {});
  } catch {}
  try {
    globalChannel?.untrack?.().catch?.(() => {});
  } catch {}
}

function startHeartbeat() {
  stopHeartbeat();
  sendHeartbeat(true);
  heartbeatTimer = setInterval(() => sendHeartbeat(false), HEARTBEAT_INTERVAL_MS);
  presenceClockTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    triggerRender('presence');
  }, PRESENCE_TICK_MS);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (presenceClockTimer) {
    clearInterval(presenceClockTimer);
    presenceClockTimer = null;
  }
}

function updateUserPresenceFields(userId, { online, lastSeen }) {
  const uid = Number(userId);
  if (!uid) return;
  const u = state.users.find(x => Number(x.id) === uid);
  if (u) {
    if (online !== undefined) u.online = online;
    if (lastSeen) u.last_seen = lastSeen;
  }
  for (const t of state.dmThreads) {
    if (t?.other_user && Number(t.other_user.id) === uid) {
      if (online !== undefined) t.other_user.online = online;
      if (lastSeen) t.other_user.last_seen = lastSeen;
    }
  }
  if (state.currentChat?.kind === 'dm' && Number(state.currentChat.data?.other_user?.id) === uid) {
    if (online !== undefined) state.currentChat.data.other_user.online = online;
    if (lastSeen) state.currentChat.data.other_user.last_seen = lastSeen;
  }
}

function handleLifecycleWake() {
  if (intentionalDisconnect || !state.user) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  sendHeartbeat(false);
  if (!sbClient) {
    connectSocket();
    syncMissedMessages();
    return;
  }
  if (!isGlobalSubscribed || !isUserSubscribed || (activeChatTopic && !chatChannelSubscribed)) {
    reconnectAttempts = 0;
    scheduleReconnect();
  } else if (globalChannel && isGlobalSubscribed) {
    globalChannel.track({
      user_id: state.user.id,
      display_name: state.user.display_name,
      online_at: new Date().toISOString()
    }).catch(() => {});
  }
  syncMissedMessages();
}

function bindLifecycleListeners() {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      handleLifecycleWake();
    } else if (!intentionalDisconnect && state.user) {
      // Save fresh last_seen when app moves to background on mobile
      sendHeartbeat(true);
    }
  });
  window.addEventListener('online', handleLifecycleWake);
  window.addEventListener('pagehide', () => {
    if (!intentionalDisconnect && state.user) sendOfflineBeacon();
  });
  window.addEventListener('beforeunload', () => {
    if (!intentionalDisconnect && state.user) sendOfflineBeacon();
  });
}

export function syncPinnedState(msg) {
  if (!msg?.id || state.currentChat?.kind !== 'room') return false;
  if (msg.room_id && Number(msg.room_id) !== state.currentChat.id) return false;
  const idx = state.pinned.findIndex(p => p.id === msg.id);
  let changed = false;

  if (msg.is_pinned && !msg.is_deleted) {
    if (idx !== -1) {
      state.pinned[idx] = { ...state.pinned[idx], ...msg };
    } else {
      state.pinned.unshift(msg);
      changed = true;
    }
  } else if (idx !== -1) {
    state.pinned.splice(idx, 1);
    changed = true;
  }

  if (changed || idx !== -1) {
    triggerRender('pinned');
  }
  return changed;
}

export function markMessageDeleted(msgId, roomId = null, dmThreadId = null) {
  if (!msgId || !isCurrentTarget(roomId, dmThreadId)) return;
  const m = state.messages.find(x => x.id === Number(msgId));
  if (m) {
    m.is_deleted = true;
    m.is_pinned = false;
    m.content = '';
    triggerRender('message-update', m);
  }
  const pinIdx = state.pinned.findIndex(p => p.id === Number(msgId));
  if (pinIdx !== -1) {
    state.pinned.splice(pinIdx, 1);
    triggerRender('pinned');
  }
}

function subscribeGlobal() {
  if (!sbClient || !state.realtimeConfig?.globalChannel) return;
  if (globalChannel) {
    sbClient.removeChannel(globalChannel).catch(() => {});
    globalChannel = null;
  }
  isGlobalSubscribed = false;
  const topic = state.realtimeConfig.globalChannel;

  const ch = sbClient.channel(topic, {
    config: {
      presence: { key: String(state.user.id) },
      broadcast: { self: true }
    }
  });
  globalChannel = ch;

  // Live online presence across all Vercel serverless users
  ch.on('presence', { event: 'sync' }, () => {
    if (globalChannel !== ch) return;
    const presenceState = ch.presenceState?.() || {};
    const ids = Object.keys(presenceState).map(Number).filter(n => Number.isFinite(n) && n > 0);
    if (state.user?.id && !ids.includes(state.user.id)) ids.push(state.user.id);
    const nextOnline = new Set(ids);
    let changed = nextOnline.size !== state.onlineIds.size;
    if (!changed) {
      for (const id of nextOnline) {
        if (!state.onlineIds.has(id)) { changed = true; break; }
      }
    }
    if (!changed) return;
    const prevOnline = state.onlineIds;
    const nowIso = new Date().toISOString();
    state.onlineIds = nextOnline;
    for (const u of state.users) {
      const uid = Number(u.id);
      const isNowOnline = nextOnline.has(uid);
      if (!isNowOnline && prevOnline.has(uid)) {
        updateUserPresenceFields(uid, { online: false, lastSeen: nowIso });
      } else {
        updateUserPresenceFields(uid, { online: isNowOnline });
      }
    }
    schedulePresenceRender();
  });

<<<<<<< HEAD
  globalChannel.on('presence', { event: 'leave' }, ({ key }) => {
    const uid = Number(key);
    if (!uid || uid === Number(state.user?.id)) return;
    const presenceState = globalChannel?.presenceState?.() || {};
    const remaining = presenceState[String(uid)];
    if (Array.isArray(remaining) && remaining.length > 0) return;
    state.onlineIds.delete(uid);
    updateUserPresenceFields(uid, { online: false, lastSeen: new Date().toISOString() });
    schedulePresenceRender();
  });

  globalChannel.on('broadcast', { event: 'presence:offline' }, (msg) => {
    const { user_id, last_seen, force_offline } = unwrapPayload(msg) || {};
    const uid = Number(user_id);
    if (!uid || uid === Number(state.user?.id)) return;
    const presenceState = globalChannel?.presenceState?.() || {};
    const stillPresent = Array.isArray(presenceState[String(uid)]) && presenceState[String(uid)].length > 0;
    const online = force_offline ? false : stillPresent;
    if (!online) state.onlineIds.delete(uid);
    updateUserPresenceFields(uid, { online, lastSeen: last_seen || new Date().toISOString() });
    schedulePresenceRender();
  });

  globalChannel.on('broadcast', { event: 'user:updated' }, (msg) => {
=======
  ch.on('broadcast', { event: 'user:updated' }, (msg) => {
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    const updatedUser = unwrapPayload(msg);
    if (!updatedUser?.id) return;
    const idx = state.users.findIndex(u => u.id === updatedUser.id);
    if (idx !== -1) state.users[idx] = { ...state.users[idx], ...updatedUser };

    let roleChangedOnSelf = false;
    if (state.user && updatedUser.id === state.user.id) {
      const prevRole = state.user.role;
      state.user = { ...state.user, ...updatedUser };
      triggerRender('rail-avatar');
      if (updatedUser.role && updatedUser.role !== prevRole) {
        roleChangedOnSelf = true;
        const ROLE_RANK = { member: 1, vip: 2, moderator: 3, admin: 4, owner: 5 };
        const myRank = ROLE_RANK[state.user.role] || 0;
        for (const r of state.rooms) {
          r.can_access = myRank >= (ROLE_RANK[r.min_role] || 99);
        }
        if (state.activeView === 'admin' && !isStaff(state.user)) {
          state.activeView = 'chat';
        }
        toast(
          `تم تحديث رتبتك إلى «${ROLE_LABELS[updatedUser.role] || updatedUser.role}»`,
          'info',
          4500
        );
      }
    }

    let touchedMessage = false;
    for (const m of state.messages) {
      if (m.user_id === updatedUser.id) {
        m.author = { ...m.author, ...updatedUser };
        touchedMessage = true;
      }
    }
    schedulePresenceRender();
    if (touchedMessage) {
      triggerRender('messages-author', updatedUser.id);
    }
    if (roleChangedOnSelf) {
      triggerRender('chrome');
    }
  });

  ch.on('broadcast', { event: 'user:joined' }, (msg) => {
    const payload = unwrapPayload(msg);
    const u = payload?.user;
    if (!u?.id) return;
    if (!state.users.some(x => x.id === u.id)) {
      state.users.push({ ...u, online: state.onlineIds.has(u.id) });
      schedulePresenceRender();
    }
  });

  ch.on('broadcast', { event: 'room:created' }, (msg) => {
    const room = unwrapPayload(msg);
    if (!room?.id) return;
    if (!state.rooms.some(r => r.id === room.id)) {
      state.rooms.push({ ...room, can_access: room.can_access !== false });
      triggerRender('sidebar');
    }
  });

  ch.on('broadcast', { event: 'room:updated' }, (msg) => {
    const room = unwrapPayload(msg);
    if (!room?.id) return;
    const idx = state.rooms.findIndex(r => r.id === room.id);
    if (idx !== -1) state.rooms[idx] = { ...state.rooms[idx], ...room };
    if (state.currentChat?.kind === 'room' && state.currentChat.id === room.id) {
      state.currentChat.data = { ...state.currentChat.data, ...room };
      triggerRender('chat-topbar');
    }
    triggerRender('sidebar');
  });

  ch.on('broadcast', { event: 'room:deleted' }, (msg) => {
    const { id } = unwrapPayload(msg) || {};
    const deletedId = Number(id);
    state.rooms = state.rooms.filter(r => r.id !== deletedId);
    if (state.currentChat?.kind === 'room' && state.currentChat.id === deletedId) {
      leaveActiveChat();
      triggerRender('room-deleted-active', deletedId);
    } else {
      triggerRender('sidebar');
    }
  });

  ch.on('broadcast', { event: 'settings:updated' }, (msg) => {
    const newSettings = unwrapPayload(msg) || {};
    state.settings = { ...state.settings, ...newSettings };
    state.announcementDismissed = false;
    document.title = `${state.settings.site_name || 'مجلس'} — منصة دردشة عربية متكاملة`;
    // Update banner/title in place without wiping active views or drafts
    triggerRender('settings-chrome');
  });

  ch.on('broadcast', { event: 'store:updated' }, () => {
    if (state.activeView === 'store' || state.activeView === 'themes') {
      triggerRender('store-refresh');
    }
  });

<<<<<<< HEAD
  globalChannel.on('broadcast', { event: 'site:broadcast' }, (msg) => {
    const { content, from, at } = unwrapPayload(msg) || {};
    if (content) {
      toast(`📢 إعلان من ${from || 'الإدارة'}: ${content}`, 'info', 7000);
      notifyChatMessage({
        scope: 'public',
        senderKind: 'system',
        senderName: from || 'الإدارة',
        content,
        type: 'system',
        messageId: at ? `broadcast-${at}` : `broadcast-${content.slice(0, 40)}`
      });
    }
  });

  globalChannel.on('broadcast', { event: 'room:notify' }, handleRoomNotifyPayload);

  globalChannel.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
=======
  ch.on('broadcast', { event: 'site:broadcast' }, (msg) => {
    const { content, from } = unwrapPayload(msg) || {};
    if (content) toast(`📢 إعلان من ${from || 'الإدارة'}: ${content}`, 'info', 7000);
  });

  bindChannelLifecycle(ch, {
    isCurrent: () => globalChannel === ch,
    onSubscribed: () => {
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
      isGlobalSubscribed = true;
      ch.track({
        user_id: state.user.id,
        display_name: state.user.display_name,
        online_at: new Date().toISOString()
      }).catch(() => {});
    },
    onDisconnected: () => {
      isGlobalSubscribed = false;
    }
  });
}

function handleRoomNotifyPayload(raw) {
  const { room_id, room_name, message } = unwrapPayload(raw) || {};
  const rid = Number(room_id);
  if (!rid || !message) return;
  const room = state.rooms.find(r => Number(r.id) === rid);
  if (room) {
    room.last_message = {
      content: message.content,
      type: message.type,
      created_at: message.created_at,
      display_name: message.author?.display_name
    };
    triggerRender('sidebar-room-preview', rid);
  }
  if (Number(message.user_id) !== Number(state.user?.id)) {
    notifyChatMessage({
      scope: 'public',
      senderKind: message.type === 'system' ? 'system' : 'user',
      senderName: message.author?.display_name || 'عضو',
      senderUsername: message.author?.username || '',
      content: message.content,
      type: message.type,
      roomId: rid,
      roomName: room_name || room?.name || '',
      avatarUrl: message.author?.avatar_url || null,
      messageId: message.id || null
    });
  }
}

function subscribeUserChannel() {
  if (!sbClient || !state.realtimeConfig?.userChannel) return;
  if (userChannel) {
    sbClient.removeChannel(userChannel).catch(() => {});
    userChannel = null;
  }
  isUserSubscribed = false;
  const topic = state.realtimeConfig.userChannel;

  const ch = sbClient.channel(topic, {
    config: { broadcast: { self: true } }
  });
  userChannel = ch;

<<<<<<< HEAD
  userChannel.on('broadcast', { event: 'coins:updated' }, (msg) => {
    const { coins, delta, reason, silent, notify_skip } = unwrapPayload(msg) || {};
=======
  ch.on('broadcast', { event: 'coins:updated' }, (msg) => {
    const { coins, delta, reason, silent } = unwrapPayload(msg) || {};
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    if (state.user && coins !== undefined) {
      state.user.coins = coins;
      triggerRender('coins');
    }
    if (!silent && delta) {
      toast(`${delta > 0 ? `+${delta}` : delta} عملة — ${reason || ''}`, 'coin', 3200);
      if (!notify_skip && !/^(هدية إلى|تحويل إلى)/.test(String(reason || ''))) {
        notifyChatMessage({
          scope: 'private',
          senderKind: 'system',
          senderName: 'نظام المحفظة',
          content: `${delta > 0 ? `+${delta}` : delta} عملة${reason ? ` — ${reason}` : ''}`,
          type: 'system',
          messageId: `coins-${coins}-${delta}-${String(reason || '').slice(0, 24)}`
        });
      }
    }
  });

  ch.on('broadcast', { event: 'coin_request:updated' }, (msg) => {
    const { status, package_name, review_note } = unwrapPayload(msg) || {};
    if (status === 'rejected') {
      const text = `تم رفض طلب شراء «${package_name || 'العملات'}»${review_note ? ` — السبب: ${review_note}` : ''}`;
      toast(text, 'error', 6000);
      notifyChatMessage({
        scope: 'private',
        senderKind: 'system',
        senderName: 'نظام الشحن',
        content: text,
        type: 'system',
        messageId: `coin-rej-${package_name || ''}-${String(review_note || '').slice(0, 24)}`
      });
    }
    if (state.activeView === 'store' && state.storeCategory === 'buy_coins') {
      triggerRender('store-refresh');
    }
  });

  ch.on('broadcast', { event: 'coin_request:new' }, (msg) => {
    const { request_id, user_display_name, coins_amount, price_egp } = unwrapPayload(msg) || {};
    state.pendingCoinRequests = (Number(state.pendingCoinRequests) || 0) + 1;
    triggerRender('coin-requests-badge');
    const text = `طلب شحن جديد #${request_id || ''} من ${user_display_name || 'عضو'} (${coins_amount || 0} عملة / ${price_egp || 0} ج.م)`;
    toast(`💳 ${text}`, 'coin', 6500);
    notifyChatMessage({
      scope: 'private',
      senderKind: 'system',
      senderName: 'نظام الشحن',
      content: text,
      type: 'system',
      messageId: `coin-new-${request_id || Date.now()}`
    });
    if (state.activeView === 'coin_requests' || (state.activeView === 'admin' && state.adminTab === 'coin_requests')) {
      triggerRender('coin-requests-refresh');
    }
  });

  ch.on('broadcast', { event: 'coin_request:reviewed' }, () => {
    if (state.activeView === 'coin_requests' || (state.activeView === 'admin' && state.adminTab === 'coin_requests')) {
      triggerRender('coin-requests-refresh');
    } else {
      triggerRender('coin-requests-sync');
    }
  });

<<<<<<< HEAD
  userChannel.on('broadcast', { event: 'relationship:updated' }, (msg) => {
    const { action, message, request_id } = unwrapPayload(msg) || {};
    if (message) {
      toast(message, action === 'accepted' ? 'success' : 'info', 6000);
      notifyChatMessage({
        scope: 'private',
        senderKind: 'system',
        senderName: 'العلاقات الاجتماعية',
        content: message,
        type: 'system',
        messageId: `rel-${action || 'upd'}-${request_id || message.slice(0, 24)}`
      });
    }
    if (state.activeView === 'profile') {
      triggerRender('profile-refresh');
    }
  });

  userChannel.on('broadcast', { event: 'friends:updated' }, (msg) => {
    const payload = unwrapPayload(msg) || {};
    const { action, message, request_id, actor } = payload;
    if (message) {
      toast(message, action === 'accepted' ? 'success' : 'info', 5500);
      notifyChatMessage({
        scope: 'private',
        senderKind: 'system',
        senderName: actor?.display_name || 'الأصدقاء',
        senderUsername: actor?.username || '',
        avatarUrl: actor?.avatar_url || null,
        content: message,
        type: 'system',
        messageId: `friend-${action || 'upd'}-${request_id || Date.now()}`
      });
    }
    triggerRender('friends-sync');
    if (state.activeView === 'friends') {
      triggerRender('friends-refresh');
    }
    if (state.activeView === 'profile') {
      triggerRender('profile-refresh');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('majlis:friends-updated', { detail: payload }));
    }
  });

  userChannel.on('broadcast', { event: 'room:notify' }, handleRoomNotifyPayload);

  userChannel.on('broadcast', { event: 'dm:notify' }, (msg) => {
=======
  ch.on('broadcast', { event: 'dm:notify' }, (msg) => {
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    const { thread_id, message } = unwrapPayload(msg) || {};
    const tid = Number(thread_id);
    if (state.currentChat?.kind !== 'dm' || state.currentChat.id !== tid) {
      if (message && Number(message.user_id) !== Number(state.user?.id)) {
        toast(`رسالة خاصة من ${message.author?.display_name || 'عضو'}`, 'info');
      }
    }
    if (message && Number(message.user_id) !== Number(state.user?.id)) {
      notifyChatMessage({
        scope: 'private',
        senderKind: message.type === 'system' ? 'system' : 'user',
        senderName: message.author?.display_name || 'عضو',
        senderUsername: message.author?.username || '',
        content: message.content,
        type: message.type,
        threadId: tid,
        avatarUrl: message.author?.avatar_url || null,
        messageId: message.id || null
      });
    }
    // Update DM thread locally to avoid refetching /api/dm on every message
    const existingIdx = state.dmThreads.findIndex(t => Number(t.id) === tid);
    if (existingIdx !== -1 && message) {
      const thread = state.dmThreads[existingIdx];
      thread.last_message = {
        content: message.content,
        type: message.type,
        created_at: message.created_at,
        user_id: message.user_id
      };
      thread.updated_at = message.created_at || new Date().toISOString();
      if (existingIdx > 0) {
        state.dmThreads.splice(existingIdx, 1);
        state.dmThreads.unshift(thread);
      }
      triggerRender('sidebar');
    } else {
      triggerRender('sidebar-refresh');
    }
  });

<<<<<<< HEAD
  userChannel.on('broadcast', { event: 'force:logout' }, (msg) => {
    const { reason, device_key, fingerprint_hash, device_banned } = unwrapPayload(msg) || {};
    if (device_key || fingerprint_hash) {
      const localKey = state.deviceKey || '';
      const didKey = getDeviceId() ? `did_${getDeviceId()}` : '';
      const localFp = getDeviceFingerprintSync();
      const keyMatch = device_key && (device_key === localKey || device_key === didKey);
      const fpMatch = fingerprint_hash && localFp && fingerprint_hash.toLowerCase() === localFp.toLowerCase();
      if (!keyMatch && !fpMatch) {
        return;
      }
    }
    const text = reason || 'تم إنهاء جلستك';
    notifyChatMessage({
      scope: 'private',
      senderKind: 'system',
      senderName: 'إدارة المجلس',
      content: text,
      type: 'system',
      messageId: `force-logout-${text.slice(0, 24)}`
    });
=======
  ch.on('broadcast', { event: 'force:logout' }, (msg) => {
    const { reason } = unwrapPayload(msg) || {};
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    setToken('');
    state.user = null;
    state.deviceKey = null;
    disconnectSocket();
    toast(text, 'error', 6000);
    if (device_banned) {
      triggerRender('device-banned', text);
    } else {
      triggerRender('auth');
    }
  });

  bindChannelLifecycle(ch, {
    isCurrent: () => userChannel === ch,
    onSubscribed: () => { isUserSubscribed = true; },
    onDisconnected: () => { isUserSubscribed = false; }
  });
}

export function leaveActiveChat() {
  chatChannelSubscribed = false;
  sentTypingActive = false;
  lastTypingTopic = '';
  abortMissedSync();
  clearAllTypingTimers();
  if (activeChatChannel && sbClient) {
    sbClient.removeChannel(activeChatChannel).catch(() => {});
  }
  activeChatChannel = null;
  activeChatTopic = '';
}

function joinChatChannel(topic, catchUpOnSubscribe = false) {
  if (!sbClient || !topic) return;
  if (activeChatTopic === topic && activeChatChannel) return;
  leaveActiveChat();

  activeChatTopic = topic;
  const ch = sbClient.channel(topic, {
    config: { broadcast: { self: false } }
  });
  activeChatChannel = ch;

  ch.on('broadcast', { event: 'message:new' }, (raw) => {
    if (activeChatChannel !== ch) return;
    const msg = unwrapPayload(raw);
    if (!msg?.id) return;
    appendIncomingMessage(msg);
  });

  ch.on('broadcast', { event: 'message:updated' }, (raw) => {
    if (activeChatChannel !== ch) return;
    const msg = unwrapPayload(raw);
    if (!msg?.id) return;
    replaceUpdatedMessage(msg);
  });

  ch.on('broadcast', { event: 'message:deleted' }, (raw) => {
    if (activeChatChannel !== ch) return;
    const { id, room_id, dm_thread_id } = unwrapPayload(raw) || {};
    markMessageDeleted(id, room_id, dm_thread_id);
  });

  ch.on('broadcast', { event: 'typing:start' }, (raw) => {
    if (activeChatChannel !== ch) return;
    const { user_id, display_name, room_id, dm_thread_id } = unwrapPayload(raw) || {};
    if (user_id === state.user?.id) return;
    if (!isCurrentTarget(room_id, dm_thread_id)) return;
    state.typingUsers.set(user_id, display_name);
    clearTypingExpiry(user_id);
    typingExpiryTimers.set(user_id, setTimeout(() => {
      typingExpiryTimers.delete(user_id);
      if (state.typingUsers.delete(user_id)) triggerRender('typing');
    }, 4200));
    triggerRender('typing');
  });

  ch.on('broadcast', { event: 'typing:stop' }, (raw) => {
    if (activeChatChannel !== ch) return;
    const { user_id, room_id, dm_thread_id } = unwrapPayload(raw) || {};
    if (!isCurrentTarget(room_id, dm_thread_id)) return;
    clearTypingExpiry(user_id);
    if (state.typingUsers.delete(user_id)) triggerRender('typing');
  });

  let sawFirstSubscribe = false;
  bindChannelLifecycle(ch, {
    isCurrent: () => activeChatChannel === ch,
    onSubscribed: () => {
      chatChannelSubscribed = true;
      if (catchUpOnSubscribe || sawFirstSubscribe) {
        syncMissedMessages();
      }
      sawFirstSubscribe = true;
    },
    onDisconnected: () => {
      chatChannelSubscribed = false;
    }
  });
}

export function joinActiveChat({ kind, id, realtime_channel } = {}) {
  if (!id) return;
  if (kind === 'room') {
    const room = state.rooms.find(r => r.id === Number(id));
    const topic = realtime_channel || room?.realtime_channel || `majlis-room-${Number(id)}`;
    joinChatChannel(topic);
  } else if (kind === 'dm') {
    const thread = state.dmThreads.find(t => t.id === Number(id));
    const topic = realtime_channel || thread?.realtime_channel;
    if (topic) joinChatChannel(topic);
  }
}

export function emitTyping(action, payload = {}) {
  if (!activeChatChannel || !chatChannelSubscribed || !state.user) return;
  if (action === 'start') {
    const now = Date.now();
    if (activeChatTopic === lastTypingTopic && (now - lastTypingSentAt) < 2000) return;
    lastTypingSentAt = now;
    lastTypingTopic = activeChatTopic;
    sentTypingActive = true;
  } else if (action === 'stop') {
    if (!sentTypingActive) return;
    sentTypingActive = false;
    lastTypingSentAt = 0;
  } else {
    return;
  }
  activeChatChannel.send({
    type: 'broadcast',
    event: `typing:${action}`,
    payload: {
      user_id: state.user.id,
      display_name: state.user.display_name,
      room_id: payload.room_id || null,
      dm_thread_id: payload.dm_thread_id || null
    }
  }).catch(() => {});
}

function findMatchingOptimisticIndex(msg) {
  if (!msg || msg._optimistic || msg.user_id !== state.user?.id) return -1;
  const now = Date.now();
  return state.messages.findIndex(m =>
    m._optimistic &&
    m.user_id === msg.user_id &&
    m.content === msg.content &&
    (m.room_id || null) === (msg.room_id || null) &&
    (m.dm_thread_id || null) === (msg.dm_thread_id || null) &&
    (now - (m._createdAtMs || 0)) < 20000
  );
}

export function appendOptimisticMessage(msg) {
  if (!msg) return;
  state.messages.push(msg);
  triggerRender('messages-append', msg);
}

export function removeOptimisticMessage(tempId) {
  const idx = state.messages.findIndex(m => m._tempId === tempId);
  if (idx !== -1) {
    state.messages.splice(idx, 1);
    triggerRender('message-remove', tempId);
  }
}

export function appendIncomingMessage(msg, tempIdToReplace = null) {
  if (!msg?.id) return;
  const belongs = isCurrentTarget(msg.room_id, msg.dm_thread_id);
  if (belongs) {
    const existingIdx = state.messages.findIndex(m => m.id === msg.id);
    if (existingIdx !== -1) {
      return;
    }

    let optIdx = -1;
    if (tempIdToReplace) {
      optIdx = state.messages.findIndex(m => m._tempId === tempIdToReplace);
    }
    if (optIdx === -1) {
      optIdx = findMatchingOptimisticIndex(msg);
    }

    if (optIdx !== -1) {
      const oldTempId = state.messages[optIdx]._tempId;
      state.messages[optIdx] = msg;
      triggerRender('message-replace', { tempId: oldTempId, message: msg });
    } else {
      state.messages.push(msg);
      triggerRender('messages-append', msg);
    }

    if (msg.user_id && state.typingUsers.delete(msg.user_id)) {
      clearTypingExpiry(msg.user_id);
      triggerRender('typing');
    }
  }
  if (msg.room_id) {
    const r = state.rooms.find(x => x.id === msg.room_id);
    if (r) {
      r.last_message = { content: msg.content, type: msg.type, created_at: msg.created_at, display_name: msg.author?.display_name };
      triggerRender('sidebar-room-preview', msg.room_id);
    }
  }
}

export function replaceUpdatedMessage(msg) {
  if (!msg?.id) return;
  if (!isCurrentTarget(msg.room_id, msg.dm_thread_id)) return;
  const idx = state.messages.findIndex(m => m.id === msg.id);
  if (idx !== -1) {
    state.messages[idx] = msg;
    triggerRender('message-update', msg);
  }
  syncPinnedState(msg);
}

export function connectSocket() {
  disconnectSocket();
  const cfg = state.realtimeConfig;
  if (!state.user || !cfg?.enabled || !cfg.url || !cfg.anonKey || !window.supabase?.createClient) {
    return;
  }

  intentionalDisconnect = false;
  reconnectAttempts = 0;
  bindLifecycleListeners();

  sbClient = window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: {
      params: { eventsPerSecond: 10 },
      heartbeatIntervalMs: 15000,
      timeout: 10000
    }
  });

  // Compatibility shim delegating to unified Realtime helpers
  state.socket = {
    emit(event, payload = {}) {
      if (event === 'room:join') {
        joinActiveChat({ kind: 'room', id: payload.room_id, realtime_channel: payload.realtime_channel });
      } else if (event === 'dm:join') {
        joinActiveChat({ kind: 'dm', id: payload.thread_id, realtime_channel: payload.realtime_channel });
      } else if (event === 'room:leave' || event === 'dm:leave') {
        leaveActiveChat();
      } else if (event === 'typing:start') {
        emitTyping('start', payload);
      } else if (event === 'typing:stop') {
        emitTyping('stop', payload);
      }
    },
    disconnect() {
      disconnectSocket();
    }
  };

  subscribeGlobal();
  subscribeUserChannel();
  startHeartbeat();

  if (state.currentChat?.kind === 'room' || state.currentChat?.kind === 'dm') {
    joinActiveChat({
      kind: state.currentChat.kind,
      id: state.currentChat.id,
      realtime_channel: state.currentChat.data?.realtime_channel
    });
  }
}

export function disconnectSocket() {
  intentionalDisconnect = true;
  stopHeartbeat();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (lastPresenceTimer) {
    clearTimeout(lastPresenceTimer);
    lastPresenceTimer = null;
  }
  isGlobalSubscribed = false;
  isUserSubscribed = false;
  leaveActiveChat();
  if (sbClient) {
    if (globalChannel) {
      globalChannel.untrack?.().catch?.(() => {});
      sbClient.removeChannel(globalChannel).catch(() => {});
    }
    if (userChannel) sbClient.removeChannel(userChannel).catch(() => {});
    sbClient.removeAllChannels().catch(() => {});
  }
  globalChannel = null;
  userChannel = null;
  sbClient = null;
  state.socket = null;
}
