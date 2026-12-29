import { api } from '../api.js';
import { state, triggerRender } from '../state.js';
import {
  escapeHtml, formatNumber, formatDateTime, formatRelationshipDate, formatLastSeen,
  renderAvatar, renderUserName, renderRoleBadge,
  toast, openModal, ICONS
} from '../ui.js';
import { openUserProfileModal, startDmWithUser } from './chat.js';

let discoverQuery = '';
let listSearchQuery = '';
let discoverTimer = null;
let cachedSuggestions = [];
let discoverLoaded = false;
let cachedFriendsData = null;
let friendsLoaded = false;

function isOnline(user) {
  if (!user?.id) return false;
  return state.onlineIds.has(Number(user.id)) || Boolean(user.online);
}

function updateCachedCounts(counts) {
  if (!counts) return;
  state.friendsCount = Number(counts.friends) || 0;
  state.pendingFriendRequests = Number(counts.incoming) || 0;
  state.friendsOutgoingCount = Number(counts.outgoing) || 0;
  triggerRender('friends-badge');
}

function openUnfriendConfirmModal(friend, onConfirmed) {
  const name = friend?.display_name || friend?.username || 'هذا العضو';
  openModal({
    title: 'إلغاء الصداقة',
    bodyHtml: `
      <p style="margin:0;font-size:0.92rem;line-height:1.7;color:var(--text-secondary);">
        هل أنت متأكد من إلغاء الصداقة مع <strong>${escapeHtml(name)}</strong>؟
        يمكنك إرسال طلب صداقة جديد في أي وقت لاحقاً.
      </p>
    `,
    footerHtml: `
      <button type="button" class="btn btn-ghost" data-close-modal>تراجع</button>
      <button type="button" class="btn btn-danger" id="confirm-unfriend-btn">نعم، إلغاء الصداقة</button>
    `,
    onMount: (el, close) => {
      const btn = el.querySelector('#confirm-unfriend-btn');
      btn?.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api(`/friends/${Number(friend.id)}`, { method: 'DELETE' });
          toast(`تم إلغاء الصداقة مع ${name}`, 'info');
          close();
          if (onConfirmed) await onConfirmed();
        } catch (err) {
          btn.disabled = false;
          toast(err.message || 'تعذر إلغاء الصداقة', 'error');
        }
      });
    }
  });
}

function renderFriendCard(friend) {
  const online = isOnline(friend);
  const since = formatRelationshipDate(friend.friends_since);
  return `
    <article class="friend-card" data-friend-card="${friend.id}">
      <div class="friend-card-top" data-open-friend-profile="${friend.id}" role="button" tabindex="0" title="عرض الملف الشخصي">
        <span data-presence-dot="${friend.id}">${renderAvatar(friend, 'avatar-lg', true, online)}</span>
        <div class="friend-card-meta">
          <div class="friend-card-name">
            ${renderUserName(friend)}
            ${renderRoleBadge(friend.role)}
          </div>
          <div class="friend-card-sub" dir="ltr">@${escapeHtml(friend.username)}</div>
          <div class="friend-card-status ${online ? 'online' : ''}" data-presence-user="${friend.id}" data-presence-since="${since ? escapeHtml(since) : ''}">
            ${escapeHtml(formatLastSeen(friend.last_seen, online))}${since ? ` • أصدقاء منذ ${escapeHtml(since)}` : ''}
          </div>
        </div>
      </div>
      <div class="friend-card-actions">
        <button type="button" class="btn btn-primary btn-sm" data-friend-dm="${friend.id}">
          ✉️ محادثة
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-open-friend-profile="${friend.id}">
          الملف
        </button>
        <button type="button" class="btn btn-ghost btn-sm friend-btn-danger" data-friend-remove="${friend.id}" title="إلغاء الصداقة">
          ${ICONS.userMinus}<span>إلغاء الصداقة</span>
        </button>
      </div>
    </article>
  `;
}

function renderIncomingCard(req) {
  const who = req.requester || {};
  const online = isOnline(who);
  const when = formatDateTime(req.created_at);
  return `
    <article class="friend-card friend-card-request" data-incoming-card="${req.id}">
      <div class="friend-card-top" data-open-friend-profile="${who.id}" role="button" tabindex="0" title="عرض الملف الشخصي">
        ${renderAvatar(who, 'avatar-lg', true, online)}
        <div class="friend-card-meta">
          <div class="friend-card-name">
            ${renderUserName(who)}
            ${renderRoleBadge(who.role)}
          </div>
          <div class="friend-card-sub" dir="ltr">@${escapeHtml(who.username || '')}</div>
          <div class="friend-card-status">
            ${when ? `أرسل الطلب ${escapeHtml(when)}` : 'طلب صداقة جديد'}
          </div>
        </div>
      </div>
      <div class="friend-card-actions cols-2">
        <button type="button" class="btn btn-primary btn-sm" data-friend-respond="${req.id}" data-friend-action="accept">
          ${ICONS.userCheck}<span>قبول الطلب</span>
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-friend-respond="${req.id}" data-friend-action="reject">
          رفض
        </button>
      </div>
    </article>
  `;
}

function renderOutgoingCard(req) {
  const who = req.recipient || {};
  const online = isOnline(who);
  const when = formatDateTime(req.created_at);
  return `
    <article class="friend-card" data-outgoing-card="${req.id}">
      <div class="friend-card-top" data-open-friend-profile="${who.id}" role="button" tabindex="0" title="عرض الملف الشخصي">
        ${renderAvatar(who, 'avatar-lg', true, online)}
        <div class="friend-card-meta">
          <div class="friend-card-name">
            ${renderUserName(who)}
            ${renderRoleBadge(who.role)}
          </div>
          <div class="friend-card-sub" dir="ltr">@${escapeHtml(who.username || '')}</div>
          <div class="friend-card-status pending">
            ⏳ قيد الانتظار${when ? ` • ${escapeHtml(when)}` : ''}
          </div>
        </div>
      </div>
      <div class="friend-card-actions cols-2">
        <button type="button" class="btn btn-secondary btn-sm" data-open-friend-profile="${who.id}">
          عرض الملف
        </button>
        <button type="button" class="btn btn-danger btn-sm" data-friend-cancel="${req.id}">
          إلغاء الطلب
        </button>
      </div>
    </article>
  `;
}

function renderSuggestionCard(user) {
  const online = isOnline(user);
  const fs = user.friendship || { status: 'none', request_id: null };
  let actionsHtml = '';

  if (fs.status === 'friends') {
    actionsHtml = `
      <span class="friend-status-pill is-friend">${ICONS.userCheck}<span>أصدقاء</span></span>
      <button type="button" class="btn btn-secondary btn-sm" data-friend-dm="${user.id}">محادثة</button>
    `;
  } else if (fs.status === 'outgoing_pending') {
    actionsHtml = `
      <span class="friend-status-pill is-pending">تم الإرسال</span>
      <button type="button" class="btn btn-danger btn-sm" data-discover-cancel="${fs.request_id}" data-target-uid="${user.id}">إلغاء الطلب</button>
    `;
  } else if (fs.status === 'incoming_pending') {
    actionsHtml = `
      <button type="button" class="btn btn-primary btn-sm" data-friend-respond="${fs.request_id}" data-friend-action="accept">قبول</button>
      <button type="button" class="btn btn-secondary btn-sm" data-friend-respond="${fs.request_id}" data-friend-action="reject">رفض</button>
    `;
  } else {
    actionsHtml = `
      <button type="button" class="btn btn-primary btn-sm" data-discover-add="${user.id}">
        ${ICONS.userPlus}<span>إضافة صديق</span>
      </button>
      <button type="button" class="btn btn-secondary btn-sm" data-open-friend-profile="${user.id}">
        الملف
      </button>
    `;
  }

  return `
    <article class="friend-card" data-suggestion-card="${user.id}">
      <div class="friend-card-top" data-open-friend-profile="${user.id}" role="button" tabindex="0" title="عرض الملف الشخصي">
        ${renderAvatar(user, 'avatar-lg', true, online)}
        <div class="friend-card-meta">
          <div class="friend-card-name">
            ${renderUserName(user)}
            ${renderRoleBadge(user.role)}
          </div>
          <div class="friend-card-sub" dir="ltr">@${escapeHtml(user.username)}</div>
          <div class="friend-card-status ${online ? 'online' : ''}">
            ${online ? 'متصل الآن' : `مستوى ${formatNumber(user.level || 1)}`}
          </div>
        </div>
      </div>
      <div class="friend-card-actions cols-2">
        ${actionsHtml}
      </div>
    </article>
  `;
}

function renderEmptyState(icon, title, desc, actionBtnHtml = '') {
  return `
    <div class="friends-empty">
      <div class="friends-empty-icon" aria-hidden="true">${icon}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(desc)}</p>
      ${actionBtnHtml}
    </div>
  `;
}

export async function renderFriendsView(container) {
  const activeTab = state.friendsTab || 'friends';
  let data = cachedFriendsData || { friends: [], incoming: [], outgoing: [], counts: { friends: 0, incoming: 0, outgoing: 0 } };
  let loadError = '';

  const needsFriendsFetch = !friendsLoaded || !cachedFriendsData;
  const needsDiscoverFetch = activeTab === 'discover' && !discoverLoaded;

  if (needsFriendsFetch || needsDiscoverFetch) {
    const requests = [];
    if (needsFriendsFetch) requests.push(api('/friends').then(res => ({ kind: 'friends', res })));
    if (needsDiscoverFetch) {
      const qParam = discoverQuery.trim() ? `?q=${encodeURIComponent(discoverQuery.trim())}` : '';
      requests.push(api(`/friends/suggestions${qParam}`).then(res => ({ kind: 'discover', res })));
    }
    const results = await Promise.allSettled(requests);
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        if (r.value.kind === 'friends') {
          cachedFriendsData = r.value.res;
          friendsLoaded = true;
          data = r.value.res;
          updateCachedCounts(data.counts);
        } else if (r.value.kind === 'discover') {
          cachedSuggestions = r.value.res?.users || [];
          discoverLoaded = true;
        }
      } else if (needsFriendsFetch && !cachedFriendsData) {
        loadError = r.reason?.message || 'تعذر تحميل قائمة الأصدقاء';
      }
    }
  } else {
    // Revalidate quietly in background without blocking view switch
    api('/friends').then(res => {
      if (res) {
        cachedFriendsData = res;
        updateCachedCounts(res.counts);
      }
    }).catch(() => {});
    if (activeTab === 'discover') {
      const qParam = discoverQuery.trim() ? `?q=${encodeURIComponent(discoverQuery.trim())}` : '';
      api(`/friends/suggestions${qParam}`).then(res => {
        if (res?.users) cachedSuggestions = res.users;
      }).catch(() => {});
    }
  }

  const friends = data.friends || [];
  const incoming = data.incoming || [];
  const outgoing = data.outgoing || [];

  const filterTerm = listSearchQuery.trim().toLowerCase();
  const matchesTerm = (u) => !filterTerm ||
    String(u?.display_name || '').toLowerCase().includes(filterTerm) ||
    String(u?.username || '').toLowerCase().includes(filterTerm);

  let bodyHtml = '';
  if (loadError) {
    bodyHtml = renderEmptyState('⚠️', 'تعذر تحميل البيانات', loadError, `<button type="button" class="btn btn-primary btn-sm" id="friends-retry-btn">إعادة المحاولة</button>`);
  } else if (activeTab === 'friends') {
    const list = friends.filter(matchesTerm);
    bodyHtml = list.length
      ? `<div class="friends-grid">${list.map(renderFriendCard).join('')}</div>`
      : renderEmptyState(
        '👥',
        friends.length ? 'لا توجد نتائج مطابقة للبحث' : 'لا يوجد أصدقاء بعد',
        friends.length
          ? 'جرّب البحث باسم آخر أو اسم مستخدم مختلف.'
          : 'تصفّح الأعضاء وأرسل طلبات صداقة لتظهر هنا مثل الفيسبوك.',
        friends.length ? '' : `<button type="button" class="btn btn-primary btn-sm" data-switch-friends-tab="discover">${ICONS.userPlus}<span>إضافة أصدقاء</span></button>`
      );
  } else if (activeTab === 'incoming') {
    const list = incoming.filter(r => matchesTerm(r.requester));
    bodyHtml = list.length
      ? `<div class="friends-grid">${list.map(renderIncomingCard).join('')}</div>`
      : renderEmptyState(
        '📩',
        incoming.length ? 'لا توجد طلبات مطابقة' : 'لا توجد طلبات صداقة واردة',
        'عندما يرسل لك أي عضو طلب صداقة سيظهر هنا فوراً لتقبله أو ترفضه.'
      );
  } else if (activeTab === 'outgoing') {
    const list = outgoing.filter(r => matchesTerm(r.recipient));
    bodyHtml = list.length
      ? `<div class="friends-grid">${list.map(renderOutgoingCard).join('')}</div>`
      : renderEmptyState(
        '⏳',
        outgoing.length ? 'لا توجد طلبات مطابقة' : 'لا توجد طلبات صداقة مرسلة',
        'الطلبات التي ترسلها ولم يُردّ عليها بعد ستظهر هنا ويمكنك إلغاؤها في أي وقت.',
        `<button type="button" class="btn btn-secondary btn-sm" data-switch-friends-tab="discover">استكشاف الأعضاء</button>`
      );
  } else {
    bodyHtml = cachedSuggestions.length
      ? `<div class="friends-grid">${cachedSuggestions.map(renderSuggestionCard).join('')}</div>`
      : renderEmptyState(
        '🔍',
        discoverQuery.trim() ? 'لا يوجد أعضاء مطابقون' : 'أضفت جميع الأعضاء المتاحين!',
        discoverQuery.trim()
          ? 'حاول البحث باسم آخر أو اسم مستخدم (@username).'
          : 'لا توجد اقتراحات جديدة حالياً.'
      );
  }

  container.innerHTML = `
    <div class="panel-page">
      <div class="panel-inner">
        <div class="panel-header">
          <div>
            <h1>👥 الأصدقاء</h1>
            <p>${formatNumber(friends.length)} صديق • ${formatNumber(incoming.length)} طلب وارد • ${formatNumber(outgoing.length)} طلب مرسل</p>
          </div>
          <div class="friends-header-search">
            <div class="search-field">
              <span class="search-field-icon" aria-hidden="true">${ICONS.search}</span>
              <input
                type="search"
                id="friends-search-input"
                class="input"
                placeholder="${activeTab === 'discover' ? 'ابحث عن أي عضو لإضافته…' : 'ابحث في القائمة الحالية…'}"
                value="${escapeHtml(activeTab === 'discover' ? discoverQuery : listSearchQuery)}"
              />
            </div>
          </div>
        </div>

        <div class="filter-bar friends-tabs" role="tablist" aria-label="أقسام الأصدقاء">
          <button type="button" class="filter-pill ${activeTab === 'friends' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'friends'}" data-friends-tab="friends">
            أصدقائي <span class="friends-tab-count">${formatNumber(friends.length)}</span>
          </button>
          <button type="button" class="filter-pill ${activeTab === 'incoming' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'incoming'}" data-friends-tab="incoming">
            الطلبات الواردة <span class="friends-tab-count ${incoming.length ? 'alert' : ''}">${formatNumber(incoming.length)}</span>
          </button>
          <button type="button" class="filter-pill ${activeTab === 'outgoing' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'outgoing'}" data-friends-tab="outgoing">
            الطلبات المرسلة <span class="friends-tab-count">${formatNumber(outgoing.length)}</span>
          </button>
          <button type="button" class="filter-pill ${activeTab === 'discover' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'discover'}" data-friends-tab="discover">
            إضافة أصدقاء
          </button>
        </div>

        <div id="friends-body">${bodyHtml}</div>
      </div>
    </div>
  `;

  // Tab switching
  container.querySelectorAll('[data-friends-tab], [data-switch-friends-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.friendsTab || btn.dataset.switchFriendsTab;
      if (!next) return;
      state.friendsTab = next;
      if (next !== 'discover') listSearchQuery = '';
      renderFriendsView(container);
    });
  });

  container.querySelector('#friends-retry-btn')?.addEventListener('click', () => {
    renderFriendsView(container);
  });

  const renderFilteredBody = () => {
    const bodyEl = container.querySelector('#friends-body');
    if (!bodyEl) return;
    const term = listSearchQuery.trim().toLowerCase();
    const matches = (u) => !term ||
      String(u?.display_name || '').toLowerCase().includes(term) ||
      String(u?.username || '').toLowerCase().includes(term);

    if (activeTab === 'friends') {
      const list = friends.filter(matches);
      bodyEl.innerHTML = list.length
        ? `<div class="friends-grid">${list.map(renderFriendCard).join('')}</div>`
        : renderEmptyState(
          '👥',
          friends.length ? 'لا توجد نتائج مطابقة للبحث' : 'لا يوجد أصدقاء بعد',
          friends.length
            ? 'جرّب البحث باسم آخر أو اسم مستخدم مختلف.'
            : 'تصفّح الأعضاء وأرسل طلبات صداقة لتظهر هنا مثل الفيسبوك.',
          friends.length ? '' : `<button type="button" class="btn btn-primary btn-sm" data-switch-friends-tab="discover">${ICONS.userPlus}<span>إضافة أصدقاء</span></button>`
        );
    } else if (activeTab === 'incoming') {
      const list = incoming.filter(r => matches(r.requester));
      bodyEl.innerHTML = list.length
        ? `<div class="friends-grid">${list.map(renderIncomingCard).join('')}</div>`
        : renderEmptyState(
          '📩',
          incoming.length ? 'لا توجد طلبات مطابقة' : 'لا توجد طلبات صداقة واردة',
          'عندما يرسل لك أي عضو طلب صداقة سيظهر هنا فوراً لتقبله أو ترفضه.'
        );
    } else if (activeTab === 'outgoing') {
      const list = outgoing.filter(r => matches(r.recipient));
      bodyEl.innerHTML = list.length
        ? `<div class="friends-grid">${list.map(renderOutgoingCard).join('')}</div>`
        : renderEmptyState(
          '⏳',
          outgoing.length ? 'لا توجد طلبات مطابقة' : 'لا توجد طلبات صداقة مرسلة',
          'الطلبات التي ترسلها ولم يُردّ عليها بعد ستظهر هنا ويمكنك إلغاؤها في أي وقت.',
          `<button type="button" class="btn btn-secondary btn-sm" data-switch-friends-tab="discover">استكشاف الأعضاء</button>`
        );
    }
    bodyEl.querySelectorAll('[data-switch-friends-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.friendsTab = btn.dataset.switchFriendsTab;
        renderFriendsView(container);
      });
    });
    bindDynamicCardEvents(bodyEl, container, friends);
  };

  // Search input
  const searchInput = container.querySelector('#friends-search-input');
  searchInput?.addEventListener('input', () => {
    const val = searchInput.value || '';
    if (activeTab === 'discover') {
      discoverQuery = val;
      clearTimeout(discoverTimer);
      discoverTimer = setTimeout(async () => {
        try {
          const qParam = discoverQuery.trim() ? `?q=${encodeURIComponent(discoverQuery.trim())}` : '';
          const res = await api(`/friends/suggestions${qParam}`);
          cachedSuggestions = res.users || [];
          const bodyEl = container.querySelector('#friends-body');
          if (bodyEl && state.friendsTab === 'discover') {
            bodyEl.innerHTML = cachedSuggestions.length
              ? `<div class="friends-grid">${cachedSuggestions.map(renderSuggestionCard).join('')}</div>`
              : renderEmptyState('🔍', 'لا يوجد أعضاء مطابقون', 'حاول البحث باسم آخر أو اسم مستخدم (@username).');
            bindDynamicCardEvents(bodyEl, container, friends);
          }
        } catch (err) {
          toast(err.message || 'تعذر البحث حالياً', 'error');
        }
      }, 260);
    } else {
      listSearchQuery = val;
      renderFilteredBody();
    }
  });

  bindDynamicCardEvents(container, container, friends);
}

function bindDynamicCardEvents(scopeEl, rootContainer, friendsList) {
  // Open user profile modal
  scopeEl.querySelectorAll('[data-open-friend-profile]').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') && !el.matches('button')) return;
      const uid = Number(el.dataset.openFriendProfile);
      if (uid) openUserProfileModal(uid);
    });
  });

  // Start DM
  scopeEl.querySelectorAll('[data-friend-dm]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uid = Number(btn.dataset.friendDm);
      if (uid) startDmWithUser(uid);
    });
  });

  // Unfriend
  scopeEl.querySelectorAll('[data-friend-remove]').forEach(btn => {
    btn.addEventListener('click', () => {
      const uid = Number(btn.dataset.friendRemove);
      const friend = (friendsList || []).find(f => Number(f.id) === uid);
      if (friend) openUnfriendConfirmModal(friend, () => renderFriendsView(rootContainer));
    });
  });

  // Accept / reject incoming request
  scopeEl.querySelectorAll('[data-friend-respond]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const reqId = Number(btn.dataset.friendRespond);
      const action = btn.dataset.friendAction;
      btn.disabled = true;
      try {
        await api(`/friends/requests/${reqId}/respond`, {
          method: 'POST',
          body: { action }
        });
        toast(action === 'accept' ? 'تم قبول طلب الصداقة! أصبحتما أصدقاء الآن 🤝' : 'تم رفض طلب الصداقة', action === 'accept' ? 'success' : 'info');
        await renderFriendsView(rootContainer);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'تعذر تنفيذ الإجراء', 'error');
      }
    });
  });

  // Cancel outgoing request (from outgoing tab)
  scopeEl.querySelectorAll('[data-friend-cancel]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const reqId = Number(btn.dataset.friendCancel);
      btn.disabled = true;
      try {
        await api(`/friends/requests/${reqId}`, { method: 'DELETE' });
        toast('تم إلغاء طلب الصداقة', 'info');
        await renderFriendsView(rootContainer);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'تعذر إلغاء الطلب', 'error');
      }
    });
  });

  // Send friend request (from discover tab)
  scopeEl.querySelectorAll('[data-discover-add]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const uid = Number(btn.dataset.discoverAdd);
      btn.disabled = true;
      try {
        const res = await api('/friends/request', {
          method: 'POST',
          body: { user_id: uid }
        });
        const item = cachedSuggestions.find(u => Number(u.id) === uid);
        if (item) {
          item.friendship = res.friendship || { status: 'outgoing_pending', request_id: res.request?.id || null };
        }
        state.friendsOutgoingCount = (Number(state.friendsOutgoingCount) || 0) + 1;
        toast('تم إرسال طلب الصداقة بنجاح ✨', 'success');
        await renderFriendsView(rootContainer);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'تعذر إرسال طلب الصداقة', 'error');
      }
    });
  });

  // Cancel outgoing request (directly from discover tab)
  scopeEl.querySelectorAll('[data-discover-cancel]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const reqId = Number(btn.dataset.discoverCancel);
      const uid = Number(btn.dataset.targetUid);
      btn.disabled = true;
      try {
        await api(`/friends/requests/${reqId}`, { method: 'DELETE' });
        const item = cachedSuggestions.find(u => Number(u.id) === uid);
        if (item) {
          item.friendship = { status: 'none', request_id: null };
        }
        toast('تم إلغاء طلب الصداقة', 'info');
        await renderFriendsView(rootContainer);
      } catch (err) {
        btn.disabled = false;
        toast(err.message || 'تعذر إلغاء الطلب', 'error');
      }
    });
  });
}

export function resetFriendsCache() {
  cachedSuggestions = [];
  discoverLoaded = false;
  cachedFriendsData = null;
  friendsLoaded = false;
  discoverQuery = '';
  listSearchQuery = '';
}
