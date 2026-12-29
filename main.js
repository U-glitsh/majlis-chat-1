import { api, setToken } from './api.js';
import { state, isStaff, isAdmin } from './state.js';
import { applyActiveUserTheme } from './theme.js';
import { connectSocket, disconnectSocket } from './socket.js';
import { escapeHtml, formatNumber, formatLastSeen, renderAvatar, renderLiveClockHtml, startLiveClock, ICONS, toast } from './ui.js';
import { renderAuthView, renderDeviceBannedScreen } from './views/auth.js';
import {
  renderChatView,
  loadChatData,
  selectRoom,
  selectDmThread,
  updateMessagesDom,
  appendMessageDom,
  replaceOptimisticMessageDom,
  updateSingleMessageDom,
  removeMessageDom,
  updateAuthorMessagesDom,
  updateTypingDom,
  updatePresenceDom,
  updateSidebarDom,
  updateRoomPreviewDom,
  updateChatTopbarDom,
  updatePinnedStripDom,
  handleActiveRoomDeleted
} from './views/chat.js';
import {
  initNotifications,
  isNotificationsSupported,
  getNotificationPermission,
  isNotificationBannerDismissed,
  dismissNotificationBanner,
  requestNotificationPermission
} from './notifications.js';
import { renderStoreView, resetStoreCache } from './views/store.js';
import { renderThemesView, resetThemesCache } from './views/themes.js';
import { renderWalletView, resetWalletCache } from './views/wallet.js';
import { renderProfileView, resetProfileCache } from './views/profile.js';
import { renderAdminView } from './views/admin.js';
import { renderCoinRequestsView } from './views/coin-requests.js';
import { renderFriendsView, resetFriendsCache } from './views/friends.js';

function resetAllViewCaches() {
  resetStoreCache();
  resetThemesCache();
  resetWalletCache();
  resetProfileCache();
  resetFriendsCache();
}

const appEl = document.getElementById('app');

async function syncPendingCoinRequests() {
  if (!isAdmin()) return;
  try {
    const res = await api('/admin/coin-requests?status=pending');
    state.pendingCoinRequests = (res.requests || []).length;
    updateCoinRequestsBadge();
  } catch {}
}

async function syncPendingFriendRequests() {
  if (!state.user) return;
  try {
    const res = await api('/friends/summary');
    state.friendsCount = Number(res.friends_count) || 0;
    state.pendingFriendRequests = Number(res.incoming_count) || 0;
    state.friendsOutgoingCount = Number(res.outgoing_count) || 0;
    updateFriendsBadge();
  } catch {}
}

function updateRailBadge(navId, count, extraClass = '') {
  const btn = appEl.querySelector(`[data-nav="${navId}"]`);
  if (!btn) return;
  const num = Number(count) || 0;
  let badge = btn.querySelector('.nav-count-badge');
  if (num > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = `nav-count-badge${extraClass ? ` ${extraClass}` : ''}`;
      btn.appendChild(badge);
    }
    badge.textContent = num > 99 ? '99+' : String(num);
  } else if (badge) {
    badge.remove();
  }
}

function updateCoinRequestsBadge() {
  updateRailBadge('coin_requests', state.pendingCoinRequests);
}

function updateFriendsBadge() {
  updateRailBadge('friends', state.pendingFriendRequests, 'friends-badge');
}

async function handleNotificationNavigate(data = {}) {
  if (!state.user) return;
  if (data.scope === 'private' && data.threadId) {
    state.activeView = 'chat';
    appEl.querySelectorAll('[data-nav]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.nav === 'chat');
    });
    renderActiveView();
    await selectDmThread(Number(data.threadId), true);
  } else if (data.scope === 'public' && data.roomId) {
    state.activeView = 'chat';
    appEl.querySelectorAll('[data-nav]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.nav === 'chat');
    });
    renderActiveView();
    await selectRoom(Number(data.roomId), true);
  }
}

function lockBannedDevice(reason) {
  setToken('');
  state.user = null;
  state.deviceKey = null;
  disconnectSocket();
  applyActiveUserTheme();
  renderDeviceBannedScreen(appEl, reason);
}

if (typeof window !== 'undefined') {
  window.addEventListener('majlis:device-banned', (e) => {
    lockBannedDevice(e.detail?.error || '');
  });
}

async function bootstrap() {
  try {
    const me = await api('/auth/me');
    state.settings = me.settings || {};
    state.defaultTheme = me.defaultTheme || null;
    state.user = me.user || null;
    state.deviceKey = me.device_key || null;
    state.ownedIds = new Set(me.owned_item_ids || []);
    state.canClaimDaily = Boolean(me.can_claim_daily);
    state.realtimeConfig = me.realtime || null;
    state.demoLoginEnabled = Boolean(me.demo_login_enabled);
    state.dbConfigured = me.configured !== false;
    document.title = `${state.settings.site_name || 'مجلس'} — منصة دردشة عربية متكاملة`;

    if (me.device_banned) {
      lockBannedDevice(me.ban_error);
      return;
    }

    if (!state.user) {
      applyActiveUserTheme();
      renderAuthView(appEl, bootstrap);
      return;
    }

    if (window.location.pathname === '/admin/coin-requests' && isAdmin()) {
      state.activeView = 'coin_requests';
    }

    applyActiveUserTheme();
    initNotifications(handleNotificationNavigate);
    connectSocket();
    await loadChatData();
    renderAppShell();
    syncPendingCoinRequests();
    syncPendingFriendRequests();
  } catch (err) {
    renderAuthView(appEl, bootstrap);
  }
}

function renderAppShell() {
  const navItems = [
    { id: 'chat', label: 'الدردشة', icon: ICONS.chat },
    { id: 'friends', label: 'الأصدقاء', icon: ICONS.friends },
    { id: 'store', label: 'المتجر', icon: ICONS.store },
    { id: 'themes', label: 'الثيمات', icon: ICONS.themes },
    { id: 'wallet', label: 'المحفظة', icon: ICONS.wallet },
    ...(isAdmin() ? [{ id: 'coin_requests', label: 'الشحن', icon: ICONS.requests }] : []),
    ...(isStaff() ? [{ id: 'admin', label: 'الإدارة', icon: ICONS.admin }] : []),
    { id: 'profile', label: 'حسابي', icon: ICONS.user }
  ];

  const showBanner = state.settings.announcement_enabled && state.settings.announcement && !state.announcementDismissed;
  const showNotifPrompt = isNotificationsSupported() && getNotificationPermission() === 'default' && !isNotificationBannerDismissed();

  appEl.innerHTML = `
    <div class="app-shell">
      <nav class="nav-rail" aria-label="التنقل الرئيسي">
        <div class="rail-brand" id="rail-brand-btn" title="${escapeHtml(state.settings.site_name || 'مجلس')}">
          <img src="/assets/logo.jpg" alt="${escapeHtml(state.settings.site_name || 'مجلس')}" />
        </div>
        <div class="rail-nav">
          ${navItems.map(item => `
            <button type="button" class="rail-btn ${state.activeView === item.id ? 'active' : ''}" data-nav="${item.id}" title="${item.label}">
              ${item.icon}
              <span class="rail-btn-label">${item.label}</span>
            </button>
          `).join('')}
        </div>
        <div class="rail-footer">
          <button type="button" class="rail-avatar-btn" id="rail-profile-btn" title="${escapeHtml(state.user.display_name)}">
            ${renderAvatar(state.user, 'avatar-sm', true, true)}
          </button>
          <button type="button" class="rail-btn" id="rail-logout-btn" title="تسجيل الخروج" style="height:38px;">
            ${ICONS.logout}
          </button>
        </div>
      </nav>

      <main class="main-area">
        <div class="site-clock-bar" role="status">
          ${renderLiveClockHtml()}
        </div>
        ${showBanner ? `
          <div class="announcement-banner" id="announcement-banner" role="status">
            <span class="announcement-icon" aria-hidden="true">${ICONS.megaphone}</span>
            <p class="announcement-text">${escapeHtml(String(state.settings.announcement || '').replace(/^[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, ''))}</p>
            <button type="button" class="announcement-close" id="dismiss-announcement" aria-label="إخفاء">${ICONS.close}</button>
          </div>
        ` : ''}
        ${showNotifPrompt ? `
          <div class="notif-prompt-banner" id="notif-prompt-banner" role="region" aria-label="تفعيل الإشعارات">
            <div class="notif-prompt-main">
              <span class="notif-prompt-icon" aria-hidden="true">${ICONS.bell}</span>
              <p class="notif-prompt-text">فعّل الإشعارات لتصلك الرسائل الخاصة والعامة ورسائل النظام فوراً مثل الواتساب.</p>
            </div>
            <div class="notif-prompt-actions">
              <button type="button" class="btn btn-primary btn-sm" id="notif-enable-btn">تفعيل الإشعارات</button>
              <button type="button" class="btn btn-ghost btn-sm" id="notif-dismiss-btn">لاحقاً</button>
            </div>
          </div>
        ` : ''}
        <div id="view-slot" style="flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;"></div>
      </main>
    </div>
  `;

  startLiveClock();
  updateCoinRequestsBadge();
  updateFriendsBadge();

  appEl.querySelector('#rail-brand-btn')?.addEventListener('click', () => navigate('chat'));
  appEl.querySelector('#rail-profile-btn')?.addEventListener('click', () => navigate('profile'));
  appEl.querySelector('#dismiss-announcement')?.addEventListener('click', () => {
    state.announcementDismissed = true;
    appEl.querySelector('#announcement-banner')?.remove();
  });
  appEl.querySelector('#notif-enable-btn')?.addEventListener('click', async () => {
    const result = await requestNotificationPermission();
    appEl.querySelector('#notif-prompt-banner')?.remove();
    if (result === 'granted') {
      toast('تم تفعيل الإشعارات بنجاح 🔔', 'success');
    } else if (result === 'denied') {
      toast('تم رفض صلاحية الإشعارات من المتصفح — يمكنك تفعيلها من إعدادات الموقع', 'error', 5000);
    }
    if (state.activeView === 'profile') renderActiveView();
  });
  appEl.querySelector('#notif-dismiss-btn')?.addEventListener('click', () => {
    dismissNotificationBanner();
    appEl.querySelector('#notif-prompt-banner')?.remove();
  });
  appEl.querySelectorAll('[data-nav]').forEach(btn => {
    btn.onclick = () => navigate(btn.dataset.nav);
  });
  appEl.querySelector('#rail-logout-btn')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken('');
    disconnectSocket();
    state.user = null;
    state.currentChat = null;
    state.pendingCoinRequests = 0;
    state.pendingFriendRequests = 0;
    state.friendsCount = 0;
    state.friendsOutgoingCount = 0;
    resetAllViewCaches();
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    toast('تم تسجيل الخروج بنجاح', 'info');
    renderAuthView(appEl, bootstrap);
  });

  renderActiveView();
}

function navigate(viewId) {
  if (viewId === 'admin' && !isStaff()) return;
  if (viewId === 'coin_requests' && !isAdmin()) return;
  state.activeView = viewId;
  state.mobileSidebarOpen = false;
  if (window.innerWidth <= 1120) state.drawerOpen = false;
  if (viewId === 'coin_requests' && window.location.pathname !== '/admin/coin-requests') {
    window.history.replaceState({}, '', '/admin/coin-requests');
  } else if (viewId !== 'coin_requests' && window.location.pathname === '/admin/coin-requests') {
    window.history.replaceState({}, '', '/');
  }
  appEl.querySelectorAll('[data-nav]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.nav === viewId);
  });
  renderActiveView();
}

function renderActiveView() {
  const slot = document.getElementById('view-slot');
  if (!slot) return;
  if (state.activeView === 'chat') renderChatView(slot);
  else if (state.activeView === 'friends') renderFriendsView(slot);
  else if (state.activeView === 'store') renderStoreView(slot);
  else if (state.activeView === 'themes') renderThemesView(slot);
  else if (state.activeView === 'wallet') renderWalletView(slot);
  else if (state.activeView === 'profile') renderProfileView(slot);
  else if (state.activeView === 'coin_requests') renderCoinRequestsView(slot);
  else if (state.activeView === 'admin') renderAdminView(slot);
}

state.onRender = async (scope, detail) => {
  if (scope === 'device-banned') {
    lockBannedDevice(detail || '');
    return;
  }
  if (scope === 'logout' || scope === 'auth') {
    disconnectSocket();
    resetAllViewCaches();
    renderAuthView(appEl, bootstrap);
    return;
  }
  if (scope === 'navigate') {
    navigate(detail || state.activeView);
    return;
  }
  if (scope === 'messages-append') {
    if (state.activeView === 'chat') {
      if (detail) appendMessageDom(detail);
      else updateMessagesDom(true);
    }
    return;
  }
  if (scope === 'message-replace') {
    if (state.activeView === 'chat' && detail?.tempId && detail?.message) {
      replaceOptimisticMessageDom(detail.tempId, detail.message);
    }
    return;
  }
  if (scope === 'message-update') {
    if (state.activeView === 'chat' && detail) {
      updateSingleMessageDom(detail);
    }
    return;
  }
  if (scope === 'message-remove') {
    if (state.activeView === 'chat' && detail) {
      removeMessageDom(detail);
    }
    return;
  }
  if (scope === 'messages-author') {
    if (state.activeView === 'chat' && detail) {
      updateAuthorMessagesDom(detail);
    }
    return;
  }
  if (scope === 'messages') {
    if (state.activeView === 'chat') updateMessagesDom(false);
    return;
  }
  if (scope === 'typing') {
    if (state.activeView === 'chat') updateTypingDom();
    return;
  }
  if (scope === 'presence') {
    if (state.activeView === 'chat') updatePresenceDom();
    document.querySelectorAll('[data-profile-presence]').forEach(el => {
      const uid = Number(el.dataset.profilePresence);
      const u = state.users.find(x => Number(x.id) === uid);
      const online = state.onlineIds.has(uid);
      el.classList.toggle('online', online);
      el.textContent = formatLastSeen(u?.last_seen, online);
      const dotWrap = document.querySelector(`[data-profile-dot="${uid}"] .status-dot`);
      if (dotWrap) dotWrap.classList.toggle('online', online);
    });
    document.querySelectorAll('[data-presence-user]').forEach(el => {
      const uid = Number(el.dataset.presenceUser);
      const u = state.users.find(x => Number(x.id) === uid);
      const online = state.onlineIds.has(uid);
      const since = el.dataset.presenceSince || '';
      el.classList.toggle('online', online);
      el.textContent = `${formatLastSeen(u?.last_seen, online)}${since ? ` • أصدقاء منذ ${since}` : ''}`;
      const dot = document.querySelector(`[data-presence-dot="${uid}"] .status-dot`);
      if (dot) dot.classList.toggle('online', online);
    });
    return;
  }
  if (scope === 'sidebar-room-preview') {
    if (state.activeView === 'chat' && detail) updateRoomPreviewDom(detail);
    return;
  }
  if (scope === 'sidebar') {
    if (state.activeView === 'chat') updateSidebarDom();
    return;
  }
  if (scope === 'sidebar-refresh') {
    const dmRes = await api('/dm').catch(() => null);
    if (dmRes) state.dmThreads = dmRes.threads || [];
    if (state.activeView === 'chat') updateSidebarDom();
    return;
  }
  if (scope === 'navigate') {
    if (detail) navigate(detail);
    return;
  }
  if (scope === 'settings-chrome') {
    document.title = `${state.settings.site_name || 'مجلس'} — منصة دردشة عربية متكاملة`;
    const brand = appEl.querySelector('#rail-brand-btn');
    if (brand) brand.title = state.settings.site_name || 'مجلس';
    const mainArea = appEl.querySelector('.main-area');
    const existingBanner = appEl.querySelector('#announcement-banner');
    const shouldShow = state.settings.announcement_enabled && state.settings.announcement && !state.announcementDismissed;
    if (shouldShow && mainArea) {
      if (existingBanner) {
        const span = existingBanner.querySelector('span');
        if (span) span.textContent = state.settings.announcement;
      } else {
        const banner = document.createElement('div');
        banner.className = 'announcement-banner';
        banner.id = 'announcement-banner';
        banner.innerHTML = `<span>${escapeHtml(state.settings.announcement)}</span><button type="button" id="dismiss-announcement" aria-label="إخفاء">✕</button>`;
        banner.querySelector('#dismiss-announcement')?.addEventListener('click', () => {
          state.announcementDismissed = true;
          banner.remove();
        });
        const viewSlot = appEl.querySelector('#view-slot');
        mainArea.insertBefore(banner, viewSlot || null);
      }
    } else if (existingBanner) {
      existingBanner.remove();
    }
    return;
  }
  if (scope === 'chat-topbar') {
    if (state.activeView === 'chat') updateChatTopbarDom();
    return;
  }
  if (scope === 'pinned') {
    if (state.activeView === 'chat') updatePinnedStripDom();
    return;
  }
  if (scope === 'room-deleted-active') {
    handleActiveRoomDeleted();
    return;
  }
  if (scope === 'store-refresh') {
    if (state.activeView === 'store' || state.activeView === 'themes') {
      renderActiveView();
    }
    return;
  }
  if (scope === 'coins') {
    const coins = state.user?.coins;
    const formatted = formatNumber(coins);
    const num = document.getElementById('topbar-coins-num');
    if (num) num.textContent = formatted;
    const sbSpan = document.getElementById('sidebar-coins-text');
    if (sbSpan) sbSpan.textContent = `🪙 ${formatted} عملة`;
    document.querySelectorAll('[data-coins-text]').forEach(el => {
      el.textContent = `🪙 ${formatted} عملة`;
    });
    document.querySelectorAll('[data-coins-value]').forEach(el => {
      el.textContent = `🪙 ${formatted}`;
    });
    document.querySelectorAll('[data-coins-num]').forEach(el => {
      el.textContent = formatted;
    });
    return;
  }
  if (scope === 'coin-requests-badge') {
    updateCoinRequestsBadge();
    return;
  }
  if (scope === 'coin-requests-sync') {
    syncPendingCoinRequests();
    return;
  }
  if (scope === 'coin-requests-refresh') {
    renderActiveView();
    return;
  }
  if (scope === 'friends-badge') {
    updateFriendsBadge();
    return;
  }
  if (scope === 'friends-sync') {
    syncPendingFriendRequests();
    return;
  }
  if (scope === 'friends-refresh') {
    if (state.activeView === 'friends') renderActiveView();
    return;
  }
  if (scope === 'profile-refresh') {
    if (state.activeView === 'profile') renderActiveView();
    return;
  }
  if (scope === 'rail-avatar') {
    const railBtn = appEl.querySelector('#rail-profile-btn');
    if (railBtn && state.user) {
      railBtn.title = state.user.display_name || '';
      railBtn.innerHTML = renderAvatar(state.user, 'avatar-sm', true, true);
    }
    return;
  }
  if (scope === 'chrome' || scope === 'all') {
    renderAppShell();
  }
};

bootstrap();
