import { state, triggerRender, isStaff } from './state.js';
import { api, setToken, getDeviceId, getDeviceFingerprintSync } from './api.js';
import { toast, ROLE_LABELS } from './ui.js';
import { notifyChatMessage } from './notifications.js';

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
let reconnectAttempts = 0;
let lastTypingSentAt = 0;
let lastTypingTopic = '';
let sentTypingActive = false;
let lifecycleBound = false;
let syncingMissed = false;
const typingExpiryTimers = new Map();

function unwrapPayload(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  return raw.payload !== undefined ? raw.payload : raw;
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

export async function syncMissedMessages() {
  const cur = state.currentChat;
  if (!cur || !state.user || syncingMissed) return;
  const lastId = getLastConfirmedMessageId();
  if (!lastId) return;

  syncingMissed = true;
  try {
    const endpoint = cur.kind === 'room'
      ? `/rooms/${cur.id}/messages?after_id=${lastId}&limit=50`
      : `/dm/${cur.id}/messages?after_id=${lastId}&limit=50`;
    const res = await api(endpoint);
    // Ensure user hasn't switched rooms while fetching
    if (state.currentChat?.kind !== cur.kind || state.currentChat?.id !== cur.id) return;
    const incoming = res?.messages || [];
    for (const msg of incoming) {
      appendIncomingMessage(msg);
    }
  } catch {
    // Silent: next reconnect or visibility change will retry
  } finally {
    syncingMissed = false;
  }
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
    if (!isGlobalSubscribed && globalChannel && globalChannel.state !== 'joining') {
      subscribeGlobal();
    }
    if (!isUserSubscribed && userChannel && userChannel.state !== 'joining') {
      subscribeUserChannel();
    }
    if (!chatChannelSubscribed && activeChatTopic && activeChatChannel?.state !== 'joining') {
      const topic = activeChatTopic;
      leaveActiveChatChannel();
      joinChatChannel(topic, true);
    }
  }, delay);
}

function handleLifecycleWake() {
  if (intentionalDisconnect || !state.user) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (!sbClient) {
    connectSocket();
    syncMissedMessages();
    return;
  }
  if (!isGlobalSubscribed || !isUserSubscribed || (activeChatTopic && !chatChannelSubscribed)) {
    reconnectAttempts = 0;
    scheduleReconnect();
  }
  syncMissedMessages();
}

function bindLifecycleListeners() {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handleLifecycleWake();
  });
  window.addEventListener('online', handleLifecycleWake);
}

function subscribeGlobal() {
  if (!sbClient || !state.realtimeConfig?.globalChannel) return;
  if (globalChannel) {
    sbClient.removeChannel(globalChannel).catch(() => {});
    globalChannel = null;
  }
  isGlobalSubscribed = false;
  const topic = state.realtimeConfig.globalChannel;

  globalChannel = sbClient.channel(topic, {
    config: {
      presence: { key: String(state.user.id) },
      broadcast: { self: true }
    }
  });

  // Live online presence across all Vercel serverless users
  globalChannel.on('presence', { event: 'sync' }, () => {
    const presenceState = globalChannel?.presenceState?.() || {};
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
    state.onlineIds = nextOnline;
    for (const u of state.users) {
      u.online = state.onlineIds.has(u.id);
    }
    schedulePresenceRender();
  });

  globalChannel.on('broadcast', { event: 'user:updated' }, (msg) => {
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

  globalChannel.on('broadcast', { event: 'user:joined' }, (msg) => {
    const payload = unwrapPayload(msg);
    const u = payload?.user;
    if (!u?.id) return;
    if (!state.users.some(x => x.id === u.id)) {
      state.users.push({ ...u, online: state.onlineIds.has(u.id) });
      schedulePresenceRender();
    }
  });

  globalChannel.on('broadcast', { event: 'room:created' }, (msg) => {
    const room = unwrapPayload(msg);
    if (!room?.id) return;
    if (!state.rooms.some(r => r.id === room.id)) {
      state.rooms.push({ ...room, can_access: true });
      triggerRender('sidebar');
    }
  });

  globalChannel.on('broadcast', { event: 'room:updated' }, (msg) => {
    const room = unwrapPayload(msg);
    if (!room?.id) return;
    const idx = state.rooms.findIndex(r => r.id === room.id);
    if (idx !== -1) state.rooms[idx] = { ...state.rooms[idx], ...room };
    if (state.currentChat?.kind === 'room' && state.currentChat.id === room.id) {
      state.currentChat.data = { ...state.currentChat.data, ...room };
    }
    triggerRender('sidebar');
  });

  globalChannel.on('broadcast', { event: 'room:deleted' }, (msg) => {
    const { id } = unwrapPayload(msg) || {};
    state.rooms = state.rooms.filter(r => r.id !== id);
    triggerRender('sidebar');
  });

  globalChannel.on('broadcast', { event: 'settings:updated' }, (msg) => {
    const newSettings = unwrapPayload(msg) || {};
    state.settings = { ...state.settings, ...newSettings };
    state.announcementDismissed = false;
    document.title = `${state.settings.site_name || 'مجلس'} — منصة دردشة عربية`;
    triggerRender('chrome');
  });

  globalChannel.on('broadcast', { event: 'store:updated' }, () => {
    if (state.activeView === 'store') triggerRender('all');
  });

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
      isGlobalSubscribed = true;
      reconnectAttempts = 0;
      await globalChannel.track({
        user_id: state.user.id,
        display_name: state.user.display_name,
        online_at: new Date().toISOString()
      }).catch(() => {});
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      isGlobalSubscribed = false;
      scheduleReconnect();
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

  userChannel = sbClient.channel(topic, {
    config: { broadcast: { self: true } }
  });

  userChannel.on('broadcast', { event: 'coins:updated' }, (msg) => {
    const { coins, delta, reason, silent, notify_skip } = unwrapPayload(msg) || {};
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

  userChannel.on('broadcast', { event: 'coin_request:updated' }, (msg) => {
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
      triggerRender('all');
    }
  });

  userChannel.on('broadcast', { event: 'coin_request:new' }, (msg) => {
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

  userChannel.on('broadcast', { event: 'coin_request:reviewed' }, () => {
    if (state.activeView === 'coin_requests' || (state.activeView === 'admin' && state.adminTab === 'coin_requests')) {
      triggerRender('coin-requests-refresh');
    } else {
      triggerRender('coin-requests-sync');
    }
  });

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

  userChannel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      isUserSubscribed = true;
      reconnectAttempts = 0;
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      isUserSubscribed = false;
      scheduleReconnect();
    }
  });
}

function leaveActiveChatChannel() {
  chatChannelSubscribed = false;
  sentTypingActive = false;
  lastTypingTopic = '';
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
  leaveActiveChatChannel();

  activeChatTopic = topic;
  const ch = sbClient.channel(topic, {
    config: { broadcast: { self: false } }
  });
  activeChatChannel = ch;

  ch.on('broadcast', { event: 'message:new' }, (raw) => {
    const msg = unwrapPayload(raw);
    if (!msg?.id) return;
    appendIncomingMessage(msg);
  });

  ch.on('broadcast', { event: 'message:updated' }, (raw) => {
    const msg = unwrapPayload(raw);
    if (!msg?.id) return;
    replaceUpdatedMessage(msg);
  });

  ch.on('broadcast', { event: 'message:deleted' }, (raw) => {
    const { id } = unwrapPayload(raw) || {};
    const m = state.messages.find(x => x.id === id);
    if (m) {
      m.is_deleted = true;
      m.content = '';
      triggerRender('message-update', m);
    }
  });

  ch.on('broadcast', { event: 'typing:start' }, (raw) => {
    const { user_id, display_name, room_id, dm_thread_id } = unwrapPayload(raw) || {};
    if (user_id === state.user?.id) return;
    const cur = state.currentChat;
    if (!cur) return;
    if ((cur.kind === 'room' && cur.id === room_id) || (cur.kind === 'dm' && cur.id === dm_thread_id)) {
      state.typingUsers.set(user_id, display_name);
      clearTypingExpiry(user_id);
      typingExpiryTimers.set(user_id, setTimeout(() => {
        typingExpiryTimers.delete(user_id);
        if (state.typingUsers.delete(user_id)) triggerRender('typing');
      }, 4200));
      triggerRender('typing');
    }
  });

  ch.on('broadcast', { event: 'typing:stop' }, (raw) => {
    const { user_id } = unwrapPayload(raw) || {};
    clearTypingExpiry(user_id);
    if (state.typingUsers.delete(user_id)) triggerRender('typing');
  });

  let sawFirstSubscribe = false;
  ch.subscribe((status) => {
    if (activeChatChannel !== ch) return;
    if (status === 'SUBSCRIBED') {
      chatChannelSubscribed = true;
      reconnectAttempts = 0;
      if (catchUpOnSubscribe || sawFirstSubscribe) {
        syncMissedMessages();
      }
      sawFirstSubscribe = true;
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      chatChannelSubscribed = false;
      scheduleReconnect();
    }
  });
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
  const cur = state.currentChat;
  const belongs = cur && (
    (cur.kind === 'room' && msg.room_id === cur.id) ||
    (cur.kind === 'dm' && msg.dm_thread_id === cur.id)
  );
  if (belongs) {
    const existingIdx = state.messages.findIndex(m => m.id === msg.id);
    if (existingIdx !== -1) {
      // Already rendered (from ACK or broadcast)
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
  const idx = state.messages.findIndex(m => m.id === msg.id);
  if (idx !== -1) {
    state.messages[idx] = msg;
    triggerRender('message-update', msg);
  }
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

  // Compatibility shim matching existing emit interface
  state.socket = {
    emit(event, payload = {}) {
      if (event === 'room:join') {
        const room = state.rooms.find(r => r.id === Number(payload.room_id));
        const topic = payload.realtime_channel || room?.realtime_channel || `majlis-room-${Number(payload.room_id)}`;
        joinChatChannel(topic);
      } else if (event === 'dm:join') {
        const thread = state.dmThreads.find(t => t.id === Number(payload.thread_id));
        const topic = payload.realtime_channel || thread?.realtime_channel;
        if (topic) joinChatChannel(topic);
      } else if (event === 'room:leave' || event === 'dm:leave') {
        leaveActiveChatChannel();
      } else if (event === 'typing:start' && activeChatChannel && chatChannelSubscribed && state.user) {
        const now = Date.now();
        if (activeChatTopic === lastTypingTopic && (now - lastTypingSentAt) < 2000) return;
        lastTypingSentAt = now;
        lastTypingTopic = activeChatTopic;
        sentTypingActive = true;
        activeChatChannel.send({
          type: 'broadcast',
          event: 'typing:start',
          payload: {
            user_id: state.user.id,
            display_name: state.user.display_name,
            room_id: payload.room_id || null,
            dm_thread_id: payload.dm_thread_id || null
          }
        }).catch(() => {});
      } else if (event === 'typing:stop' && activeChatChannel && chatChannelSubscribed && state.user) {
        if (!sentTypingActive) return;
        sentTypingActive = false;
        lastTypingSentAt = 0;
        activeChatChannel.send({
          type: 'broadcast',
          event: 'typing:stop',
          payload: {
            user_id: state.user.id,
            display_name: state.user.display_name,
            room_id: payload.room_id || null,
            dm_thread_id: payload.dm_thread_id || null
          }
        }).catch(() => {});
      }
    },
    disconnect() {
      disconnectSocket();
    }
  };

  subscribeGlobal();
  subscribeUserChannel();

  if (state.currentChat?.kind === 'room') {
    state.socket.emit('room:join', {
      room_id: state.currentChat.id,
      realtime_channel: state.currentChat.data?.realtime_channel
    });
  } else if (state.currentChat?.kind === 'dm') {
    state.socket.emit('dm:join', {
      thread_id: state.currentChat.id,
      realtime_channel: state.currentChat.data?.realtime_channel
    });
  }
}

export function disconnectSocket() {
  intentionalDisconnect = true;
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
  leaveActiveChatChannel();
  if (sbClient) {
    if (globalChannel) sbClient.removeChannel(globalChannel).catch(() => {});
    if (userChannel) sbClient.removeChannel(userChannel).catch(() => {});
    sbClient.removeAllChannels().catch(() => {});
  }
  globalChannel = null;
  userChannel = null;
  sbClient = null;
  state.socket = null;
}
