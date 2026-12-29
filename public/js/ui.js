export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const SITE_TIME_ZONE = 'Africa/Cairo';

const NUMBER_FMT = new Intl.NumberFormat('ar-EG');
const TIME_FMT = new Intl.DateTimeFormat('ar-EG', { timeZone: SITE_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const DATETIME_FMT = new Intl.DateTimeFormat('ar-EG', { timeZone: SITE_TIME_ZONE, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const DATE_KEY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: SITE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const DATE_DIVIDER_FMT = new Intl.DateTimeFormat('ar-EG', { timeZone: SITE_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' });
const LIVE_DATE_FMT = new Intl.DateTimeFormat('ar-EG', { timeZone: SITE_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const LIVE_TIME_FMT = new Intl.DateTimeFormat('ar-EG', { timeZone: SITE_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit' });

let liveClockTimer = null;

function parseIsoDate(iso) {
  if (!iso) return null;
  if (iso instanceof Date) return Number.isNaN(iso.getTime()) ? null : iso;
  const s = String(iso).trim();
  if (!s) return null;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)
    ? s.replace(' ', 'T')
    : `${s.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatNumber(n) {
  return NUMBER_FMT.format(Number(n) || 0);
}

export function formatTime(iso) {
  const d = parseIsoDate(iso);
  return d ? TIME_FMT.format(d) : '';
}

export function formatDateTime(iso) {
  const d = parseIsoDate(iso);
  return d ? DATETIME_FMT.format(d) : '';
}

export function getDateKey(iso) {
  const d = parseIsoDate(iso);
  return d ? DATE_KEY_FMT.format(d) : '';
}

export function formatDateDivider(iso) {
  const d = parseIsoDate(iso);
  if (!d) return '';
  const key = DATE_KEY_FMT.format(d);
  const now = new Date();
  if (key === DATE_KEY_FMT.format(now)) return 'اليوم';
  const yesterday = new Date(now.getTime() - 86400000);
  if (key === DATE_KEY_FMT.format(yesterday)) return 'أمس';
  return DATE_DIVIDER_FMT.format(d);
}

export function getTimestampMs(iso) {
  const d = parseIsoDate(iso);
  return d ? d.getTime() : 0;
}

export function formatLiveDate(date = new Date()) {
  return LIVE_DATE_FMT.format(date);
}

export function formatLiveTime(date = new Date()) {
  return LIVE_TIME_FMT.format(date);
}

export function renderLiveClockHtml(extraClass = '') {
  const now = new Date();
  return `
    <div class="live-clock ${extraClass}" data-live-clock aria-label="التاريخ والوقت الحالي">
      <span class="live-clock-item">
        <span class="live-clock-icon" aria-hidden="true">${ICONS.calendar}</span>
        <span data-live-date>${escapeHtml(formatLiveDate(now))}</span>
      </span>
      <span class="live-clock-sep" aria-hidden="true">•</span>
      <span class="live-clock-item live-clock-time">
        <span class="live-clock-icon" aria-hidden="true">${ICONS.clock}</span>
        <span data-live-time>${escapeHtml(formatLiveTime(now))}</span>
      </span>
    </div>
  `;
}

export function updateLiveClocks() {
  if (typeof document === 'undefined') return;
  const now = new Date();
  const dateText = formatLiveDate(now);
  const timeText = formatLiveTime(now);
  document.querySelectorAll('[data-live-date]').forEach(el => {
    if (el.textContent !== dateText) el.textContent = dateText;
  });
  document.querySelectorAll('[data-live-time]').forEach(el => {
    if (el.textContent !== timeText) el.textContent = timeText;
  });
}

export function startLiveClock() {
  updateLiveClocks();
  if (liveClockTimer || typeof window === 'undefined') return;
  liveClockTimer = window.setInterval(updateLiveClocks, 1000);
}

export const ROLE_LABELS = {
  owner: 'المؤسس',
  admin: 'إدارة',
  moderator: 'مشرف',
  vip: 'VIP',
  member: 'عضو'
};

export const CATEGORY_LABELS = {
  all: 'الكل',
  theme: 'الثيمات',
  frame: 'الإطارات',
  badge: 'الشارات',
  bubble: 'فقاعات الدردشة',
  name_color: 'ألوان الأسماء',
  gift: 'الهدايا'
};

export const RARITY_LABELS = {
  common: 'عادي',
  rare: 'نادر',
  epic: 'مميز',
  legendary: 'أسطوري'
};

export const TX_LABELS = {
  earn_message: 'مكافأة رسالة',
  daily_bonus: 'مكافأة يومية',
  purchase: 'شراء من المتجر',
  coin_purchase: 'شحن عملات',
  gift_sent: 'إرسال هدية',
  gift_received: 'استلام هدية',
  transfer_out: 'تحويل صادر',
  transfer_in: 'تحويل وارد',
  admin_grant: 'إضافة إدارية',
  admin_deduct: 'خصم إداري',
  signup_bonus: 'مكافأة التسجيل'
};

export function normalizeEgyptianPhone(raw) {
  const digits = String(raw ?? '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
    .trim();
  if (!digits) return { valid: false, phone: '', error: 'يجب إدخال رقم هاتف المحوِّل لإتمام العملية' };
  const compact = digits.replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(compact)) {
    return { valid: false, phone: '', error: 'رقم الهاتف يجب أن يحتوي على أرقام مصرية صحيحة فقط' };
  }
  let normalized = compact;
  if (normalized.startsWith('+20')) normalized = `0${normalized.slice(3)}`;
  else if (normalized.startsWith('0020')) normalized = `0${normalized.slice(4)}`;
  else if (normalized.startsWith('20') && normalized.length === 12) normalized = `0${normalized.slice(2)}`;
  if (!/^01[0125]\d{8}$/.test(normalized)) {
    return {
      valid: false,
      phone: normalized,
      error: 'يُقبل فقط رقم موبايل مصري صحيح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015)'
    };
  }
  return { valid: true, phone: normalized, error: '' };
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function renderAvatar(user, sizeClass = '', showStatus = false, isOnline = false) {
  const letter = (user?.display_name || user?.username || '؟').trim().charAt(0).toUpperCase();
  const bg = user?.avatar_color || '#14b8a6';
  const frameClass = user?.cosmetics?.frame?.preview_data?.cssClass || '';
  const avatarUrl = typeof user?.avatar_url === 'string' && user.avatar_url.startsWith('/api/users/')
    ? user.avatar_url
    : '';
  return `
    <div class="avatar ${sizeClass} ${frameClass}" style="background:${escapeHtml(bg)}">
      ${avatarUrl
        ? `<img class="avatar-img" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(user?.display_name || '')}" loading="lazy" decoding="async" />`
        : escapeHtml(letter)}
      ${showStatus ? `<span class="status-dot ${isOnline ? 'online' : ''}"></span>` : ''}
    </div>
  `;
}

export async function compressProfileImage(file, kind = 'avatar') {
  const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  const allowedExt = /\.(jpe?g|png|webp)$/i;
  const mime = String(file?.type || '').toLowerCase();
  if (!file || !(allowedMimes.has(mime) || (!mime && allowedExt.test(file.name || '')))) {
    throw new Error('صيغة الصورة غير مدعومة — استخدم JPG أو PNG أو WebP فقط');
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error('حجم الصورة الأصلي كبير جداً — اختر صورة أصغر من 25 ميجابايت');
  }

  const isAvatar = kind === 'avatar';
  const targetW = isAvatar ? 512 : 1280;
  const targetH = isAvatar ? 512 : 420;
  const maxBytes = isAvatar ? 1024 * 1024 : 2 * 1024 * 1024;

  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('تعذر قراءة الصورة — اختر ملف صورة صالحاً'));
      img.src = objectUrl;
    });

    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) throw new Error('تعذر قراءة أبعاد الصورة');

    // Center-crop to fill target aspect ratio cleanly
    const targetRatio = targetW / targetH;
    const srcRatio = sw / sh;
    let sx = 0;
    let sy = 0;
    let cropW = sw;
    let cropH = sh;
    if (srcRatio > targetRatio) {
      cropW = Math.round(sh * targetRatio);
      sx = Math.round((sw - cropW) / 2);
    } else if (srcRatio < targetRatio) {
      cropH = Math.round(sw / targetRatio);
      sy = Math.round((sh - cropH) / 2);
    }

    const outW = Math.min(targetW, cropW);
    const outH = isAvatar ? Math.min(targetH, cropH) : Math.max(1, Math.round(outW / targetRatio));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#0d1217';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, outW, outH);

    const toBlob = (quality) => new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('تعذر ضغط الصورة'))),
        'image/jpeg',
        quality
      );
    });

    let blob = await toBlob(isAvatar ? 0.84 : 0.82);
    if (blob.size > maxBytes * 0.85) blob = await toBlob(0.68);
    if (blob.size > maxBytes) blob = await toBlob(0.52);
    if (blob.size > maxBytes) {
      throw new Error(`حجم الصورة بعد الضغط لا يزال كبيراً — اختر صورة أصغر`);
    }

    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر تجهيز الصورة للرفع'));
      reader.readAsDataURL(blob);
    });

    return { dataUrl, mime: 'image/jpeg', size: blob.size };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function renderUserName(user, extraClass = '') {
  const nc = user?.cosmetics?.name_color?.preview_data;
  const badge = user?.cosmetics?.badge?.preview_data?.symbol || user?.cosmetics?.badge?.icon || '';
  let style = '';
  let cls = `msg-author ${extraClass}`;
  if (nc?.gradient) {
    cls += ' msg-author-gradient';
    style = `background-image:${escapeHtml(nc.gradient)};`;
  } else if (nc?.color) {
    style = `color:${escapeHtml(nc.color)};`;
  }
  return `<span class="${cls}" style="${style}">${escapeHtml(user?.display_name || user?.username || 'مستخدم')}</span>${badge ? ` <span title="${escapeHtml(user.cosmetics.badge.name)}">${escapeHtml(badge)}</span>` : ''}`;
}

export function renderRoleBadge(role) {
  if (!role || role === 'member') return '';
  return `<span class="badge badge-${escapeHtml(role)}">${ROLE_LABELS[role] || role}</span>`;
}

const REL_DATE_FMT = new Intl.DateTimeFormat('ar-EG', {
  timeZone: SITE_TIME_ZONE,
  year: 'numeric',
  month: 'long',
  day: 'numeric'
});

export function getRelationshipLabel(status, gender = null) {
  const isFemale = gender === 'female';
  if (status === 'engaged') return isFemale ? 'مخطوبة' : 'مخطوب';
  if (status === 'in_relationship') return isFemale ? 'مرتبطة' : 'مرتبط';
  if (status === 'single') return isFemale ? 'عزباء' : 'أعزب';
  return 'غير محدد';
}

export function getRelationshipPhrase(status, gender = null) {
  const isFemale = gender === 'female';
  if (status === 'engaged') return isFemale ? 'مخطوبة لـ' : 'مخطوب لـ';
  if (status === 'in_relationship') return isFemale ? 'مرتبطة بـ' : 'مرتبط بـ';
  return getRelationshipLabel(status, gender);
}

export function formatRelationshipDate(iso) {
  const d = parseIsoDate(iso);
  return d ? REL_DATE_FMT.format(d) : '';
}

export function renderRelationshipCard(user, { clickablePartner = true } = {}) {
  const status = user?.relationship_status || 'none';
  if (status === 'none') return '';
  const gender = user?.gender || null;
  const partner = user?.relationship_partner || null;

  if (status === 'single') {
    return `
      <div class="rel-pill rel-single">
        <span class="rel-pill-icon" aria-hidden="true">✨</span>
        <span>${escapeHtml(getRelationshipLabel('single', gender))}</span>
      </div>
    `;
  }

  const icon = status === 'engaged' ? '💍' : '❤️';
  const variantClass = status === 'engaged' ? 'rel-engaged' : 'rel-in_relationship';

  if (!partner || !partner.id) {
    return `
      <div class="rel-pill ${variantClass}">
        <span class="rel-pill-icon" aria-hidden="true">${icon}</span>
        <span>${escapeHtml(getRelationshipLabel(status, gender))}</span>
      </div>
    `;
  }

  const phrase = getRelationshipPhrase(status, gender);
  const since = formatRelationshipDate(user?.relationship_since);
  const partnerName = partner.display_name || partner.username || 'عضو';
  const selfName = user?.display_name || user?.username || 'عضو';
  const partnerInner = `
    ${renderAvatar(partner, 'avatar-md')}
    <span class="rel-person-name">${escapeHtml(partnerName)}</span>
  `;

  return `
    <div class="rel-card ${variantClass}" aria-label="${escapeHtml(`${phrase} ${partnerName}`)}">
      <div class="rel-bridge">
        <div class="rel-person">
          ${renderAvatar(user, 'avatar-md')}
          <span class="rel-person-name">${escapeHtml(selfName)}</span>
        </div>
        <div class="rel-connector" aria-hidden="true">
          <span class="rel-line"></span>
          <span class="rel-emblem">${icon}</span>
          <span class="rel-line"></span>
        </div>
        ${clickablePartner
          ? `<button type="button" class="rel-person rel-person-btn" data-open-partner="${Number(partner.id)}" title="عرض حساب ${escapeHtml(partnerName)}">${partnerInner}</button>`
          : `<div class="rel-person">${partnerInner}</div>`}
      </div>
      <div class="rel-caption">
        <span class="rel-caption-label">${escapeHtml(phrase)}</span>
        ${clickablePartner
          ? `<button type="button" class="rel-partner-link" data-open-partner="${Number(partner.id)}">${escapeHtml(partnerName)}</button>`
          : `<strong>${escapeHtml(partnerName)}</strong>`}
      </div>
      ${since ? `<div class="rel-since">منذ ${escapeHtml(since)}</div>` : ''}
    </div>
  `;
}

export function toast(message, type = 'info', duration = 3400) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const icon = type === 'success' ? '✅' : type === 'error' ? '⚠️' : type === 'coin' ? '🪙' : '✨';
  el.innerHTML = `<span>${icon}</span><span>${escapeHtml(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateX(-16px)';
    el.style.transition = 'all 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, duration);
}

export function openModal({ title, bodyHtml, footerHtml = '', size = '', onMount = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return null;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${size === 'lg' ? 'modal-lg' : ''}" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="btn-icon" data-close-modal aria-label="إغلاق">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close-modal]')) close();
  });
  root.innerHTML = '';
  root.appendChild(backdrop);
  if (onMount) onMount(backdrop, close);
  return { el: backdrop, close };
}

function isSafeLightboxSrc(src) {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  return s.startsWith('/') || s.startsWith('https://') || s.startsWith('http://') || s.startsWith('blob:');
}

export function openImageLightbox({ src, alt = '', title = '', kind = 'image' } = {}) {
  if (!isSafeLightboxSrc(src)) return null;
  document.querySelectorAll('.image-lightbox').forEach(el => el.remove());

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const overlay = document.createElement('div');
  overlay.className = `image-lightbox image-lightbox-${kind === 'avatar' ? 'avatar' : 'cover'}`;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', title || alt || 'معاينة الصورة');
  overlay.innerHTML = `
    <div class="image-lightbox-bar">
      <span class="image-lightbox-title">${escapeHtml(title || alt)}</span>
      <button type="button" class="image-lightbox-close" data-close-lightbox aria-label="إغلاق" title="إغلاق">
        ${ICONS.close}
      </button>
    </div>
    <div class="image-lightbox-stage" data-close-lightbox>
      <img class="image-lightbox-img" src="${escapeHtml(src)}" alt="${escapeHtml(alt || title)}" decoding="async" />
    </div>
  `;

  let closed = false;
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('button[data-close-lightbox]') || e.target.classList.contains('image-lightbox-stage')) {
      e.stopPropagation();
      close();
    }
  });
  document.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(overlay);
  overlay.querySelector('.image-lightbox-close')?.focus();
  return { el: overlay, close };
}

export function bindImageLightbox(el, options) {
  if (!el || !isSafeLightboxSrc(options?.src)) return;
  const label = options.title || options.alt || 'تكبير الصورة';
  el.classList.add('is-zoomable');
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('title', `اضغط لتكبير ${label}`);
  el.setAttribute('aria-label', `تكبير ${label}`);

  const open = (e) => {
    e.preventDefault();
    e.stopPropagation();
    openImageLightbox(options);
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') open(e);
  });
}

export const ICONS = {
  chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  store: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`,
  themes: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>`,
  wallet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>`,
  admin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  requests: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/><path d="M16 15h2"/></svg>`,
  user: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,
  users: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  coin: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M14.8 9A2.6 2.6 0 0 0 12.2 7.5c-1.5 0-2.7.9-2.7 2.1 0 1.4 1.2 1.9 2.7 2.3 1.5.4 2.7.9 2.7 2.3 0 1.2-1.2 2.1-2.7 2.1a2.6 2.6 0 0 1-2.6-1.5"/><path d="M12 6v12"/></svg>`,
  transfer: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m17 3 4 4-4 4"/><path d="M3 7h18"/><path d="m7 21-4-4 4-4"/><path d="M21 17H3"/></svg>`,
  megaphone: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>`,
  calendar: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  clock: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
  send: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" style="transform:scaleX(-1);"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  logout: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
  menu: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>`,
  search: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>`,
  chevronDown: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  reply: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
  edit: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  pin: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z"/></svg>`,
  flag: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>`,
  trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
  smile: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,
  gift: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>`,
  bell: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  friends: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  userPlus: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>`,
  userCheck: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/></svg>`,
  userMinus: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="23" y1="11" x2="17" y2="11"/></svg>`,
  plus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  close: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
};
