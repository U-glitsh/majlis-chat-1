<<<<<<< HEAD
import { api } from '../api.js';
import { state, isStaff, setLocalCoins, triggerRender } from '../state.js';
=======
import { api, isAbortError } from '../api.js';
import { state, isStaff, triggerRender } from '../state.js';
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
import {
  appendIncomingMessage,
  appendOptimisticMessage,
  removeOptimisticMessage,
  replaceUpdatedMessage,
  joinActiveChat,
  leaveActiveChat,
  emitTyping,
  abortMissedSync,
  syncPinnedState,
  markMessageDeleted
} from '../socket.js';
import {
  escapeHtml, formatNumber, formatTime, formatDateTime,
  getDateKey, formatDateDivider, getTimestampMs, formatLastSeen,
  renderAvatar, renderUserName, renderRelationshipCard,
  renderRoleBadge, ROLE_LABELS, toast, openModal, bindImageLightbox, ICONS
} from '../ui.js';

const QUICK_EMOJIS = [
  '😀','😄','😂','😍','🥰','😎','🤩','🤔','😮','🙏',
  '👍','👏','🔥','❤️','✨','🌟','🎉','☕','🌹','💎',
  '👑','💯','🎯','🚀','💬','🤝','🎁','🪙'
];

const GROUP_WINDOW_MS = 5 * 60 * 1000;

let typingTimer = null;
let roomSearchTerm = '';
let memberSearchTerm = '';
let emojiOpen = false;
let editingMsgId = null;
let activeChatRequestSeq = 0;
let activeChatAbort = null;
let optimisticSeq = 0;
let resizeRaf = null;

export async function loadChatData() {
  const [roomsRes, dmRes, usersRes] = await Promise.all([
    api('/rooms'),
    api('/dm'),
    api('/users')
  ]);
  state.rooms = roomsRes.rooms || [];
  state.dmThreads = dmRes.threads || [];
  state.users = usersRes.users || [];
  for (const u of state.users) {
    if (u.online) state.onlineIds.add(u.id);
  }
  if (!state.currentChat && state.rooms.length > 0) {
    const first = state.rooms.find(r => r.can_access) || state.rooms[0];
    await selectRoom(first.id, false);
  }
}

let lastContainer = null;
let overlayMqBound = false;

function isOverlayDrawer() {
  return typeof window !== 'undefined' && window.innerWidth <= 1120;
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 720;
}

function syncDrawerClasses() {
  const sb = document.getElementById('rooms-sidebar');
  const dr = document.getElementById('members-drawer');
  const bd = document.getElementById('chat-drawer-backdrop');
  const toggleBtn = document.getElementById('toggle-drawer-btn');
  const layout = sb?.closest('.chat-layout');
  const overlay = isOverlayDrawer();

  sb?.classList.toggle('open', Boolean(state.mobileSidebarOpen));
  dr?.classList.toggle('open', Boolean(state.drawerOpen));
  bd?.classList.toggle('open', overlay && Boolean(state.mobileSidebarOpen || state.drawerOpen));
  toggleBtn?.classList.toggle('active', Boolean(state.drawerOpen));
  if (layout) layout.classList.toggle('no-drawer', !state.drawerOpen);
}

function closeOverlayDrawers() {
  state.mobileSidebarOpen = false;
  if (isOverlayDrawer()) state.drawerOpen = false;
}

function ensureOverlayMediaListener() {
  if (overlayMqBound || typeof window === 'undefined' || !window.matchMedia) return;
  overlayMqBound = true;
  const mq = window.matchMedia('(max-width: 1120px)');
  const handleChange = (e) => {
    if (e.matches) {
      state.drawerOpen = false;
      state.mobileSidebarOpen = false;
      syncDrawerClasses();
    }
  };
  if (mq.addEventListener) mq.addEventListener('change', handleChange);
  else if (mq.addListener) mq.addListener(handleChange);
}

async function switchChatTarget(kind, targetId, rerender = true) {
  const id = Number(targetId);
  if (!Number.isInteger(id) || id <= 0) return;

  // Cancel any older in-flight room/DM fetch & missed-message sync to prevent overlap
  const reqId = ++activeChatRequestSeq;
  if (activeChatAbort) {
    activeChatAbort.abort();
    activeChatAbort = null;
  }
  abortMissedSync();
  const controller = new AbortController();
  activeChatAbort = controller;

  const isRoom = kind === 'room';
  const endpoint = isRoom ? `/rooms/${id}/messages` : `/dm/${id}/messages`;

  try {
    const res = await api(endpoint, { signal: controller.signal });
    // Strict anti-overlap check: only commit the latest winning request
    if (reqId !== activeChatRequestSeq) return;

    const targetData = isRoom ? res.room : res.thread;
    state.currentChat = { kind, id, data: targetData };
    state.messages = res.messages || [];
    state.pinned = isRoom ? (res.pinned || []) : [];
    state.replyTo = null;
    state.typingUsers.clear();
    editingMsgId = null;
    emojiOpen = false;
    closeOverlayDrawers();

    joinActiveChat({ kind, id, realtime_channel: targetData?.realtime_channel });
    if (rerender) renderChatIntoCurrent();
  } catch (err) {
    if (isAbortError(err) || reqId !== activeChatRequestSeq) return;
    toast(err.message, 'error');
  } finally {
    if (activeChatAbort === controller) activeChatAbort = null;
  }
}

export async function selectRoom(roomId, rerender = true) {
  return switchChatTarget('room', roomId, rerender);
}

export async function selectDmThread(threadId, rerender = true) {
  return switchChatTarget('dm', threadId, rerender);
}

export async function startDmWithUser(userId) {
  try {
    const res = await api('/dm', { method: 'POST', body: { user_id: userId } });
<<<<<<< HEAD
    const dmRes = await api('/dm');
    state.dmThreads = dmRes.threads || [];
    state.activeView = 'chat';
    closeOverlayDrawers();
    await selectDmThread(res.thread.id, false);
    triggerRender('navigate', 'chat');
=======
    const thread = res.thread;
    if (thread?.id) {
      const idx = state.dmThreads.findIndex(t => Number(t.id) === Number(thread.id));
      if (idx !== -1) {
        state.dmThreads[idx] = { ...state.dmThreads[idx], ...thread };
        const [moved] = state.dmThreads.splice(idx, 1);
        state.dmThreads.unshift(moved);
      } else {
        state.dmThreads.unshift(thread);
      }
      state.activeView = 'chat';
      closeOverlayDrawers();
      await selectDmThread(thread.id, false);
      triggerRender('navigate', 'chat');
    }
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
  } catch (err) {
    toast(err.message, 'error');
  }
}

export function handleActiveRoomDeleted() {
  leaveActiveChat();
  state.currentChat = null;
  state.messages = [];
  state.pinned = [];
  state.replyTo = null;
  state.typingUsers.clear();
  if (state.rooms.length > 0) {
    const nextRoom = state.rooms.find(r => r.can_access) || state.rooms[0];
    toast('تم حذف الغرفة الحالية — تم نقلك إلى غرفة أخرى', 'info');
    selectRoom(nextRoom.id, state.activeView === 'chat');
  } else if (state.activeView === 'chat') {
    renderChatIntoCurrent();
  }
}

function renderChatIntoCurrent() {
  if (lastContainer) renderChatView(lastContainer);
}

function isRegularTextMessage(msg) {
  return Boolean(msg && (!msg.type || msg.type === 'text') && !msg.is_deleted);
}

function canGroupMessages(prev, cur) {
  if (!isRegularTextMessage(prev) || !isRegularTextMessage(cur)) return false;
  if (prev.user_id !== cur.user_id) return false;
  if (cur.reply_to && !cur.is_deleted) return false;
  const prevKey = getDateKey(prev.created_at);
  const curKey = getDateKey(cur.created_at);
  if (!prevKey || !curKey || prevKey !== curKey) return false;
  const delta = Math.abs(getTimestampMs(cur.created_at) - getTimestampMs(prev.created_at));
  return delta <= GROUP_WINDOW_MS;
}

function buildDateDividerHtml(iso) {
  const label = formatDateDivider(iso);
  if (!label) return '';
  return `<div class="date-divider" data-date-key="${escapeHtml(getDateKey(iso))}"><span>${escapeHtml(label)}</span></div>`;
}

function buildMessagesListHtml() {
  if (!state.messages.length) {
    return `
      <div class="empty-state">
        <div class="empty-icon">💬</div>
        <h4>لا توجد رسائل بعد</h4>
        <p>كن أول من يبدأ الحوار هنا واحصل على ${state.settings.coins_per_message || 4} عملات!</p>
      </div>
    `;
  }
  const parts = [];
  let lastDateKey = '';
  let prevMsg = null;
  for (const msg of state.messages) {
    const dk = getDateKey(msg.created_at);
    if (dk && dk !== lastDateKey) {
      parts.push(buildDateDividerHtml(msg.created_at));
      lastDateKey = dk;
      prevMsg = null;
    }
    const grouped = canGroupMessages(prevMsg, msg);
    parts.push(buildMessageHtml(msg, false, grouped));
    prevMsg = msg;
  }
  return parts.join('');
}

function buildSidebarListsHtml() {
  const q = roomSearchTerm.trim().toLowerCase();
  const filteredRooms = state.rooms.filter(r => !q || r.name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q));
  const filteredDms = state.dmThreads.filter(t => !q || t.other_user?.display_name?.toLowerCase().includes(q) || t.other_user?.username?.toLowerCase().includes(q));

  return `
    <div>
      <div class="sidebar-section-head">
        <span>غرف الدردشة</span>
        <span class="section-count">${filteredRooms.length}</span>
      </div>
      <div class="room-list">
        ${filteredRooms.map(room => {
          const active = state.currentChat?.kind === 'room' && state.currentChat.id === room.id;
          const lastPreview = room.last_message
            ? (room.last_message.type === 'gift' ? `🎁 ${room.last_message.display_name} أرسل هدية` : `${room.last_message.display_name}: ${room.last_message.content}`)
            : room.description;
          return `
            <button type="button" class="room-item ${active ? 'active' : ''} ${!room.can_access ? 'locked-role' : ''}" data-room-id="${room.id}">
              <span class="room-icon">${escapeHtml(room.icon || '💬')}</span>
              <div class="room-meta">
                <div class="room-name-row">
                  <span class="room-name">${escapeHtml(room.name)}</span>
                  ${room.is_locked ? '<span title="مقفلة">🔒</span>' : room.min_role === 'vip' ? '<span class="badge badge-vip">VIP</span>' : ''}
                </div>
                <div class="room-sub">${escapeHtml(lastPreview)}</div>
              </div>
            </button>
          `;
        }).join('') || `<p class="pane-empty-note">لا توجد غرف مطابقة</p>`}
      </div>
    </div>

    <div>
      <div class="sidebar-section-head">
        <span>الرسائل الخاصة</span>
        <span class="section-count">${filteredDms.length}</span>
      </div>
      <div class="room-list">
        ${filteredDms.map(t => {
          const other = t.other_user;
          if (!other) return '';
          const active = state.currentChat?.kind === 'dm' && state.currentChat.id === t.id;
          const online = state.onlineIds.has(other.id);
          return `
            <button type="button" class="room-item ${active ? 'active' : ''}" data-dm-id="${t.id}">
              ${renderAvatar(other, 'avatar-sm', true, online)}
              <div class="room-meta">
                <div class="room-name-row">
                  <span class="room-name">${escapeHtml(other.display_name)}</span>
                </div>
                <div class="room-sub">${escapeHtml(t.last_message?.content || `@${other.username}`)}</div>
              </div>
            </button>
          `;
        }).join('') || `<p class="pane-empty-note">اضغط على أي عضو لبدء محادثة خاصة</p>`}
      </div>
    </div>
  `;
}

function buildSidebarHtml() {
  return `
    <div class="sidebar-header">
      <div class="sidebar-brand-title">
        <strong>${escapeHtml(state.settings.site_name || 'مجلس')}</strong>
        <span><i class="pane-online-dot" aria-hidden="true"></i>${state.onlineIds.size} متصل الآن</span>
      </div>
      <div style="display:flex;gap:4px;">
        ${isStaff() ? `<button type="button" class="btn-icon" id="new-room-btn" title="إنشاء غرفة جديدة" aria-label="إنشاء غرفة جديدة">${ICONS.plus}</button>` : ''}
        <button type="button" class="btn-icon mobile-only" id="close-sidebar-btn" aria-label="إغلاق القائمة">${ICONS.close}</button>
      </div>
    </div>

    <div class="sidebar-search">
      <div class="search-field">
        <span class="search-field-icon" aria-hidden="true">${ICONS.search}</span>
        <input type="search" id="room-search-input" class="input" placeholder="ابحث عن غرفة أو محادثة…" value="${escapeHtml(roomSearchTerm)}" />
      </div>
    </div>

    <div class="sidebar-scroll" id="sidebar-scroll">
      ${buildSidebarListsHtml()}
    </div>

    <div class="sidebar-user-bar">
      <div class="sidebar-user-info" id="sidebar-open-profile">
        ${renderAvatar(state.user, 'avatar-sm', true, true)}
        <div style="min-width:0;">
          <strong>${escapeHtml(state.user.display_name)}</strong>
          <span id="sidebar-coins-text">🪙 ${formatNumber(state.user.coins)} عملة</span>
        </div>
      </div>
      <button type="button" class="btn-icon" id="sidebar-wallet-btn" title="المحفظة والمكافأة اليومية" aria-label="المحفظة">
        ${state.canClaimDaily ? '🎁' : '🪙'}
      </button>
    </div>
  `;
}

function buildMessageHtml(msg, isNew = false, isGrouped = false) {
  const enterCls = isNew ? ' msg-enter' : '';
  const dataAttrs = msg._tempId
    ? `data-temp-id="${escapeHtml(msg._tempId)}"`
    : `data-msg-id="${msg.id}"`;

  if (msg.type === 'gift') {
    const md = msg.metadata || {};
    const senderId = Number(msg.user_id) || 0;
    const recipientId = Number(md.recipient_id) || 0;
    const senderName = escapeHtml(msg.author?.display_name || 'عضو');
    const recipientName = escapeHtml(md.recipient_name || 'صديق');
    const giftName = escapeHtml(md.gift_name || 'هدية');
    const noteText = md.note && String(md.note).trim() !== String(md.gift_name || '').trim()
      ? String(md.note).trim()
      : '';
    const senderEl = senderId > 0
      ? `<button type="button" class="gift-card-name user-link-btn" data-user-card="${senderId}" title="عرض ملف ${senderName}"><bdi>${senderName}</bdi></button>`
      : `<bdi class="gift-card-name">${senderName}</bdi>`;
    const recipientEl = recipientId > 0
      ? `<button type="button" class="gift-card-name user-link-btn" data-user-card="${recipientId}" title="عرض ملف ${recipientName}"><bdi>${recipientName}</bdi></button>`
      : `<bdi class="gift-card-name">${recipientName}</bdi>`;
    return `
      <div class="msg-row center-card${enterCls}" ${dataAttrs}>
        <div class="gift-card">
          <div class="gift-card-icon-wrap" aria-hidden="true">
            <span class="gift-card-icon">${escapeHtml(md.gift_icon || '🎁')}</span>
          </div>
          <div class="gift-card-info">
            <div class="gift-card-header">
              ${senderEl}
              <span class="gift-card-verb">أهدى</span>
              ${recipientEl}
            </div>
            <div class="gift-card-meta">
              <span class="gift-card-title-chip"><bdi>${giftName}</bdi></span>
              ${noteText ? `<span class="gift-card-note">«${escapeHtml(noteText)}»</span>` : ''}
            </div>
            <span class="gift-card-reward">${ICONS.coin}<span>+${formatNumber(md.reward_coins || 0)} عملة للمستلم</span></span>
          </div>
        </div>
      </div>
    `;
  }
  if (msg.type === 'tip') {
    const md = msg.metadata || {};
    const senderId = Number(msg.user_id) || 0;
    const recipientId = Number(md.recipient_id) || 0;
    const senderName = escapeHtml(msg.author?.display_name || 'عضو');
    const recipientName = escapeHtml(md.recipient_name || 'صديق');
    const senderEl = senderId > 0
      ? `<button type="button" class="user-link-btn tip-user-link" data-user-card="${senderId}" title="عرض ملف ${senderName}"><bdi>${senderName}</bdi></button>`
      : `<bdi><strong>${senderName}</strong></bdi>`;
    const recipientEl = recipientId > 0
      ? `<button type="button" class="user-link-btn tip-user-link" data-user-card="${recipientId}" title="عرض ملف ${recipientName}"><bdi>${recipientName}</bdi></button>`
      : `<bdi><strong>${recipientName}</strong></bdi>`;
    return `
      <div class="msg-row center-card${enterCls}" ${dataAttrs}>
        <div class="system-msg tip-msg">
          <span class="tip-msg-icon" aria-hidden="true">${ICONS.coin}</span>
          <span>${senderEl} حوّل <strong>${formatNumber(md.amount || 0)} عملة</strong> إلى ${recipientEl}${msg.content ? ` — «${escapeHtml(msg.content)}»` : ''}</span>
        </div>
      </div>
    `;
  }
  if (msg.type === 'system') {
    return `<div class="msg-row center-card${enterCls}" ${dataAttrs}><div class="system-msg">${escapeHtml(msg.content)}</div></div>`;
  }

  const isOwn = msg.user_id === state.user?.id;
  const isSending = Boolean(msg._optimistic);
  const bubbleClass = msg.author?.cosmetics?.bubble?.preview_data?.cssClass || '';
  const canDelete = !isSending && (isOwn || isStaff());
  const canPin = !isSending && isStaff() && state.currentChat?.kind === 'room';
  const isEditing = !isSending && editingMsgId === msg.id;
  const groupedCls = isGrouped ? ' is-grouped' : '';
  const timeText = isSending ? 'جاري الإرسال…' : formatDateTime(msg.created_at);
  const shortTime = isSending ? '…' : formatTime(msg.created_at);

  return `
    <div class="msg-row ${isOwn ? 'own' : 'other'}${isSending ? ' is-sending' : ''}${groupedCls}${enterCls}" ${dataAttrs}>
      <div class="msg-avatar-slot${isGrouped ? '' : ' clickable'}" ${isGrouped ? 'aria-hidden="true"' : `data-user-card="${msg.user_id}"`}>
        ${isGrouped ? '' : renderAvatar(msg.author, 'avatar-sm')}
      </div>
      <div class="msg-body-wrap">
        ${isGrouped ? '' : `
          <div class="msg-meta">
            <span data-user-card="${msg.user_id}">${renderUserName(msg.author)}</span>
            ${renderRoleBadge(msg.author?.role)}
            <span class="msg-time">${timeText}</span>
            ${msg.edited_at ? '<span class="msg-edited">(معدّلة)</span>' : ''}
            ${msg.is_pinned ? `<span class="msg-pin-flag" title="رسالة مثبتة">${ICONS.pin}</span>` : ''}
          </div>
        `}

        <div class="msg-bubble-line">
          <div class="msg-bubble ${msg.is_deleted ? 'deleted' : bubbleClass}" ${isGrouped ? `title="${escapeHtml(timeText)}"` : ''}>
            ${msg.reply_to && !msg.is_deleted ? `
              <div class="msg-reply-quote">
                <strong>${escapeHtml(msg.reply_to.display_name)}</strong>
                <span>${escapeHtml(msg.reply_to.content)}</span>
              </div>
            ` : ''}
            ${isEditing ? `
              <div class="msg-edit-row">
                <input type="text" class="input msg-edit-input" id="edit-msg-input" value="${escapeHtml(msg.content)}" />
                <button type="button" class="btn btn-primary btn-sm" id="save-edit-btn">حفظ</button>
                <button type="button" class="btn btn-ghost btn-sm" id="cancel-edit-btn">إلغاء</button>
              </div>
            ` : (msg.is_deleted ? 'تم حذف هذه الرسالة' : escapeHtml(msg.content).replace(/\n/g, '<br>'))}
          </div>

          ${!msg.is_deleted && !isSending ? `
            <div class="msg-actions" role="toolbar" aria-label="إجراءات الرسالة">
              <button type="button" class="msg-action-btn" title="رد" aria-label="رد" data-reply-msg="${msg.id}">${ICONS.reply}</button>
              <button type="button" class="msg-action-btn" title="إعجاب" aria-label="إعجاب" data-react-msg="${msg.id}" data-react-emoji="❤️">❤️</button>
              <button type="button" class="msg-action-btn" title="نار" aria-label="نار" data-react-msg="${msg.id}" data-react-emoji="🔥">🔥</button>
              <button type="button" class="msg-action-btn" title="تصفيق" aria-label="تصفيق" data-react-msg="${msg.id}" data-react-emoji="👏">👏</button>
              ${isOwn ? `<button type="button" class="msg-action-btn" title="تعديل" aria-label="تعديل" data-edit-msg="${msg.id}">${ICONS.edit}</button>` : ''}
              ${canPin ? `<button type="button" class="msg-action-btn" title="تثبيت/إلغاء" aria-label="تثبيت" data-pin-msg="${msg.id}">${ICONS.pin}</button>` : ''}
              ${!isOwn ? `<button type="button" class="msg-action-btn" title="إبلاغ" aria-label="إبلاغ" data-report-msg="${msg.id}">${ICONS.flag}</button>` : ''}
              ${canDelete ? `<button type="button" class="msg-action-btn danger" title="حذف" aria-label="حذف" data-delete-msg="${msg.id}">${ICONS.trash}</button>` : ''}
            </div>
          ` : ''}

          ${isGrouped && !msg.is_deleted ? `<span class="msg-group-time">${escapeHtml(shortTime)}${msg.edited_at ? ' • معدّلة' : ''}</span>` : ''}
        </div>

        ${!msg.is_deleted && msg.reactions?.length ? `
          <div class="msg-reactions">
            ${msg.reactions.map(r => `
              <button type="button" class="reaction-chip ${r.user_ids.includes(state.user?.id) ? 'mine' : ''}" data-react-msg="${msg.id}" data-react-emoji="${escapeHtml(r.emoji)}">
                <span>${escapeHtml(r.emoji)}</span><span>${r.count}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function buildMembersListsHtml() {
  const q = memberSearchTerm.trim().toLowerCase();
  const matches = (u) => !q || (u.display_name || '').toLowerCase().includes(q) || (u.username || '').toLowerCase().includes(q);
  const onlineList = state.users.filter(u => state.onlineIds.has(u.id) && matches(u));
  const offlineList = state.users.filter(u => !state.onlineIds.has(u.id) && matches(u));

  const renderItem = (u, online) => `
    <button type="button" class="member-item${online ? '' : ' is-offline'}" data-user-card="${u.id}">
      ${renderAvatar(u, 'avatar-sm', true, online)}
      <div class="member-item-meta">
        <strong>${renderUserName(u)}</strong>
        <span>${ROLE_LABELS[u.role] || 'عضو'} • مستوى ${u.level || 1}</span>
      </div>
    </button>
  `;

  return `
    <div>
      <div class="sidebar-section-head">
        <span>متصلون الآن</span>
        <span class="section-count">${onlineList.length}</span>
      </div>
      <div class="member-list">
        ${onlineList.map(u => renderItem(u, true)).join('') || '<p class="pane-empty-note">لا يوجد أعضاء مطابقون</p>'}
      </div>
    </div>
    <div>
      <div class="sidebar-section-head">
        <span>غير متصلين</span>
        <span class="section-count">${offlineList.length}</span>
      </div>
      <div class="member-list">
        ${offlineList.map(u => renderItem(u, false)).join('') || '<p class="pane-empty-note">لا يوجد</p>'}
      </div>
    </div>
  `;
}

function buildMembersDrawerFooterText() {
  const total = state.users.length;
  const onlineCount = state.users.filter(u => state.onlineIds.has(u.id)).length;
  return `<i class="pane-online-dot" aria-hidden="true"></i><span><strong>${formatNumber(onlineCount)}</strong> متصل من أصل <strong>${formatNumber(total)}</strong> عضو</span>`;
}

function buildMembersDrawerHtml() {
  const onlineCount = state.users.filter(u => state.onlineIds.has(u.id)).length;
  return `
    <div class="drawer-header">
      <div class="drawer-header-title">
        <strong>أعضاء المجلس</strong>
        <span>${formatNumber(onlineCount)} متصل • ${formatNumber(state.users.length)} إجمالي</span>
      </div>
      <button type="button" class="btn-icon" id="close-drawer-btn" title="إخفاء" aria-label="إخفاء قائمة الأعضاء">${ICONS.close}</button>
    </div>
    <div class="drawer-search">
      <div class="search-field">
        <span class="search-field-icon" aria-hidden="true">${ICONS.search}</span>
        <input type="search" id="members-search-input" class="input" placeholder="ابحث عن عضو…" value="${escapeHtml(memberSearchTerm)}" />
      </div>
    </div>
    <div class="drawer-scroll" id="drawer-scroll">
      ${buildMembersListsHtml()}
    </div>
    <div class="drawer-footer">
      <div class="drawer-footer-stat" id="drawer-footer-stat">${buildMembersDrawerFooterText()}</div>
    </div>
  `;
}

function buildChatTopbarInnerHtml() {
  const cur = state.currentChat;
  const isRoom = cur?.kind === 'room';
  const isDm = cur?.kind === 'dm';
  const title = isRoom ? cur.data.name : isDm ? cur.data.other_user?.display_name : 'اختر غرفة للبدء';
  const subtitle = isRoom
    ? cur.data.description
    : isDm
      ? `@${cur.data.other_user?.username || ''} • محادثة خاصة`
      : 'ابدأ المحادثة مع أعضاء المجلس';
  const icon = isRoom ? cur.data.icon : isDm ? '✉️' : '💬';
  return `
    <div class="chat-topbar-info">
      <button type="button" class="btn-icon topbar-btn mobile-only" id="open-sidebar-btn" aria-label="قائمة الغرف" title="قائمة الغرف">${ICONS.menu}</button>
      <span class="room-icon chat-topbar-icon" aria-hidden="true">${escapeHtml(icon || '💬')}</span>
      <div class="chat-topbar-title">
        <h2>
          <span class="chat-topbar-name">${escapeHtml(title)}</span>
          ${isRoom && cur.data.is_locked ? '<span class="badge badge-danger">مقفلة</span>' : ''}
          ${isRoom && cur.data.slow_mode_seconds > 0 ? `<span class="badge badge-warning">بطيء ${cur.data.slow_mode_seconds}ث</span>` : ''}
        </h2>
        <p>${escapeHtml(subtitle)}</p>
      </div>
    </div>

    <div class="chat-topbar-actions">
      <button type="button" class="coin-pill" id="topbar-coin-pill" title="المحفظة والعملات" aria-label="المحفظة والعملات">
        ${ICONS.coin}<span id="topbar-coins-num">${formatNumber(state.user?.coins)}</span>
      </button>
      <button type="button" class="btn-icon topbar-btn" id="topbar-gift-btn" title="إرسال هدية" aria-label="إرسال هدية">${ICONS.gift}</button>
      <button type="button" class="btn-icon topbar-btn" id="topbar-tip-btn" title="تحويل عملات سريع" aria-label="تحويل عملات">${ICONS.transfer}</button>
      <button type="button" class="btn-icon topbar-btn ${state.drawerOpen ? 'active' : ''}" id="toggle-drawer-btn" title="قائمة الأعضاء" aria-label="قائمة الأعضاء">${ICONS.users}</button>
    </div>
  `;
}

function buildPinnedStripHtml() {
  if (!state.pinned.length) return '';
  return `
    <div class="pinned-strip">
      <div class="pinned-strip-inner">
        <span class="pinned-strip-icon" aria-hidden="true">${ICONS.pin}</span>
        <strong>مثبتة:</strong>
        <span class="pinned-strip-text">${escapeHtml(state.pinned[0].content)}</span>
      </div>
    </div>
  `;
}

export function updateChatTopbarDom() {
  const el = document.getElementById('chat-topbar');
  if (el) el.innerHTML = buildChatTopbarInnerHtml();
}

export function updatePinnedStripDom() {
  const slot = document.getElementById('pinned-strip-slot');
  if (slot) slot.innerHTML = buildPinnedStripHtml();
}

export function renderChatView(container) {
  lastContainer = container;
  ensureOverlayMediaListener();
  const cur = state.currentChat;
  const isRoom = cur?.kind === 'room';
  const isDm = cur?.kind === 'dm';
  const title = isRoom ? cur.data.name : isDm ? cur.data.other_user?.display_name : 'اختر غرفة للبدء';
  const subtitleHtml = isRoom
    ? escapeHtml(cur.data.description || '')
    : isDm
      ? (() => {
          const other = cur.data.other_user || {};
          const otherId = Number(other.id);
          const isOnline = state.onlineIds.has(otherId) || Boolean(other.online);
          const cachedUser = state.users.find(u => Number(u.id) === otherId);
          const lastSeen = cachedUser?.last_seen || other.last_seen || null;
          return `<span data-dm-presence="${otherId}">${escapeHtml(formatLastSeen(lastSeen, isOnline))}</span>`;
        })()
      : 'ابدأ المحادثة مع أعضاء المجلس';
  const icon = isRoom ? cur.data.icon : isDm ? '✉️' : '💬';
  const backdropOpen = isOverlayDrawer() && (state.mobileSidebarOpen || state.drawerOpen);

  container.innerHTML = `
    <div class="chat-layout ${state.drawerOpen ? '' : 'no-drawer'}">
      <div class="chat-drawer-backdrop ${backdropOpen ? 'open' : ''}" id="chat-drawer-backdrop"></div>

      <aside class="rooms-sidebar ${state.mobileSidebarOpen ? 'open' : ''}" id="rooms-sidebar">
        ${buildSidebarHtml()}
      </aside>

      <section class="chat-stage">
<<<<<<< HEAD
        <header class="chat-topbar">
          <div class="chat-topbar-info">
            <button type="button" class="btn-icon topbar-btn mobile-only" id="open-sidebar-btn" aria-label="قائمة الغرف" title="قائمة الغرف">${ICONS.menu}</button>
            <span class="room-icon chat-topbar-icon" aria-hidden="true">${escapeHtml(icon || '💬')}</span>
            <div class="chat-topbar-title">
              <h2>
                <span class="chat-topbar-name">${escapeHtml(title)}</span>
                ${isRoom && cur.data.is_locked ? '<span class="badge badge-danger">مقفلة</span>' : ''}
                ${isRoom && cur.data.slow_mode_seconds > 0 ? `<span class="badge badge-warning">بطيء ${cur.data.slow_mode_seconds}ث</span>` : ''}
              </h2>
              <p>${subtitleHtml}</p>
            </div>
          </div>

          <div class="chat-topbar-actions">
            <button type="button" class="coin-pill" id="topbar-coin-pill" title="المحفظة والعملات" aria-label="المحفظة والعملات">
              ${ICONS.coin}<span id="topbar-coins-num">${formatNumber(state.user?.coins)}</span>
            </button>
            <button type="button" class="btn-icon topbar-btn" id="topbar-gift-btn" title="إرسال هدية" aria-label="إرسال هدية">${ICONS.gift}</button>
            <button type="button" class="btn-icon topbar-btn" id="topbar-tip-btn" title="تحويل عملات سريع" aria-label="تحويل عملات">${ICONS.transfer}</button>
            <button type="button" class="btn-icon topbar-btn ${state.drawerOpen ? 'active' : ''}" id="toggle-drawer-btn" title="قائمة الأعضاء" aria-label="قائمة الأعضاء">${ICONS.users}</button>
          </div>
=======
        <header class="chat-topbar" id="chat-topbar">
          ${buildChatTopbarInnerHtml()}
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
        </header>

        <div id="pinned-strip-slot">${buildPinnedStripHtml()}</div>

        <div class="messages-wrap">
          <div class="messages-scroll" id="messages-scroll">
            <div class="messages-inner" id="messages-inner">
              ${buildMessagesListHtml()}
            </div>
          </div>
          <button type="button" class="scroll-bottom-btn" id="scroll-bottom-btn" title="العودة لآخر رسالة" aria-label="العودة لآخر رسالة">
            ${ICONS.chevronDown}
          </button>
        </div>

        <div class="typing-bar" id="typing-bar">
          <div class="typing-bar-inner" id="typing-bar-inner">${buildTypingHtml()}</div>
        </div>

        <div class="composer-wrap">
          <div class="composer-inner">
            <div id="emoji-popover-slot"></div>
            <div id="reply-bar-slot">${buildReplyBarHtml()}</div>
            <div class="composer-box">
              <div class="composer-tools">
                <button type="button" class="btn-icon" id="emoji-toggle-btn" title="رموز تعبيرية" aria-label="رموز تعبيرية">${ICONS.smile}</button>
                <button type="button" class="btn-icon" id="composer-gift-btn" title="إرسال هدية" aria-label="إرسال هدية">${ICONS.gift}</button>
              </div>
              <textarea
                id="composer-input"
                class="composer-input"
                rows="1"
                placeholder="${cur ? (isMobileViewport() ? 'اكتب رسالتك…' : `اكتب رسالتك في ${escapeHtml(title)}…`) : 'اختر غرفة للبدء…'}"
                ${!cur ? 'disabled' : ''}
              ></textarea>
              <button type="button" class="composer-send-btn" id="send-msg-btn" title="إرسال" aria-label="إرسال" ${!cur ? 'disabled' : ''}>
                ${ICONS.send}
              </button>
            </div>
            <div class="composer-hint">
              <span>Enter للإرسال • Shift+Enter لسطر جديد</span>
              <span>+${state.settings.coins_per_message || 4} عملات لكل رسالة تفاعلية</span>
            </div>
          </div>
        </div>
      </section>

      <aside class="members-drawer ${state.drawerOpen ? 'open' : ''}" id="members-drawer">
        ${buildMembersDrawerHtml()}
      </aside>
    </div>
  `;

  scrollMessagesToBottom();
  bindChatEvents(container);
}

function buildReplyBarHtml() {
  if (!state.replyTo) return '';
  return `
    <div class="reply-preview-bar">
      <span>الرد على <strong>${escapeHtml(state.replyTo.author?.display_name || '')}</strong>: ${escapeHtml((state.replyTo.content || '').slice(0, 70))}</span>
      <button type="button" class="btn-icon" id="cancel-reply-btn" style="width:24px;height:24px;" aria-label="إلغاء الرد">${ICONS.close}</button>
    </div>
  `;
}

function updateReplyBarDom() {
  const slot = document.getElementById('reply-bar-slot');
  if (slot) slot.innerHTML = buildReplyBarHtml();
}

function renderEmojiPopoverDom() {
  const slot = document.getElementById('emoji-popover-slot');
  if (!slot) return;
  slot.innerHTML = emojiOpen
    ? `<div class="emoji-popover" id="emoji-popover">
        ${QUICK_EMOJIS.map(em => `<button type="button" class="emoji-cell" data-insert-emoji="${em}">${em}</button>`).join('')}
      </div>`
    : '';
}

function buildTypingHtml() {
  const names = Array.from(state.typingUsers.values());
  if (names.length === 0) return '';
  const text = names.length === 1
    ? `${escapeHtml(names[0])} يكتب الآن…`
    : `${escapeHtml(names.slice(0, 2).join(' و '))} يكتبان الآن…`;
  return `<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${text}</span>`;
}

function createElementFromHtml(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}

function createMessageElement(msg, isNew = false, isGrouped = false) {
  return createElementFromHtml(buildMessageHtml(msg, isNew, isGrouped));
}

function isNearBottom(el, threshold = 150) {
  return (el.scrollHeight - el.scrollTop - el.clientHeight) <= threshold;
}

function syncScrollBottomBtn() {
  const scroller = document.getElementById('messages-scroll');
  const btn = document.getElementById('scroll-bottom-btn');
  if (!scroller || !btn) return;
  btn.classList.toggle('visible', !isNearBottom(scroller, 200));
}

function getMessagesContainer() {
  return document.getElementById('messages-inner') || document.getElementById('messages-scroll');
}

function getGroupingForIndex(idx) {
  if (idx <= 0 || idx >= state.messages.length) return false;
  return canGroupMessages(state.messages[idx - 1], state.messages[idx]);
}

export function appendMessageDom(msg) {
  const scroller = document.getElementById('messages-scroll');
  const inner = getMessagesContainer();
  if (!scroller || !inner || !msg) return;
  // Avoid duplicating existing node
  if (msg._tempId && inner.querySelector(`[data-temp-id="${msg._tempId}"]`)) return;
  if (msg.id && !msg._optimistic && inner.querySelector(`[data-msg-id="${msg.id}"]`)) return;

  const shouldScroll = msg.user_id === state.user?.id || isNearBottom(scroller);
  const empty = inner.querySelector('.empty-state');
  if (empty) empty.remove();

  // Check if we need a new date divider before this message
  const msgDateKey = getDateKey(msg.created_at);
  const dividers = inner.querySelectorAll('.date-divider');
  const lastDividerKey = dividers.length ? dividers[dividers.length - 1].dataset.dateKey : '';
  let insertedDivider = false;
  if (msgDateKey && msgDateKey !== lastDividerKey) {
    const divNode = createElementFromHtml(buildDateDividerHtml(msg.created_at));
    if (divNode) {
      inner.appendChild(divNode);
      insertedDivider = true;
    }
  }

  // Determine grouping from state.messages
  const idx = msg._tempId
    ? state.messages.findIndex(m => m._tempId === msg._tempId)
    : state.messages.findIndex(m => m.id === msg.id);
  const isGrouped = !insertedDivider && (idx > 0 ? canGroupMessages(state.messages[idx - 1], msg) : false);

  const node = createMessageElement(msg, true, isGrouped);
  if (node) inner.appendChild(node);

  // Keep DOM bounded on very long live sessions if user is following bottom
  if (shouldScroll && state.messages.length > 260) {
    const excess = state.messages.length - 220;
    state.messages.splice(0, excess);
    inner.innerHTML = buildMessagesListHtml();
  }

  if (shouldScroll) scroller.scrollTop = scroller.scrollHeight;
  syncScrollBottomBtn();
}

export function replaceOptimisticMessageDom(tempId, msg) {
  const inner = getMessagesContainer();
  if (!inner || !tempId || !msg) return;
  const oldEl = inner.querySelector(`[data-temp-id="${tempId}"]`);
  const idx = state.messages.findIndex(m => m.id === msg.id);
  const isGrouped = oldEl ? oldEl.classList.contains('is-grouped') : getGroupingForIndex(idx);
  const nextEl = createMessageElement(msg, false, isGrouped);
  if (oldEl && nextEl) {
    oldEl.replaceWith(nextEl);
  } else {
    appendMessageDom(msg);
  }
}

export function updateSingleMessageDom(msg) {
  const inner = getMessagesContainer();
  if (!inner || !msg?.id) return;
  const oldEl = inner.querySelector(`[data-msg-id="${msg.id}"]`);
  if (!oldEl) return;
  const idx = state.messages.findIndex(m => m.id === msg.id);
  const isGrouped = getGroupingForIndex(idx);
  const nextEl = createMessageElement(msg, false, isGrouped);
  if (nextEl) {
    oldEl.replaceWith(nextEl);
    // Re-evaluate next message grouping in case this message was deleted
    if (idx !== -1 && idx + 1 < state.messages.length) {
      const siblingMsg = state.messages[idx + 1];
      const siblingEl = inner.querySelector(`[data-msg-id="${siblingMsg.id}"]`);
      if (siblingEl) {
        const shouldSiblingGroup = canGroupMessages(msg, siblingMsg);
        if (siblingEl.classList.contains('is-grouped') !== shouldSiblingGroup) {
          const rebuilt = createMessageElement(siblingMsg, false, shouldSiblingGroup);
          if (rebuilt) siblingEl.replaceWith(rebuilt);
        }
      }
    }
  }
}

export function removeMessageDom(tempId) {
  const inner = getMessagesContainer();
  if (!inner || !tempId) return;
  inner.querySelector(`[data-temp-id="${tempId}"]`)?.remove();
}

export function updateAuthorMessagesDom(userId) {
  const inner = getMessagesContainer();
  if (!inner) return;
  for (const m of state.messages) {
    if (m.user_id === userId) updateSingleMessageDom(m);
  }
}

export function updateMessagesDom(scrollBottom = false) {
  const inner = getMessagesContainer();
  if (!inner) return;
  inner.innerHTML = buildMessagesListHtml();
  if (scrollBottom) scrollMessagesToBottom();
  syncScrollBottomBtn();
}

export function updateTypingDom() {
  const el = document.getElementById('typing-bar-inner');
  if (el) el.innerHTML = buildTypingHtml();
}

function updateMembersListsDom() {
  const scroll = document.getElementById('drawer-scroll');
  if (scroll) scroll.innerHTML = buildMembersListsHtml();
}

export function updatePresenceDom() {
  const drawer = document.getElementById('members-drawer');
  if (drawer) {
    const scroll = document.getElementById('drawer-scroll');
    if (scroll) {
      updateMembersListsDom();
      const onlineCount = state.users.filter(u => state.onlineIds.has(u.id)).length;
      const headerMeta = drawer.querySelector('.drawer-header-title span');
      if (headerMeta) headerMeta.textContent = `${formatNumber(onlineCount)} متصل • ${formatNumber(state.users.length)} إجمالي`;
      const footerStat = document.getElementById('drawer-footer-stat');
      if (footerStat) footerStat.innerHTML = buildMembersDrawerFooterText();
    } else {
      drawer.innerHTML = buildMembersDrawerHtml();
    }
  }
  const sb = document.getElementById('rooms-sidebar');
  if (sb) {
    const countSpan = sb.querySelector('.sidebar-brand-title span');
    if (countSpan) countSpan.innerHTML = `<i class="pane-online-dot" aria-hidden="true"></i>${state.onlineIds.size} متصل الآن`;
    sb.querySelectorAll('[data-dm-id]').forEach(btn => {
      const tid = Number(btn.dataset.dmId);
      const thread = state.dmThreads.find(t => Number(t.id) === tid);
      const dot = btn.querySelector('.status-dot');
      if (thread?.other_user && dot) {
        dot.classList.toggle('online', state.onlineIds.has(Number(thread.other_user.id)));
      }
    });
  }
  const dmPresenceEl = document.querySelector('[data-dm-presence]');
  if (dmPresenceEl) {
    const uid = Number(dmPresenceEl.dataset.dmPresence);
    const cachedUser = state.users.find(u => Number(u.id) === uid);
    const curOther = state.currentChat?.kind === 'dm' && Number(state.currentChat.data?.other_user?.id) === uid
      ? state.currentChat.data.other_user
      : null;
    const isOnline = state.onlineIds.has(uid);
    const lastSeen = cachedUser?.last_seen || curOther?.last_seen || null;
    dmPresenceEl.textContent = formatLastSeen(lastSeen, isOnline);
  }
}

function updateSidebarListsDom() {
  const scroll = document.getElementById('sidebar-scroll');
  if (scroll) {
    scroll.innerHTML = buildSidebarListsHtml();
  }
}

export function updateRoomPreviewDom(roomId) {
  const room = state.rooms.find(r => r.id === roomId);
  if (!room) return;
  const btn = document.querySelector(`#rooms-sidebar [data-room-id="${roomId}"]`);
  const sub = btn?.querySelector('.room-sub');
  if (!sub) return;
  sub.textContent = room.last_message
    ? (room.last_message.type === 'gift' ? `🎁 ${room.last_message.display_name} أرسل هدية` : `${room.last_message.display_name}: ${room.last_message.content}`)
    : (room.description || '');
}

export function updateSidebarDom() {
  const scroll = document.getElementById('sidebar-scroll');
  const sb = document.getElementById('rooms-sidebar');
  if (scroll && sb) {
    updateSidebarListsDom();
    const countSpan = sb.querySelector('.sidebar-brand-title span');
    if (countSpan) countSpan.innerHTML = `<i class="pane-online-dot" aria-hidden="true"></i>${state.onlineIds.size} متصل الآن`;
    const coinSpan = sb.querySelector('#sidebar-coins-text');
    if (coinSpan) coinSpan.textContent = `🪙 ${formatNumber(state.user?.coins)} عملة`;
  } else if (sb) {
    sb.innerHTML = buildSidebarHtml();
  }
}

function scrollMessagesToBottom(smooth = false) {
  const list = document.getElementById('messages-scroll');
  if (!list) return;
  if (smooth) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  else list.scrollTop = list.scrollHeight;
  syncScrollBottomBtn();
}

function bindSidebarEvents(root) {
  root.addEventListener('input', (e) => {
    if (e.target.id === 'room-search-input') {
      roomSearchTerm = e.target.value;
      updateSidebarListsDom();
    }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('#close-sidebar-btn')) {
      state.mobileSidebarOpen = false;
      syncDrawerClasses();
      return;
    }
    const roomBtn = e.target.closest('[data-room-id]');
    if (roomBtn) {
      selectRoom(Number(roomBtn.dataset.roomId));
      return;
    }
    const dmBtn = e.target.closest('[data-dm-id]');
    if (dmBtn) {
      selectDmThread(Number(dmBtn.dataset.dmId));
      return;
    }
    if (e.target.closest('#new-room-btn')) {
      openCreateRoomModal();
      return;
    }
    if (e.target.closest('#sidebar-open-profile')) {
      closeOverlayDrawers();
      triggerRender('navigate', 'profile');
      return;
    }
    if (e.target.closest('#sidebar-wallet-btn')) {
      closeOverlayDrawers();
      triggerRender('navigate', 'wallet');
    }
  });
}

function bindMessageActions(container) {
  container.addEventListener('click', async (e) => {
    const reactBtn = e.target.closest('[data-react-msg]');
    if (reactBtn) {
      const msgId = Number(reactBtn.dataset.reactMsg);
      const emoji = reactBtn.dataset.reactEmoji;
      const msg = state.messages.find(x => x.id === msgId);
      const myId = state.user?.id;
      if (!msg || msg._optimistic || !emoji || !myId) return;

      // Optimistic reaction toggle with snapshot rollback
      const prevReactions = (msg.reactions || []).map(r => ({ ...r, user_ids: [...(r.user_ids || [])] }));
      const nextReactions = prevReactions.map(r => ({ ...r, user_ids: [...r.user_ids] }));
      const rIdx = nextReactions.findIndex(r => r.emoji === emoji);
      if (rIdx !== -1) {
        const uids = nextReactions[rIdx].user_ids;
        const uIdx = uids.indexOf(myId);
        if (uIdx !== -1) {
          uids.splice(uIdx, 1);
          nextReactions[rIdx].count = uids.length;
          if (uids.length === 0) nextReactions.splice(rIdx, 1);
        } else {
          uids.push(myId);
          nextReactions[rIdx].count = uids.length;
        }
      } else {
        nextReactions.push({ emoji, count: 1, user_ids: [myId] });
      }
      msg.reactions = nextReactions;
      updateSingleMessageDom(msg);

      try {
        const res = await api(`/messages/${msgId}/react`, {
          method: 'POST',
          body: { emoji }
        });
        if (res?.message) replaceUpdatedMessage(res.message);
      } catch (err) {
        msg.reactions = prevReactions;
        updateSingleMessageDom(msg);
        toast(err.message, 'error');
      }
      return;
    }

    const replyBtn = e.target.closest('[data-reply-msg]');
    if (replyBtn) {
      const m = state.messages.find(x => x.id === Number(replyBtn.dataset.replyMsg));
      if (m) {
        state.replyTo = m;
        updateReplyBarDom();
        document.getElementById('composer-input')?.focus();
      }
      return;
    }

    const editBtn = e.target.closest('[data-edit-msg]');
    if (editBtn) {
      const prevEditId = editingMsgId;
      editingMsgId = Number(editBtn.dataset.editMsg);
      if (prevEditId) {
        const prevMsg = state.messages.find(x => x.id === prevEditId);
        if (prevMsg) updateSingleMessageDom(prevMsg);
      }
      const curMsg = state.messages.find(x => x.id === editingMsgId);
      if (curMsg) updateSingleMessageDom(curMsg);
      document.getElementById('edit-msg-input')?.focus();
      return;
    }

    if (e.target.closest('#cancel-edit-btn')) {
      const prevEditId = editingMsgId;
      editingMsgId = null;
      const prevMsg = state.messages.find(x => x.id === prevEditId);
      if (prevMsg) updateSingleMessageDom(prevMsg);
      return;
    }

    if (e.target.closest('#save-edit-btn')) {
      const val = document.getElementById('edit-msg-input')?.value?.trim();
      const targetId = editingMsgId;
      if (!val || !targetId) return;
      const msg = state.messages.find(x => x.id === targetId);
      const prevContent = msg?.content;
      const prevEditedAt = msg?.edited_at;

      // Optimistic edit update with snapshot rollback
      editingMsgId = null;
      if (msg) {
        msg.content = val;
        msg.edited_at = new Date().toISOString();
        updateSingleMessageDom(msg);
      }

      try {
        const res = await api(`/messages/${targetId}`, {
          method: 'PATCH',
          body: { content: val }
        });
        if (res?.message) replaceUpdatedMessage(res.message);
      } catch (err) {
        if (msg) {
          msg.content = prevContent;
          msg.edited_at = prevEditedAt;
          updateSingleMessageDom(msg);
        }
        toast(err.message, 'error');
      }
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-msg]');
    if (deleteBtn) {
      const msgId = Number(deleteBtn.dataset.deleteMsg);
      const msg = state.messages.find(x => x.id === msgId);
      const snapshot = msg ? {
        is_deleted: msg.is_deleted,
        content: msg.content,
        is_pinned: msg.is_pinned
      } : null;
      const prevPinned = [...state.pinned];

      // Optimistic delete update with snapshot rollback
      if (msg) {
        markMessageDeleted(msgId, msg.room_id, msg.dm_thread_id);
      }

      try {
        await api(`/messages/${msgId}`, { method: 'DELETE' });
        toast('تم حذف الرسالة', 'info');
      } catch (err) {
        if (msg && snapshot) {
          Object.assign(msg, snapshot);
          state.pinned = prevPinned;
          updateSingleMessageDom(msg);
          updatePinnedStripDom();
        }
        toast(err.message, 'error');
      }
      return;
    }

    const pinBtn = e.target.closest('[data-pin-msg]');
    if (pinBtn) {
      const msgId = Number(pinBtn.dataset.pinMsg);
      const msg = state.messages.find(x => x.id === msgId);
      if (!msg || msg._optimistic) return;

      // Optimistic pin/unpin (zero selectRoom() reload!)
      const prevPinnedState = Boolean(msg.is_pinned);
      const prevPinnedList = [...state.pinned];
      msg.is_pinned = !prevPinnedState;
      updateSingleMessageDom(msg);
      syncPinnedState(msg);

      try {
        const res = await api(`/messages/${msgId}/pin`, { method: 'POST' });
        if (res?.message) replaceUpdatedMessage(res.message);
        toast(res?.message?.is_pinned ? 'تم تثبيت الرسالة' : 'تم إلغاء التثبيت', 'success');
      } catch (err) {
        msg.is_pinned = prevPinnedState;
        state.pinned = prevPinnedList;
        updateSingleMessageDom(msg);
        updatePinnedStripDom();
        toast(err.message, 'error');
      }
      return;
    }

    const reportBtn = e.target.closest('[data-report-msg]');
    if (reportBtn) {
      const m = state.messages.find(x => x.id === Number(reportBtn.dataset.reportMsg));
      if (m) openReportModal(m);
      return;
    }

    const userCard = e.target.closest('[data-user-card]');
    if (userCard) {
      openUserProfileModal(Number(userCard.dataset.userCard));
      return;
    }

    if (isMobileViewport()) {
      const bubble = e.target.closest('.msg-row[data-msg-id] .msg-bubble');
      if (bubble && !e.target.closest('button, input, a')) {
        const row = bubble.closest('.msg-row');
        const actions = row?.querySelector('.msg-actions');
        if (!row || !actions) return;
        const isOpen = row.classList.contains('actions-open');
        container.querySelectorAll('.msg-row.actions-open').forEach(el => el.classList.remove('actions-open'));
        if (!isOpen) {
          row.classList.add('actions-open');
          actions.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }
  });
}

function bindChatEvents(container) {
  const sb = container.querySelector('#rooms-sidebar');
  if (sb) bindSidebarEvents(sb);

  const drawer = container.querySelector('#members-drawer');
  drawer?.addEventListener('input', (e) => {
    if (e.target.id === 'members-search-input') {
      memberSearchTerm = e.target.value;
      updateMembersListsDom();
    }
  });
  drawer?.addEventListener('click', (e) => {
    if (e.target.closest('#close-drawer-btn')) {
      state.drawerOpen = false;
      syncDrawerClasses();
      return;
    }
    const card = e.target.closest('[data-user-card]');
    if (card) openUserProfileModal(Number(card.dataset.userCard));
  });

  container.querySelector('#chat-drawer-backdrop')?.addEventListener('click', () => {
    state.mobileSidebarOpen = false;
    state.drawerOpen = false;
    syncDrawerClasses();
  });
  container.querySelector('#chat-topbar')?.addEventListener('click', (e) => {
    if (e.target.closest('#open-sidebar-btn')) {
      state.drawerOpen = false;
      state.mobileSidebarOpen = true;
      syncDrawerClasses();
      return;
    }
    if (e.target.closest('#toggle-drawer-btn')) {
      state.mobileSidebarOpen = false;
      state.drawerOpen = !state.drawerOpen;
      syncDrawerClasses();
      return;
    }
    if (e.target.closest('#topbar-coin-pill')) {
      closeOverlayDrawers();
      triggerRender('navigate', 'wallet');
      return;
    }
    if (e.target.closest('#topbar-gift-btn')) {
      openGiftModal();
      return;
    }
    if (e.target.closest('#topbar-tip-btn')) {
      openQuickTipModal();
    }
  });
<<<<<<< HEAD
  container.querySelector('#toggle-drawer-btn')?.addEventListener('click', () => {
    state.mobileSidebarOpen = false;
    state.drawerOpen = !state.drawerOpen;
    syncDrawerClasses();
  });
  container.querySelector('#topbar-coin-pill')?.addEventListener('click', () => {
    closeOverlayDrawers();
    triggerRender('navigate', 'wallet');
  });
  container.querySelector('#topbar-gift-btn')?.addEventListener('click', () => openGiftModal());
=======
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
  container.querySelector('#composer-gift-btn')?.addEventListener('click', () => openGiftModal());

  container.querySelector('#reply-bar-slot')?.addEventListener('click', (e) => {
    if (e.target.closest('#cancel-reply-btn')) {
      state.replyTo = null;
      updateReplyBarDom();
    }
  });

  container.querySelector('#emoji-toggle-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    emojiOpen = !emojiOpen;
    renderEmojiPopoverDom();
  });
  container.querySelector('#emoji-popover-slot')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-insert-emoji]');
    if (!btn) return;
    const inp = document.getElementById('composer-input');
    if (inp) {
      inp.value += btn.dataset.insertEmoji;
      inp.focus();
    }
    emojiOpen = false;
    renderEmojiPopoverDom();
  });
  container.querySelector('.chat-stage')?.addEventListener('click', (e) => {
    if (emojiOpen && !e.target.closest('#emoji-popover') && !e.target.closest('#emoji-toggle-btn')) {
      emojiOpen = false;
      renderEmojiPopoverDom();
    }
    if (isMobileViewport() && !e.target.closest('.msg-bubble') && !e.target.closest('.msg-actions')) {
      container.querySelectorAll('.msg-row.actions-open').forEach(el => el.classList.remove('actions-open'));
    }
  });

  const input = container.querySelector('#composer-input');
  const sendBtn = container.querySelector('#send-msg-btn');

  const sendCurrent = async () => {
    const content = input?.value?.trim();
    if (!content || !state.currentChat || !state.user) return;
    const replySnapshot = state.replyTo;
    const payload = {
      content,
      room_id: state.currentChat.kind === 'room' ? state.currentChat.id : null,
      dm_thread_id: state.currentChat.kind === 'dm' ? state.currentChat.id : null,
      reply_to_id: replySnapshot?.id || null
    };

    const tempId = `opt-${Date.now()}-${++optimisticSeq}`;
    const optimisticMsg = {
      _optimistic: true,
      _tempId: tempId,
      _createdAtMs: Date.now(),
      id: tempId,
      room_id: payload.room_id,
      dm_thread_id: payload.dm_thread_id,
      user_id: state.user.id,
      author: state.user,
      content,
      type: 'text',
      metadata: {},
      reply_to_id: payload.reply_to_id,
      reply_to: replySnapshot ? {
        id: replySnapshot.id,
        content: String(replySnapshot.content || '').slice(0, 120),
        type: replySnapshot.type,
        display_name: replySnapshot.author?.display_name || 'عضو',
        username: replySnapshot.author?.username || ''
      } : null,
      is_deleted: false,
      is_pinned: false,
      created_at: new Date().toISOString(),
      edited_at: null,
      reactions: []
    };

    input.value = '';
    input.style.height = 'auto';
    state.replyTo = null;
    updateReplyBarDom();
    if (emojiOpen) {
      emojiOpen = false;
      renderEmojiPopoverDom();
    }
    clearTimeout(typingTimer);
    emitTyping('stop', { room_id: payload.room_id, dm_thread_id: payload.dm_thread_id });

    // Show message immediately (0ms perceived latency)
    appendOptimisticMessage(optimisticMsg);

    try {
      const ack = await api('/messages', { method: 'POST', body: payload });
      if (ack?.message) appendIncomingMessage(ack.message, tempId);
      if (ack?.earned_coins > 0 && state.user) {
        state.user.coins = ack.coins;
        triggerRender('coins');
      }
    } catch (err) {
      removeOptimisticMessage(tempId);
      toast(err.message || 'تعذر إرسال الرسالة', 'error');
      const stillSameChat = state.currentChat && (
        (payload.room_id && state.currentChat.kind === 'room' && state.currentChat.id === payload.room_id) ||
        (payload.dm_thread_id && state.currentChat.kind === 'dm' && state.currentChat.id === payload.dm_thread_id)
      );
      if (stillSameChat && input && !input.value) input.value = content;
    }
  };

  sendBtn?.addEventListener('click', sendCurrent);
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendCurrent();
    }
  });
  input?.addEventListener('input', () => {
    if (!resizeRaf) {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        if (!input.value) {
          input.style.height = 'auto';
        } else if (input.value.includes('\n') || input.value.length > 35 || input.style.height !== 'auto') {
          input.style.height = 'auto';
          input.style.height = `${Math.min(120, input.scrollHeight)}px`;
        }
      });
    }
    if (state.currentChat) {
      const target = state.currentChat.kind === 'room'
        ? { room_id: state.currentChat.id }
        : { dm_thread_id: state.currentChat.id };
      emitTyping('start', target);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => emitTyping('stop', target), 2200);
    }
  });

  const msgs = container.querySelector('#messages-scroll');
  if (msgs) {
    bindMessageActions(msgs);
    let scrollRaf = null;
    msgs.addEventListener('scroll', () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        syncScrollBottomBtn();
      });
    }, { passive: true });
  }
  container.querySelector('#scroll-bottom-btn')?.addEventListener('click', () => {
    scrollMessagesToBottom(true);
  });
}

function renderModalFriendBarHtml(friendship) {
  const fs = friendship || { status: 'none', request_id: null };
  if (fs.status === 'self') return '';
  if (fs.status === 'friends') {
    return `
      <span class="friend-bar-info is-friend">${ICONS.userCheck}<span>أنتما أصدقاء</span></span>
      <div class="friend-bar-btns">
        <button type="button" class="btn btn-danger btn-sm" data-modal-friend-action="unfriend">
          ${ICONS.userMinus}<span>إلغاء الصداقة</span>
        </button>
      </div>
    `;
  }
  if (fs.status === 'outgoing_pending') {
    return `
      <span class="friend-bar-info is-pending">⏳ تم إرسال طلب الصداقة</span>
      <div class="friend-bar-btns">
        <button type="button" class="btn btn-danger btn-sm" data-modal-friend-action="cancel">
          إلغاء الطلب
        </button>
      </div>
    `;
  }
  if (fs.status === 'incoming_pending') {
    return `
      <span class="friend-bar-info">📩 أرسل لك طلب صداقة</span>
      <div class="friend-bar-btns">
        <button type="button" class="btn btn-primary btn-sm" data-modal-friend-action="accept">
          ${ICONS.userCheck}<span>قبول الطلب</span>
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-modal-friend-action="reject">
          رفض
        </button>
      </div>
    `;
  }
  return `
    <span class="friend-bar-info">${ICONS.userPlus}<span>هل تعرف هذا العضو؟</span></span>
    <div class="friend-bar-btns">
      <button type="button" class="btn btn-primary btn-sm" data-modal-friend-action="add">
        ${ICONS.userPlus}<span>إضافة صديق</span>
      </button>
    </div>
  `;
}

export async function openUserProfileModal(userId) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) return;
  try {
    const { user } = await api(`/users/${uid}`);
    const isSelf = user.id === state.user?.id;
    let currentFriendship = user.friendship || (isSelf ? { status: 'self', request_id: null } : { status: 'none', request_id: null });
    let currentFriendsCount = Number(user.friends_count) || 0;
    const coverUrl = typeof user.cover_url === 'string' && user.cover_url.startsWith('/api/users/') ? user.cover_url : '';
    const coverStyle = coverUrl
      ? ''
      : `background: linear-gradient(135deg, ${escapeHtml(user.avatar_color || '#14b8a6')}66, var(--bg-elevated) 78%);`;
    const hasBio = Boolean(user.bio && user.bio.trim());
    openModal({
      title: isSelf ? 'بطاقتي الشخصية' : 'بطاقة العضو',
      bodyHtml: `
        <div class="profile-modal-hero">
          <div class="profile-modal-cover" style="${coverStyle}">
            ${coverUrl ? `<img class="profile-cover-img" src="${escapeHtml(coverUrl)}" alt="صورة الغلاف" decoding="async" />` : ''}
          </div>
          <div class="profile-modal-head">
            <div class="profile-modal-avatar" data-profile-dot="${user.id}">
              ${renderAvatar(user, 'avatar-xl', true, state.onlineIds.has(Number(user.id)) || Boolean(user.online))}
            </div>
            <div class="profile-modal-name">
              ${renderUserName(user)}
              ${renderRoleBadge(user.role)}
            </div>
            <div class="profile-modal-meta">
              <span dir="ltr">@${escapeHtml(user.username)}</span>
              <span aria-hidden="true">•</span>
              <span class="profile-modal-presence ${(state.onlineIds.has(Number(user.id)) || Boolean(user.online)) ? 'online' : ''}" data-profile-presence="${user.id}">
                ${escapeHtml(formatLastSeen(user.last_seen, state.onlineIds.has(Number(user.id)) || Boolean(user.online)))}
              </span>
            </div>
            <div class="profile-modal-coins">🪙 ${formatNumber(user.coins)} عملة</div>
          </div>
        </div>
        ${!isSelf ? `<div class="profile-modal-friend-bar" id="modal-friend-bar">${renderModalFriendBarHtml(currentFriendship)}</div>` : ''}
        <p class="profile-modal-bio ${hasBio ? '' : 'empty'}">
          ${escapeHtml(hasBio ? user.bio : 'لم يضف هذا العضو نبذة شخصية بعد.')}
        </p>
        ${renderRelationshipCard(user)}
        <div class="profile-modal-stats cols-4">
          <div class="profile-modal-stat">
            <span class="profile-modal-stat-label">الأصدقاء</span>
            <strong class="profile-modal-stat-val accent" id="modal-friends-count">${formatNumber(currentFriendsCount)}</strong>
          </div>
          <div class="profile-modal-stat">
            <span class="profile-modal-stat-label">الرسائل</span>
            <strong class="profile-modal-stat-val">${formatNumber(user.messages_count)}</strong>
          </div>
          <div class="profile-modal-stat">
            <span class="profile-modal-stat-label">النقاط (XP)</span>
            <strong class="profile-modal-stat-val">${formatNumber(user.xp)}</strong>
          </div>
          <div class="profile-modal-stat">
            <span class="profile-modal-stat-label">المستوى</span>
            <strong class="profile-modal-stat-val">${formatNumber(user.level || 1)}</strong>
          </div>
        </div>
      `,
      footerHtml: isSelf
        ? `<div class="profile-modal-actions single"><button type="button" class="btn btn-primary" data-close-modal>إغلاق</button></div>`
        : `
        <div class="profile-modal-actions">
          <button type="button" class="btn btn-secondary profile-modal-btn-dm" id="modal-dm-btn">✉️ محادثة خاصة</button>
          <button type="button" class="btn btn-coin" id="modal-gift-btn">🎁 إرسال هدية</button>
          <button type="button" class="btn btn-primary" id="modal-tip-btn">💸 تحويل عملات</button>
        </div>
      `,
      onMount: (el, close) => {
        const displayLabel = user.display_name || user.username || '';
        const avatarUrl = typeof user.avatar_url === 'string' && user.avatar_url.startsWith('/api/users/') ? user.avatar_url : '';
        if (coverUrl) {
          bindImageLightbox(el.querySelector('.profile-modal-cover .profile-cover-img'), {
            src: coverUrl,
            alt: 'صورة الغلاف',
            title: displayLabel ? `صورة الغلاف • ${displayLabel}` : 'صورة الغلاف',
            kind: 'cover'
          });
        }
        if (avatarUrl) {
          bindImageLightbox(el.querySelector('.profile-modal-avatar .avatar'), {
            src: avatarUrl,
            alt: displayLabel || 'الصورة الشخصية',
            title: displayLabel ? `الصورة الشخصية • ${displayLabel}` : 'الصورة الشخصية',
            kind: 'avatar'
          });
        }
        el.querySelectorAll('[data-open-partner]').forEach(btn => {
          btn.addEventListener('click', () => {
            const partnerId = Number(btn.dataset.openPartner);
            if (partnerId && partnerId !== uid) openUserProfileModal(partnerId);
          });
        });

        const friendBarEl = el.querySelector('#modal-friend-bar');
        const friendsCountEl = el.querySelector('#modal-friends-count');

        const syncFriendBar = (nextFriendship, countDelta = 0) => {
          currentFriendship = nextFriendship || { status: 'none', request_id: null };
          if (countDelta) {
            currentFriendsCount = Math.max(0, currentFriendsCount + countDelta);
            if (friendsCountEl) friendsCountEl.textContent = formatNumber(currentFriendsCount);
          }
          if (friendBarEl) {
            friendBarEl.innerHTML = renderModalFriendBarHtml(currentFriendship);
            bindFriendBarActions();
          }
          if (state.onRender) state.onRender('friends-sync');
        };

        const bindFriendBarActions = () => {
          if (!friendBarEl) return;
          friendBarEl.querySelectorAll('[data-modal-friend-action]').forEach(btn => {
            btn.addEventListener('click', async () => {
              const action = btn.dataset.modalFriendAction;
              btn.disabled = true;
              try {
                if (action === 'add') {
                  const res = await api('/friends/request', { method: 'POST', body: { user_id: user.id } });
                  toast('تم إرسال طلب الصداقة بنجاح ✨', 'success');
                  syncFriendBar(res.friendship || { status: 'outgoing_pending', request_id: res.request?.id || null });
                } else if (action === 'cancel' && currentFriendship?.request_id) {
                  const res = await api(`/friends/requests/${currentFriendship.request_id}`, { method: 'DELETE' });
                  toast('تم إلغاء طلب الصداقة', 'info');
                  syncFriendBar(res.friendship || { status: 'none', request_id: null });
                } else if ((action === 'accept' || action === 'reject') && currentFriendship?.request_id) {
                  const res = await api(`/friends/requests/${currentFriendship.request_id}/respond`, {
                    method: 'POST',
                    body: { action }
                  });
                  toast(
                    action === 'accept' ? 'تم قبول طلب الصداقة! أصبحتما أصدقاء الآن 🤝' : 'تم رفض طلب الصداقة',
                    action === 'accept' ? 'success' : 'info'
                  );
                  syncFriendBar(res.friendship || { status: action === 'accept' ? 'friends' : 'none', request_id: null }, action === 'accept' ? 1 : 0);
                } else if (action === 'unfriend') {
                  const res = await api(`/friends/${user.id}`, { method: 'DELETE' });
                  toast(`تم إلغاء الصداقة مع ${displayLabel}`, 'info');
                  syncFriendBar(res.friendship || { status: 'none', request_id: null }, -1);
                }
              } catch (err) {
                btn.disabled = false;
                toast(err.message || 'تعذر تنفيذ الإجراء', 'error');
              }
            });
          });
        };

        bindFriendBarActions();

        if (!isSelf && friendBarEl && typeof window !== 'undefined') {
          const onRealtimeFriends = async (ev) => {
            if (!el.isConnected) {
              window.removeEventListener('majlis:friends-updated', onRealtimeFriends);
              return;
            }
            const evUid = Number(ev?.detail?.user_id || ev?.detail?.actor?.id || ev?.detail?.target?.id || 0);
            if (evUid && evUid !== user.id) return;
            try {
              const res = await api(`/friends/status/${user.id}`);
              if (!el.isConnected) return;
              const prevStatus = currentFriendship?.status;
              const nextStatus = res.friendship?.status;
              let delta = 0;
              if (prevStatus !== 'friends' && nextStatus === 'friends') delta = 1;
              else if (prevStatus === 'friends' && nextStatus !== 'friends') delta = -1;
              currentFriendship = res.friendship || { status: 'none', request_id: null };
              if (delta) {
                currentFriendsCount = Math.max(0, currentFriendsCount + delta);
                if (friendsCountEl) friendsCountEl.textContent = formatNumber(currentFriendsCount);
              }
              friendBarEl.innerHTML = renderModalFriendBarHtml(currentFriendship);
              bindFriendBarActions();
            } catch {}
          };
          window.addEventListener('majlis:friends-updated', onRealtimeFriends);
          el.addEventListener('click', (e) => {
            if (e.target === el || e.target.closest('[data-close-modal]')) {
              window.removeEventListener('majlis:friends-updated', onRealtimeFriends);
            }
          });
        }

        el.querySelector('#modal-dm-btn')?.addEventListener('click', () => { close(); startDmWithUser(user.id); });
        el.querySelector('#modal-gift-btn')?.addEventListener('click', () => { close(); openGiftModal(user.id); });
        el.querySelector('#modal-tip-btn')?.addEventListener('click', () => { close(); openQuickTipModal(user.id); });
      }
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

export async function openGiftModal(defaultRecipientId = null) {
  try {
    const res = await api('/store/items?category=gift');
    const gifts = res.items || [];
    const others = state.users.filter(u => u.id !== state.user?.id);
    if (!gifts.length || !others.length) {
      return toast('لا توجد هدايا أو أعضاء متاحين حالياً', 'info');
    }
    const defaultRec = defaultRecipientId
      || (state.currentChat?.kind === 'dm' ? state.currentChat.data.other_user?.id : others[0].id);

    openModal({
      title: '🎁 إرسال هدية داخل المحادثة',
      bodyHtml: `
        <div class="field">
          <label>اختر العضو المستلم</label>
          <select id="gift-recipient" class="select">
            ${others.map(u => `<option value="${u.id}" ${u.id === defaultRec ? 'selected' : ''}>${escapeHtml(u.display_name)} (@${escapeHtml(u.username)})</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;">
          ${gifts.map((g, i) => `
            <button type="button" class="store-card ${i === 0 ? 'equipped' : ''}" data-pick-gift="${g.id}" style="padding:12px;align-items:center;text-align:center;gap:6px;">
              <span style="font-size:2rem;">${escapeHtml(g.icon)}</span>
              <strong style="font-size:0.84rem;">${escapeHtml(g.name)}</strong>
              <span class="price-tag" style="font-size:0.8rem;">🪙 ${g.price}</span>
            </button>
          `).join('')}
        </div>
        <div class="field">
          <label>رسالة مرفقة (اختياري)</label>
          <input id="gift-note" class="input" type="text" maxlength="120" placeholder="تستاهل كل خير!" />
        </div>
        <div style="font-size:0.82rem;color:var(--text-muted);">رصيدك الحالي: <strong style="color:var(--coin);">🪙 ${formatNumber(state.user?.coins)}</strong> — يحصل المستلم على 75% من قيمة الهدية عملات!</div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
        <button type="button" class="btn btn-primary" id="confirm-send-gift">إرسال الهدية</button>
      `,
      onMount: (el, close) => {
        let selectedGiftId = gifts[0].id;
        el.querySelectorAll('[data-pick-gift]').forEach(btn => {
          btn.onclick = () => {
            selectedGiftId = Number(btn.dataset.pickGift);
            el.querySelectorAll('[data-pick-gift]').forEach(x => x.classList.remove('equipped'));
            btn.classList.add('equipped');
          };
        });
        el.querySelector('#confirm-send-gift').onclick = async () => {
          const recipientId = Number(el.querySelector('#gift-recipient').value);
          const note = el.querySelector('#gift-note').value.trim();
          try {
            const payload = {
              item_id: selectedGiftId,
              recipient_id: recipientId,
              note,
              room_id: state.currentChat?.kind === 'room' ? state.currentChat.id : null,
              dm_thread_id: state.currentChat?.kind === 'dm' ? state.currentChat.id : null
            };
            const out = await api('/store/send-gift', { method: 'POST', body: payload });
            setLocalCoins(out.coins);
            toast(`تم إرسال الهدية بنجاح! وصل المستلم +${out.reward_coins} عملة 🎁`, 'success');
            close();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      }
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}

export function openQuickTipModal(defaultRecipientId = null) {
  const others = state.users.filter(u => u.id !== state.user?.id);
  if (!others.length) return toast('لا يوجد أعضاء آخرون', 'info');
  const defaultRec = defaultRecipientId
    || (state.currentChat?.kind === 'dm' ? state.currentChat.data.other_user?.id : others[0].id);

  openModal({
    title: '💸 تحويل عملات سريع',
    bodyHtml: `
      <div class="field">
        <label>المستلم</label>
        <select id="tip-recipient" class="select">
          ${others.map(u => `<option value="${u.id}" ${u.id === defaultRec ? 'selected' : ''}>${escapeHtml(u.display_name)} (@${escapeHtml(u.username)})</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>عدد العملات (الحد الأدنى ${state.settings.min_transfer_amount || 5})</label>
        <input id="tip-amount" class="input" type="number" min="${state.settings.min_transfer_amount || 5}" value="25" />
      </div>
      <div class="field">
        <label>ملاحظة (اختياري)</label>
        <input id="tip-note" class="input" type="text" maxlength="100" placeholder="شكراً على مساعدتك!" />
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
      <button type="button" class="btn btn-primary" id="confirm-tip-btn">تحويل الآن</button>
    `,
    onMount: (el, close) => {
      el.querySelector('#confirm-tip-btn').onclick = async () => {
        try {
          const out = await api('/wallet/transfer', {
            method: 'POST',
            body: {
              user_id: Number(el.querySelector('#tip-recipient').value),
              amount: Number(el.querySelector('#tip-amount').value),
              note: el.querySelector('#tip-note').value.trim(),
              room_id: state.currentChat?.kind === 'room' ? state.currentChat.id : null
            }
          });
          setLocalCoins(out.coins);
          toast(`تم تحويل ${out.transferred} عملة إلى ${out.recipient.display_name}`, 'coin');
          close();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  });
}

function openCreateRoomModal() {
  openModal({
    title: '＋ إنشاء غرفة دردشة جديدة',
    bodyHtml: `
      <div class="field"><label>اسم الغرفة</label><input id="cr-name" class="input" placeholder="مثال: ركن التصميم" /></div>
      <div class="field"><label>الوصف</label><input id="cr-desc" class="input" placeholder="وصف مختصر لموضوع الغرفة" /></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="field"><label>الأيقونة</label><input id="cr-icon" class="input" value="💬" /></div>
        <div class="field">
          <label>التصنيف</label>
          <select id="cr-cat" class="select">
            <option value="general">عام</option>
            <option value="tech">تقنية</option>
            <option value="games">ألعاب</option>
            <option value="vip">VIP</option>
          </select>
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
      <button type="button" class="btn btn-primary" id="confirm-create-room">إنشاء الغرفة</button>
    `,
    onMount: (el, close) => {
      el.querySelector('#confirm-create-room').onclick = async () => {
        try {
          const res = await api('/rooms', {
            method: 'POST',
            body: {
              name: el.querySelector('#cr-name').value.trim(),
              description: el.querySelector('#cr-desc').value.trim(),
              icon: el.querySelector('#cr-icon').value.trim() || '💬',
              category: el.querySelector('#cr-cat').value
            }
          });
          if (res?.room?.id && !state.rooms.some(r => r.id === res.room.id)) {
            state.rooms.push({ ...res.room, can_access: true });
            triggerRender('sidebar');
          }
          toast('تم إنشاء الغرفة بنجاح', 'success');
          close();
          if (res?.room?.id) await selectRoom(res.room.id);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  });
}

function openReportModal(msg) {
  openModal({
    title: '⚑ الإبلاغ عن رسالة مخالفة',
    bodyHtml: `
      <p style="margin:0;font-size:0.86rem;color:var(--text-secondary);">الرسالة من <strong>${escapeHtml(msg.author?.display_name)}</strong>: "${escapeHtml(msg.content.slice(0, 100))}"</p>
      <div class="field">
        <label>سبب البلاغ</label>
        <select id="rep-reason" class="select">
          <option value="محتوى غير لائق">محتوى غير لائق</option>
          <option value="إساءة أو تنمر">إساءة أو تنمر</option>
          <option value="رسائل مزعجة (سبام)">رسائل مزعجة (سبام)</option>
          <option value="احتيال أو روابط ضارة">احتيال أو روابط ضارة</option>
        </select>
      </div>
      <div class="field"><label>تفاصيل إضافية (اختياري)</label><textarea id="rep-details" class="textarea"></textarea></div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
      <button type="button" class="btn btn-danger" id="confirm-report-btn">إرسال البلاغ</button>
    `,
    onMount: (el, close) => {
      el.querySelector('#confirm-report-btn').onclick = async () => {
        try {
          await api('/reports', {
            method: 'POST',
            body: {
              reported_user_id: msg.user_id,
              message_id: msg.id,
              room_id: msg.room_id,
              reason: el.querySelector('#rep-reason').value,
              details: el.querySelector('#rep-details').value.trim()
            }
          });
          toast('تم إرسال البلاغ لفريق الإشراف — شكراً لك', 'success');
          close();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
  });
}
