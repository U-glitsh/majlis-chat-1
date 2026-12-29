import { api } from '../api.js';
import { state, triggerRender, applyLocalItemState } from '../state.js';
import { applyActiveUserTheme } from '../theme.js';
import {
  escapeHtml, formatNumber, CATEGORY_LABELS, ROLE_LABELS,
  renderAvatar, renderUserName, renderRoleBadge, renderRelationshipCard,
  getRelationshipLabel, getRelationshipPhrase, compressProfileImage,
  bindImageLightbox, ICONS, toast
} from '../ui.js';
import { openUserProfileModal } from './chat.js';
import {
  isNotificationsSupported,
  getNotificationPermission,
  isNotificationsEnabled,
  setNotificationsEnabled,
  requestNotificationPermission,
  sendTestNotification
} from '../notifications.js';

const PALETTE = ['#14b8a6', '#d99b38', '#38bdf8', '#e07a5f', '#52b788', '#c08457', '#60a5fa', '#64748b'];

const PROFILE_ICONS = {
  camera: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
  heart: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
  sparkles: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`,
  shield: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  key: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  arrowLeft: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`
};

let inventoryFilter = 'all';
let profileLoaded = false;
let cachedInventory = [];
let cachedIncomingReqs = [];
let cachedOutgoingReqs = [];

export function resetProfileCache() {
  profileLoaded = false;
  cachedInventory = [];
  cachedIncomingReqs = [];
  cachedOutgoingReqs = [];
}

export async function renderProfileView(container) {
  let inventory = cachedInventory;
  let incomingReqs = cachedIncomingReqs;
  let outgoingReqs = cachedOutgoingReqs;

  const fetchProfileMeta = () => Promise.allSettled([
    api('/store/inventory'),
    api('/auth/relationship/requests'),
    api('/friends/summary')
  ]).then(([invRes, relRes, friendsRes]) => {
    if (invRes.status === 'fulfilled' && invRes.value) {
      cachedInventory = invRes.value.items || [];
    }
    if (relRes.status === 'fulfilled' && relRes.value) {
      cachedIncomingReqs = relRes.value.incoming || [];
      cachedOutgoingReqs = relRes.value.outgoing || [];
    }
    if (friendsRes.status === 'fulfilled' && friendsRes.value) {
      state.friendsCount = Number(friendsRes.value.friends_count) || 0;
      state.pendingFriendRequests = Number(friendsRes.value.incoming_count) || 0;
      state.friendsOutgoingCount = Number(friendsRes.value.outgoing_count) || 0;
      triggerRender('friends-badge');
    }
    profileLoaded = true;
  });

  if (!profileLoaded) {
    await fetchProfileMeta();
    inventory = cachedInventory;
    incomingReqs = cachedIncomingReqs;
    outgoingReqs = cachedOutgoingReqs;
  } else {
    fetchProfileMeta().catch(() => {});
  }

  if (!Array.isArray(state.users) || state.users.length <= 1) {
    api('/users').then(uRes => {
      if (Array.isArray(uRes?.users)) state.users = uRes.users;
    }).catch(() => {});
  }

  const u = state.user;
  const activeTab = ['profile', 'inventory', 'security'].includes(state.profileTab) ? state.profileTab : 'profile';
  state.profileTab = activeTab;

  let selectedColor = u.avatar_color || '#14b8a6';
  let selectedGender = u.gender || '';
  let selectedRelStatus = u.relationship_status || 'none';
  let selectedPartnerId = null;
  let partnerSearch = '';

  const coverUrl = typeof u.cover_url === 'string' && u.cover_url.startsWith('/api/users/') ? u.cover_url : '';
  const hasAvatar = typeof u.avatar_url === 'string' && u.avatar_url.startsWith('/api/users/');
  const buildCoverBg = (hex) =>
    `background: radial-gradient(circle at 20% 20%, ${escapeHtml(hex)}66, transparent 58%), radial-gradient(circle at 82% 85%, ${escapeHtml(hex)}40, transparent 55%), linear-gradient(135deg, ${escapeHtml(hex)}26, var(--bg-elevated) 72%);`;
  const coverBgStyle = coverUrl ? '' : buildCoverBg(selectedColor);

  const hasLinkedPartner = Boolean(u.relationship_partner && u.relationship_partner.id);
  const candidateUsers = (state.users || []).filter(x =>
    x && Number(x.id) !== Number(u.id) && !x.is_banned
  );
  const relCardHtml = renderRelationshipCard(u);
  const bioText = String(u.bio || '').trim();
  const invCategories = [...new Set(inventory.map(item => item.category).filter(Boolean))];
  if (inventoryFilter !== 'all' && !invCategories.includes(inventoryFilter)) {
    inventoryFilter = 'all';
  }
  const visibleInventory = inventoryFilter === 'all'
    ? inventory
    : inventory.filter(item => item.category === inventoryFilter);

  const renderNotifSectionHtml = () => {
    const supported = isNotificationsSupported();
    const perm = getNotificationPermission();
    const enabled = isNotificationsEnabled();

    if (!supported) {
      return `
        <div class="profile-status-box">
          <span class="profile-status-pill is-muted">غير مدعومة</span>
          <p>متصفحك الحالي لا يدعم إشعارات النظام.</p>
        </div>
        <div class="profile-card-footer">
          <span class="profile-footer-note">يمكنك متابعة الرسائل مباشرة داخل الدردشة.</span>
        </div>
      `;
    }
    if (perm === 'denied') {
      return `
        <div class="profile-status-box is-danger">
          <span class="profile-status-pill is-danger">محظورة من المتصفح</span>
          <p>لتفعيل الإشعارات، اضغط على أيقونة القفل أو الإعدادات بجوار رابط الموقع ثم اسمح بالإشعارات وأعد تحميل الصفحة.</p>
        </div>
        <div class="profile-card-footer">
          <span class="profile-footer-note">يُدار الإذن مباشرة من إعدادات متصفحك.</span>
        </div>
      `;
    }
    if (perm === 'granted' && enabled) {
      return `
        <div class="profile-status-box is-success">
          <span class="profile-status-pill is-success">مفعّلة الآن</span>
          <p>ستصلك تنبيهات الرسائل الخاصة والعامة ورسائل النظام فور وصولها مع اسم المرسل ونص الرسالة.</p>
        </div>
        <div class="profile-card-footer split">
          <button type="button" class="btn btn-secondary btn-sm" id="profile-notif-test">إرسال إشعار تجريبي</button>
          <button type="button" class="btn btn-ghost btn-sm" id="profile-notif-disable">إيقاف الإشعارات</button>
        </div>
      `;
    }
    if (perm === 'granted' && !enabled) {
      return `
        <div class="profile-status-box">
          <span class="profile-status-pill is-warning">موقفة مؤقتاً</span>
          <p>الإشعارات مسموحة في المتصفح لكنها موقفة حالياً داخل الموقع. يمكنك إعادتها بضغطة واحدة.</p>
        </div>
        <div class="profile-card-footer">
          <button type="button" class="btn btn-primary btn-sm" id="profile-notif-enable">إعادة تفعيل الإشعارات</button>
        </div>
      `;
    }
    return `
      <div class="profile-status-box">
        <span class="profile-status-pill is-muted">غير مفعّلة</span>
        <p>فعّل إشعارات المتصفح لتصلك الرسائل الخاصة والعامة ورسائل النظام فوراً حتى عند تصفح تبويب آخر.</p>
      </div>
      <div class="profile-card-footer">
        <button type="button" class="btn btn-primary btn-sm" id="profile-notif-request">تفعيل الإشعارات</button>
      </div>
    `;
  };

  container.innerHTML = `
    <div class="panel-page">
      <div class="panel-inner profile-page-inner">
        <header class="panel-header profile-page-header">
          <div class="profile-page-title">
            <span class="profile-page-icon" aria-hidden="true">${ICONS.user}</span>
            <div>
              <h1>حسابي</h1>
              <p>إدارة ملفك الشخصي وحالتك الاجتماعية ومقتنياتك وإعدادات الأمان.</p>
            </div>
          </div>
          <button type="button" class="btn btn-danger btn-sm profile-logout-btn" id="profile-logout-btn">
            ${ICONS.logout}
            <span>تسجيل الخروج</span>
          </button>
        </header>

        <section class="profile-hero" aria-label="ملخص الحساب">
          <div class="profile-cover-banner" id="profile-cover-banner" style="${coverBgStyle}">
            ${coverUrl ? `<img class="profile-cover-img" src="${escapeHtml(coverUrl)}" alt="صورة الغلاف" decoding="async" />` : ''}
            <div class="profile-cover-actions">
              <button type="button" class="profile-media-btn" id="profile-cover-pick" title="تغيير صورة الغلاف">
                ${PROFILE_ICONS.camera}
                <span>الغلاف</span>
              </button>
              ${coverUrl ? `<button type="button" class="profile-media-btn danger icon-only" id="profile-cover-remove" title="حذف صورة الغلاف" aria-label="حذف صورة الغلاف">${ICONS.trash}</button>` : ''}
            </div>
            <input type="file" id="profile-cover-input" accept="image/jpeg,image/png,image/webp" hidden />
          </div>

          <div class="profile-hero-body">
            <div class="profile-avatar-stack">
              ${renderAvatar(u, 'avatar-xl profile-hero-avatar', true, true)}
              <div class="profile-avatar-actions">
                <button type="button" class="profile-pill-action" id="profile-avatar-pick">
                  ${PROFILE_ICONS.camera}
                  <span>تغيير الصورة</span>
                </button>
                ${hasAvatar ? `<button type="button" class="profile-pill-action danger" id="profile-avatar-remove" title="حذف الصورة الشخصية" aria-label="حذف الصورة الشخصية">${ICONS.trash}<span>حذف</span></button>` : ''}
              </div>
              <input type="file" id="profile-avatar-input" accept="image/jpeg,image/png,image/webp" hidden />
            </div>

            <div id="profile-media-status" class="profile-media-status" aria-live="polite"></div>

            <div class="profile-hero-identity">
              <div class="profile-hero-name">
                ${renderUserName(u)}
                ${renderRoleBadge(u.role)}
              </div>
              <div class="profile-hero-handle"><bdi dir="ltr">@${escapeHtml(u.username)}</bdi> • ${escapeHtml(ROLE_LABELS[u.role] || 'عضو')}</div>
            </div>

            <p class="profile-hero-bio ${bioText ? '' : 'empty'}">
              ${escapeHtml(bioText || 'أضف نبذة مختصرة عنك ليراها أعضاء المجلس.')}
            </p>

            ${relCardHtml ? `<div class="profile-hero-rel">${relCardHtml}</div>` : ''}
          </div>

          <div class="profile-stats-bar" aria-label="إحصائيات الحساب">
            <div class="profile-stat-cell">
              <strong class="profile-stat-val is-coin" data-coins-num>${formatNumber(u.coins)}</strong>
              <span class="profile-stat-label">عملة</span>
            </div>
            <div class="profile-stat-cell">
              <strong class="profile-stat-val is-accent">${formatNumber(u.level || 1)}</strong>
              <span class="profile-stat-label">المستوى</span>
            </div>
            <div class="profile-stat-cell">
              <strong class="profile-stat-val">${formatNumber(u.messages_count)}</strong>
              <span class="profile-stat-label">رسالة</span>
            </div>
            <button type="button" class="profile-stat-cell is-link" id="profile-open-friends" title="فتح صفحة الأصدقاء">
              <strong class="profile-stat-val">
                ${formatNumber(state.friendsCount || 0)}
                ${state.pendingFriendRequests > 0 ? `<span class="profile-stat-alert">${formatNumber(state.pendingFriendRequests)}</span>` : ''}
              </strong>
              <span class="profile-stat-label">الأصدقاء ${PROFILE_ICONS.arrowLeft}</span>
            </button>
          </div>
        </section>

        <nav class="profile-tabs" role="tablist" aria-label="أقسام حسابي">
          <button type="button" class="profile-tab ${activeTab === 'profile' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'profile'}" data-profile-tab="profile">
            ${ICONS.user}
            <span>الملف والهوية</span>
            ${incomingReqs.length ? `<span class="profile-tab-badge alert">${formatNumber(incomingReqs.length)}</span>` : ''}
          </button>
          <button type="button" class="profile-tab ${activeTab === 'inventory' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'inventory'}" data-profile-tab="inventory">
            ${PROFILE_ICONS.sparkles}
            <span>مقتنياتي</span>
            <span class="profile-tab-badge">${formatNumber(inventory.length)}</span>
          </button>
          <button type="button" class="profile-tab ${activeTab === 'security' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'security'}" data-profile-tab="security">
            ${PROFILE_ICONS.shield}
            <span>الأمان والإشعارات</span>
          </button>
        </nav>

        <!-- Tab 1: Profile & Identity -->
        <section class="profile-tab-panel ${activeTab === 'profile' ? 'active' : ''}" data-profile-panel="profile" ${activeTab === 'profile' ? '' : 'hidden'}>
          ${(incomingReqs.length || outgoingReqs.length) ? `
            <div class="profile-rel-requests-stack">
              ${incomingReqs.length ? `
                <div class="rel-req-box incoming">
                  <strong class="rel-req-heading">طلبات علاقة واردة (${formatNumber(incomingReqs.length)})</strong>
                  ${incomingReqs.map(r => {
                    const who = r.requester || {};
                    const icon = r.status_type === 'engaged' ? '💍' : '❤️';
                    const phrase = getRelationshipPhrase(r.status_type, selectedGender || u.gender);
                    return `
                      <div class="rel-req-row">
                        <div class="rel-req-user">
                          ${renderAvatar(who, 'avatar-sm')}
                          <div class="rel-req-meta">
                            <strong>${escapeHtml(who.display_name || who.username || 'عضو')}</strong>
                            <span>${icon} يطلب أن تظهر: ${escapeHtml(phrase)} ${escapeHtml(who.display_name || '')}</span>
                          </div>
                        </div>
                        <div class="rel-req-actions">
                          <button type="button" class="btn btn-primary btn-sm" data-rel-respond="${r.id}" data-rel-action="accept">قبول</button>
                          <button type="button" class="btn btn-ghost btn-sm" data-rel-respond="${r.id}" data-rel-action="reject">رفض</button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}

              ${outgoingReqs.length ? `
                <div class="rel-req-box">
                  ${outgoingReqs.map(r => {
                    const who = r.recipient || {};
                    const icon = r.status_type === 'engaged' ? '💍' : '❤️';
                    const phrase = getRelationshipPhrase(r.status_type, selectedGender || u.gender);
                    return `
                      <div class="rel-req-row">
                        <div class="rel-req-user">
                          ${renderAvatar(who, 'avatar-sm')}
                          <div class="rel-req-meta">
                            <strong>طلب معلّق: ${icon} ${escapeHtml(phrase)} ${escapeHtml(who.display_name || who.username || 'عضو')}</strong>
                            <span>في انتظار قبول <bdi dir="ltr">@${escapeHtml(who.username || '')}</bdi></span>
                          </div>
                        </div>
                        <button type="button" class="btn btn-ghost btn-sm" data-rel-cancel="${r.id}">إلغاء الطلب</button>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}
            </div>
          ` : ''}

          <div class="profile-grid-2">
            <article class="profile-card">
              <div class="profile-card-head">
                <span class="profile-card-icon" aria-hidden="true">${ICONS.edit}</span>
                <div>
                  <h3>البيانات الشخصية</h3>
                  <p>الاسم الظاهر والنبذة ولون الخلفية الافتراضي.</p>
                </div>
              </div>

              <form id="profile-form" class="profile-card-form">
                <div class="field">
                  <label for="profile-display-name">الاسم الظاهر</label>
                  <input id="profile-display-name" name="display_name" class="input" value="${escapeHtml(u.display_name)}" required minlength="2" maxlength="32" />
                </div>
                <div class="field">
                  <div class="profile-label-row">
                    <label for="profile-bio-input">النبذة الشخصية</label>
                    <span class="profile-char-count" id="profile-bio-count">${(u.bio || '').length}/240</span>
                  </div>
                  <textarea id="profile-bio-input" name="bio" class="textarea" maxlength="240" placeholder="عرّف أعضاء المجلس باهتماماتك…">${escapeHtml(u.bio || '')}</textarea>
                </div>
                <div class="field">
                  <label>لون الخلفية الافتراضي</label>
                  <div class="color-picker-row profile-swatches">
                    ${PALETTE.map(hex => `<button type="button" class="color-swatch ${hex.toLowerCase() === selectedColor.toLowerCase() ? 'selected' : ''}" data-color="${hex}" style="background:${hex};" aria-label="اختيار اللون ${hex}"></button>`).join('')}
                  </div>
                </div>
                <div class="profile-card-footer">
                  <button type="submit" class="btn btn-primary btn-sm">حفظ التعديلات</button>
                </div>
              </form>
            </article>

            <article class="profile-card" id="profile-relationship-card">
              <div class="profile-card-head">
                <span class="profile-card-icon is-rose" aria-hidden="true">${PROFILE_ICONS.heart}</span>
                <div>
                  <h3>الحالة الاجتماعية والنوع</h3>
                  <p>تتحدّد صيغة الحالة تلقائياً حسب النوع.</p>
                </div>
              </div>

              <div class="profile-card-form">
                <div class="field">
                  <label>النوع</label>
                  <div class="rel-choice-grid cols-2">
                    <button type="button" class="rel-choice-btn ${selectedGender === 'male' ? 'selected' : ''}" data-gender-pick="male">ذكر</button>
                    <button type="button" class="rel-choice-btn ${selectedGender === 'female' ? 'selected' : ''}" data-gender-pick="female">أنثى</button>
                  </div>
                </div>

                <div class="field">
                  <label>الحالة الاجتماعية</label>
                  <div class="rel-choice-grid cols-2" id="rel-status-grid">
                    <button type="button" class="rel-choice-btn ${selectedRelStatus === 'none' ? 'selected' : ''}" data-rel-status="none">غير محدد</button>
                    <button type="button" class="rel-choice-btn ${selectedRelStatus === 'single' ? 'selected' : ''}" data-rel-status="single">✨ <span data-rel-label="single">${escapeHtml(getRelationshipLabel('single', selectedGender))}</span></button>
                    <button type="button" class="rel-choice-btn rel-tone-love ${selectedRelStatus === 'in_relationship' ? 'selected' : ''}" data-rel-status="in_relationship">❤️ <span data-rel-label="in_relationship">${escapeHtml(getRelationshipLabel('in_relationship', selectedGender))}</span></button>
                    <button type="button" class="rel-choice-btn rel-tone-ring ${selectedRelStatus === 'engaged' ? 'selected' : ''}" data-rel-status="engaged">💍 <span data-rel-label="engaged">${escapeHtml(getRelationshipLabel('engaged', selectedGender))}</span></button>
                  </div>
                </div>

                ${hasLinkedPartner ? `
                  <div class="profile-linked-note">
                    مرتبط حالياً بشكل متبادل مع <strong>${escapeHtml(u.relationship_partner.display_name)}</strong> (<bdi dir="ltr">@${escapeHtml(u.relationship_partner.username)}</bdi>).
                  </div>
                ` : ''}

                <div class="profile-card-footer ${hasLinkedPartner ? 'split' : ''}">
                  <button type="button" class="btn btn-primary btn-sm" id="rel-save-btn">حفظ الحالة والنوع</button>
                  ${hasLinkedPartner ? `<button type="button" class="btn btn-danger btn-sm" id="rel-unlink-btn">فك الارتباط</button>` : ''}
                </div>
              </div>
            </article>
          </div>

          ${!hasLinkedPartner ? `
            <div id="rel-partner-picker-wrap" class="profile-card profile-partner-card" style="display:${(selectedRelStatus === 'in_relationship' || selectedRelStatus === 'engaged') && outgoingReqs.length === 0 ? 'flex' : 'none'};">
              <div class="profile-card-head">
                <span class="profile-card-icon is-rose" aria-hidden="true">${ICONS.users}</span>
                <div>
                  <h3>ربط حساب الشريك (اختياري)</h3>
                  <p>سيُرسل طلب ارتباط متبادل يظهر في كلا الحسابين فور القبول.</p>
                </div>
              </div>
              <input type="search" id="rel-partner-search" class="input" placeholder="ابحث باسم العضو أو @username…" />
              <div id="rel-partner-results" class="rel-partner-results"></div>
              <div class="profile-card-footer split">
                <span id="rel-selected-hint" class="profile-footer-note">اختر عضواً من القائمة لإرسال الطلب.</span>
                <button type="button" class="btn btn-primary btn-sm" id="rel-send-req-btn" disabled>إرسال طلب ارتباط</button>
              </div>
            </div>
          ` : ''}
        </section>

        <!-- Tab 2: Inventory -->
        <section class="profile-tab-panel ${activeTab === 'inventory' ? 'active' : ''}" data-profile-panel="inventory" ${activeTab === 'inventory' ? '' : 'hidden'}>
          <article class="profile-card">
            <div class="profile-inv-head">
              <div class="profile-card-head">
                <span class="profile-card-icon is-coin" aria-hidden="true">${PROFILE_ICONS.sparkles}</span>
                <div>
                  <h3>مقتنياتي (${formatNumber(inventory.length)})</h3>
                  <p>بدّل بين الثيمات والإطارات والشارات التي اشتريتها.</p>
                </div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="profile-open-store">
                ${ICONS.store}
                <span>تصفح المتجر</span>
              </button>
            </div>

            ${invCategories.length > 1 ? `
              <div class="filter-bar profile-inv-filters">
                <button type="button" class="filter-pill ${inventoryFilter === 'all' ? 'active' : ''}" data-inv-filter="all">الكل (${formatNumber(inventory.length)})</button>
                ${invCategories.map(cat => {
                  const count = inventory.filter(i => i.category === cat).length;
                  return `<button type="button" class="filter-pill ${inventoryFilter === cat ? 'active' : ''}" data-inv-filter="${escapeHtml(cat)}">${escapeHtml(CATEGORY_LABELS[cat] || cat)} (${formatNumber(count)})</button>`;
                }).join('')}
              </div>
            ` : ''}

            ${inventory.length ? `
              <div class="profile-inv-grid" id="profile-inv-grid">
                ${visibleInventory.map(item => `
                  <div class="profile-inv-card ${item.equipped ? 'equipped' : ''}">
                    ${item.equipped ? `<span class="profile-inv-state">مفعّل</span>` : ''}
                    <div class="profile-inv-icon" aria-hidden="true">${escapeHtml(item.icon)}</div>
                    <strong class="profile-inv-name">${escapeHtml(item.name)}</strong>
                    <span class="profile-inv-cat">${escapeHtml(CATEGORY_LABELS[item.category] || item.category)}</span>
                    <button type="button" class="btn ${item.equipped ? 'btn-secondary' : 'btn-primary'} btn-sm profile-inv-btn" data-inv-toggle="${item.id}" data-inv-cat="${escapeHtml(item.category)}" data-inv-eq="${item.equipped ? '1' : '0'}">
                      ${item.equipped ? 'إلغاء التفعيل' : 'تفعيل'}
                    </button>
                  </div>
                `).join('')}
              </div>
            ` : `
              <div class="empty-state profile-empty">
                <div class="empty-icon" aria-hidden="true">🛍️</div>
                <h4>لا توجد مقتنيات بعد</h4>
                <p>تصفّح المتجر واقتنِ ثيمات وإطارات وشارات مميزة لتخصيص حسابك.</p>
                <button type="button" class="btn btn-primary btn-sm" id="profile-empty-store-btn">الانتقال إلى المتجر</button>
              </div>
            `}
          </article>
        </section>

        <!-- Tab 3: Security & Notifications -->
        <section class="profile-tab-panel ${activeTab === 'security' ? 'active' : ''}" data-profile-panel="security" ${activeTab === 'security' ? '' : 'hidden'}>
          <div class="profile-grid-2">
            <article class="profile-card">
              <div class="profile-card-head">
                <span class="profile-card-icon" aria-hidden="true">${PROFILE_ICONS.key}</span>
                <div>
                  <h3>تغيير كلمة المرور</h3>
                  <p>استخدم كلمة مرور قوية لحماية حسابك.</p>
                </div>
              </div>

              <form id="password-form" class="profile-card-form">
                <div class="field">
                  <label for="profile-current-pass">كلمة المرور الحالية</label>
                  <input id="profile-current-pass" name="current_password" type="password" class="input" required minlength="6" dir="ltr" placeholder="••••••" autocomplete="current-password" />
                </div>
                <div class="field">
                  <label for="profile-new-pass">كلمة المرور الجديدة</label>
                  <input id="profile-new-pass" name="new_password" type="password" class="input" required minlength="6" dir="ltr" placeholder="••••••" autocomplete="new-password" />
                </div>
                <div class="profile-card-footer">
                  <button type="submit" class="btn btn-primary btn-sm">تحديث كلمة المرور</button>
                </div>
              </form>
            </article>

            <article class="profile-card" id="profile-notifications-card">
              <div class="profile-card-head">
                <span class="profile-card-icon is-info" aria-hidden="true">${ICONS.bell}</span>
                <div>
                  <h3>إشعارات المتصفح</h3>
                  <p>تنبيهات فورية للرسائل الخاصة والعامة ورسائل النظام.</p>
                </div>
              </div>

              <div class="profile-card-form">
                ${renderNotifSectionHtml()}
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>
  `;

  // Tab switching (client-side, instant, persisted in state.profileTab)
  container.querySelectorAll('[data-profile-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.profileTab;
      state.profileTab = target;
      container.querySelectorAll('[data-profile-tab]').forEach(b => {
        const isActive = b.dataset.profileTab === target;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      container.querySelectorAll('[data-profile-panel]').forEach(panel => {
        const isActive = panel.dataset.profilePanel === target;
        panel.classList.toggle('active', isActive);
        panel.hidden = !isActive;
      });
    });
  });

  // Inventory filter pills
  container.querySelectorAll('[data-inv-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      inventoryFilter = btn.dataset.invFilter || 'all';
      renderProfileView(container);
    });
  });

  // Bio live character counter
  const bioInput = container.querySelector('#profile-bio-input');
  const bioCountEl = container.querySelector('#profile-bio-count');
  bioInput?.addEventListener('input', () => {
    if (bioCountEl) bioCountEl.textContent = `${bioInput.value.length}/240`;
  });

  const statusEl = container.querySelector('#profile-media-status');
  const setBusy = (busy, text = '') => {
    if (statusEl) statusEl.textContent = text;
    container.querySelectorAll('#profile-cover-pick, #profile-cover-remove, #profile-avatar-pick, #profile-avatar-remove').forEach(btn => {
      btn.disabled = busy;
    });
  };

  const bindMediaUpload = (pickBtnSel, inputSel, removeBtnSel, kind) => {
    const label = kind === 'avatar' ? 'الصورة الشخصية' : 'صورة الغلاف';
    const pickBtn = container.querySelector(pickBtnSel);
    const input = container.querySelector(inputSel);
    const removeBtn = container.querySelector(removeBtnSel);

    pickBtn?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      setBusy(true, `جاري تجهيز ورفع ${label}…`);
      try {
        const compressed = await compressProfileImage(file, kind);
        const res = await api('/auth/profile/media', {
          method: 'POST',
          body: { kind, data_url: compressed.dataUrl }
        });
        state.user = { ...state.user, ...res.user };
        triggerRender('rail-avatar');
        toast(`تم تحديث ${label} بنجاح`, 'success');
        await renderProfileView(container);
      } catch (err) {
        setBusy(false, '');
        toast(err.message, 'error');
      }
    });

    removeBtn?.addEventListener('click', async () => {
      setBusy(true, `جاري حذف ${label}…`);
      try {
        const res = await api(`/auth/profile/media/${kind}`, { method: 'DELETE' });
        state.user = { ...state.user, ...res.user };
        triggerRender('rail-avatar');
        toast(`تم حذف ${label}`, 'info');
        await renderProfileView(container);
      } catch (err) {
        setBusy(false, '');
        toast(err.message, 'error');
      }
    });
  };

  bindMediaUpload('#profile-avatar-pick', '#profile-avatar-input', '#profile-avatar-remove', 'avatar');
  bindMediaUpload('#profile-cover-pick', '#profile-cover-input', '#profile-cover-remove', 'cover');

  const displayLabel = u.display_name || u.username || '';
  if (coverUrl) {
    bindImageLightbox(container.querySelector('.profile-cover-banner .profile-cover-img'), {
      src: coverUrl,
      alt: 'صورة الغلاف',
      title: displayLabel ? `صورة الغلاف • ${displayLabel}` : 'صورة الغلاف',
      kind: 'cover'
    });
  }
  if (hasAvatar) {
    bindImageLightbox(container.querySelector('.profile-avatar-stack .avatar'), {
      src: u.avatar_url,
      alt: displayLabel || 'الصورة الشخصية',
      title: displayLabel ? `الصورة الشخصية • ${displayLabel}` : 'الصورة الشخصية',
      kind: 'avatar'
    });
  }

  container.querySelectorAll('[data-open-partner]').forEach(btn => {
    btn.addEventListener('click', () => {
      const partnerId = Number(btn.dataset.openPartner);
      if (partnerId) openUserProfileModal(partnerId);
    });
  });

  const syncRelLabels = () => {
    container.querySelectorAll('[data-rel-label]').forEach(el => {
      el.textContent = getRelationshipLabel(el.dataset.relLabel, selectedGender);
    });
    const pickerWrap = container.querySelector('#rel-partner-picker-wrap');
    if (pickerWrap) {
      const showPicker = !hasLinkedPartner && outgoingReqs.length === 0 && (selectedRelStatus === 'in_relationship' || selectedRelStatus === 'engaged');
      pickerWrap.style.display = showPicker ? 'flex' : 'none';
    }
  };

  container.querySelectorAll('[data-gender-pick]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedGender = btn.dataset.genderPick;
      container.querySelectorAll('[data-gender-pick]').forEach(x => x.classList.toggle('selected', x === btn));
      syncRelLabels();
    });
  });

  container.querySelectorAll('[data-rel-status]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedRelStatus = btn.dataset.relStatus;
      container.querySelectorAll('[data-rel-status]').forEach(x => x.classList.toggle('selected', x === btn));
      syncRelLabels();
    });
  });

  const partnerResultsEl = container.querySelector('#rel-partner-results');
  const partnerSearchEl = container.querySelector('#rel-partner-search');
  const sendReqBtn = container.querySelector('#rel-send-req-btn');
  const selectedHintEl = container.querySelector('#rel-selected-hint');

  const renderPartnerResults = () => {
    if (!partnerResultsEl) return;
    const term = partnerSearch.trim().toLowerCase();
    const list = candidateUsers.filter(c => {
      if (!term) return true;
      return String(c.display_name || '').toLowerCase().includes(term) ||
        String(c.username || '').toLowerCase().includes(term);
    }).slice(0, 24);

    if (!list.length) {
      partnerResultsEl.innerHTML = `<p class="rel-partner-empty">لا يوجد أعضاء مطابقون للبحث.</p>`;
      return;
    }

    partnerResultsEl.innerHTML = list.map(c => {
      const isSel = Number(c.id) === Number(selectedPartnerId);
      const isBusy = Boolean(c.relationship_partner_id);
      return `
        <button type="button" class="rel-partner-option ${isSel ? 'selected' : ''}" data-pick-partner="${c.id}" ${isBusy ? 'disabled title="مرتبط بحساب آخر"' : ''}>
          ${renderAvatar(c, 'avatar-xs')}
          <div class="rel-partner-option-meta">
            <strong>${escapeHtml(c.display_name || c.username)}</strong>
            <span><bdi dir="ltr">@${escapeHtml(c.username)}</bdi>${isBusy ? ' • مرتبط' : ''}</span>
          </div>
        </button>
      `;
    }).join('');

    partnerResultsEl.querySelectorAll('[data-pick-partner]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedPartnerId = Number(btn.dataset.pickPartner);
        const picked = candidateUsers.find(c => Number(c.id) === selectedPartnerId);
        partnerResultsEl.querySelectorAll('[data-pick-partner]').forEach(x => x.classList.toggle('selected', x === btn));
        if (sendReqBtn) sendReqBtn.disabled = !selectedPartnerId;
        if (selectedHintEl) {
          selectedHintEl.textContent = picked ? `تم اختيار: ${picked.display_name} (\u2066@${picked.username}\u2069)` : 'اختر عضواً من القائمة لإرسال الطلب.';
        }
      });
    });
  };

  if (partnerResultsEl) {
    renderPartnerResults();
    partnerSearchEl?.addEventListener('input', () => {
      partnerSearch = partnerSearchEl.value || '';
      renderPartnerResults();
    });
  }

  container.querySelector('#rel-save-btn')?.addEventListener('click', async () => {
    try {
      const res = await api('/auth/profile', {
        method: 'PATCH',
        body: {
          gender: selectedGender || null,
          relationship_status: selectedRelStatus
        }
      });
      state.user = { ...state.user, ...res.user };
      toast('تم تحديث الحالة الاجتماعية والنوع', 'success');
      await renderProfileView(container);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  sendReqBtn?.addEventListener('click', async () => {
    if (!selectedPartnerId) return;
    if (selectedRelStatus !== 'in_relationship' && selectedRelStatus !== 'engaged') {
      toast('اختر «مرتبط» أو «مخطوب» أولاً', 'error');
      return;
    }
    sendReqBtn.disabled = true;
    try {
      await api('/auth/relationship/request', {
        method: 'POST',
        body: { partner_id: selectedPartnerId, status_type: selectedRelStatus }
      });
      toast('تم إرسال طلب العلاقة بنجاح 💌', 'success');
      await renderProfileView(container);
    } catch (err) {
      sendReqBtn.disabled = false;
      toast(err.message, 'error');
    }
  });

  container.querySelector('#rel-unlink-btn')?.addEventListener('click', async () => {
    try {
      const res = await api('/auth/relationship/unlink', { method: 'DELETE' });
      state.user = { ...state.user, ...res.user };
      toast('تم فك الارتباط من الحسابين', 'info');
      await renderProfileView(container);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  container.querySelectorAll('[data-rel-respond]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const reqId = Number(btn.dataset.relRespond);
      const action = btn.dataset.relAction;
      btn.disabled = true;
      try {
        const res = await api(`/auth/relationship/requests/${reqId}/respond`, {
          method: 'POST',
          body: { action }
        });
        if (res.user) state.user = { ...state.user, ...res.user };
        toast(action === 'accept' ? 'تم قبول الطلب وتحديث الحسابين معاً! ❤️' : 'تم رفض الطلب', action === 'accept' ? 'success' : 'info');
        await renderProfileView(container);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-rel-cancel]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const reqId = Number(btn.dataset.relCancel);
      btn.disabled = true;
      try {
        await api(`/auth/relationship/requests/${reqId}`, { method: 'DELETE' });
        toast('تم إلغاء طلب العلاقة', 'info');
        await renderProfileView(container);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  const coverBannerEl = container.querySelector('#profile-cover-banner');
  container.querySelectorAll('[data-color]').forEach(btn => {
    btn.onclick = () => {
      selectedColor = btn.dataset.color;
      container.querySelectorAll('[data-color]').forEach(x => x.classList.remove('selected'));
      btn.classList.add('selected');
      if (!coverUrl && coverBannerEl) {
        coverBannerEl.style.background = `radial-gradient(circle at 20% 20%, ${selectedColor}66, transparent 58%), radial-gradient(circle at 82% 85%, ${selectedColor}40, transparent 55%), linear-gradient(135deg, ${selectedColor}26, var(--bg-elevated) 72%)`;
      }
    };
  });

  container.querySelector('#profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/auth/profile', {
        method: 'PATCH',
        body: {
          display_name: fd.get('display_name'),
          bio: fd.get('bio'),
          avatar_color: selectedColor
        }
      });
      state.user = { ...state.user, ...res.user };
      triggerRender('rail-avatar');
      toast('تم حفظ الملف الشخصي', 'success');
      await renderProfileView(container);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  container.querySelector('#profile-notif-request')?.addEventListener('click', async () => {
    const result = await requestNotificationPermission();
    document.getElementById('notif-prompt-banner')?.remove();
    if (result === 'granted') {
      toast('تم تفعيل الإشعارات بنجاح 🔔', 'success');
    } else if (result === 'denied') {
      toast('تم رفض صلاحية الإشعارات من المتصفح', 'error');
    }
    await renderProfileView(container);
  });
  container.querySelector('#profile-notif-test')?.addEventListener('click', async () => {
    const ok = await sendTestNotification();
    toast(ok ? 'تم إرسال إشعار تجريبي 🔔' : 'تعذر عرض الإشعار — تأكد من السماح بالإشعارات في المتصفح', ok ? 'success' : 'error');
  });
  container.querySelector('#profile-notif-disable')?.addEventListener('click', async () => {
    setNotificationsEnabled(false);
    toast('تم إيقاف الإشعارات مؤقتاً', 'info');
    await renderProfileView(container);
  });
  container.querySelector('#profile-notif-enable')?.addEventListener('click', async () => {
    setNotificationsEnabled(true);
    toast('تمت إعادة تفعيل الإشعارات 🔔', 'success');
    await renderProfileView(container);
  });

  container.querySelector('#password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: {
          current_password: fd.get('current_password'),
          new_password: fd.get('new_password')
        }
      });
      e.target.reset();
      toast('تم تحديث كلمة المرور بنجاح 🔐', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  const syncInventoryDom = () => {
    const grid = container.querySelector('#profile-inv-grid');
    if (!grid) return;
    grid.querySelectorAll('.profile-inv-card').forEach(card => {
      const btn = card.querySelector('[data-inv-toggle]');
      if (!btn) return;
      const itemId = Number(btn.dataset.invToggle);
      const item = inventory.find(i => Number(i.id) === itemId);
      if (!item) return;
      card.classList.toggle('equipped', Boolean(item.equipped));
      let stateTag = card.querySelector('.profile-inv-state');
      if (item.equipped && !stateTag) {
        stateTag = document.createElement('span');
        stateTag.className = 'profile-inv-state';
        stateTag.textContent = 'مفعّل';
        card.prepend(stateTag);
      } else if (!item.equipped && stateTag) {
        stateTag.remove();
      }
      btn.dataset.invEq = item.equipped ? '1' : '0';
      btn.className = `btn ${item.equipped ? 'btn-secondary' : 'btn-primary'} btn-sm profile-inv-btn`;
      btn.textContent = item.equipped ? 'إلغاء التفعيل' : 'تفعيل';
    });
  };

  container.querySelectorAll('[data-inv-toggle]').forEach(btn => {
    btn.onclick = async () => {
      const isEq = btn.dataset.invEq === '1';
      const cat = btn.dataset.invCat;
      const targetId = Number(btn.dataset.invToggle);
      const itemId = isEq ? null : targetId;
      const targetItem = inventory.find(i => Number(i.id) === targetId);

      const prevUser = state.user ? { ...state.user, cosmetics: { ...(state.user.cosmetics || {}) } } : null;
      const prevInvState = inventory.map(i => ({ id: i.id, equipped: i.equipped }));

      // Optimistic local update
      for (const it of inventory) {
        if (it.category === cat) it.equipped = !isEq && Number(it.id) === targetId;
      }
      applyLocalItemState({ itemId, category: cat, equipped: !isEq });
      if (state.user && state.user.cosmetics) {
        state.user.cosmetics[cat] = !isEq && targetItem ? targetItem : null;
      }
      if (cat === 'theme') applyActiveUserTheme();
      triggerRender('rail-avatar');
      syncInventoryDom();

      try {
        const res = await api('/store/equip', { method: 'POST', body: { item_id: itemId, category: cat } });
        state.user = { ...state.user, ...res.user };
        if (cat === 'theme') applyActiveUserTheme();
        triggerRender('rail-avatar');
        toast(isEq ? 'تمت إزالة العنصر' : 'تم تفعيل العنصر', 'success');
      } catch (err) {
        if (prevUser) state.user = prevUser;
        for (const snap of prevInvState) {
          const cur = inventory.find(i => i.id === snap.id);
          if (cur) cur.equipped = snap.equipped;
        }
        if (cat === 'theme') applyActiveUserTheme();
        triggerRender('rail-avatar');
        syncInventoryDom();
        toast(err.message, 'error');
      }
    };
  });

  const openStore = () => {
    triggerRender('navigate', 'store');
  };
  container.querySelector('#profile-open-store')?.addEventListener('click', openStore);
  container.querySelector('#profile-empty-store-btn')?.addEventListener('click', openStore);

  container.querySelector('#profile-open-friends')?.addEventListener('click', () => {
    state.friendsTab = state.pendingFriendRequests > 0 ? 'incoming' : 'friends';
    triggerRender('navigate', 'friends');
  });

  container.querySelector('#profile-logout-btn')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('majlis_token');
    state.user = null;
    if (state.onRender) state.onRender('logout');
  });
}
