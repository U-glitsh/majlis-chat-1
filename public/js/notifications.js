import { state } from './state.js';

const ENABLED_KEY = 'majlis_notifications_enabled';
const DISMISSED_KEY = 'majlis_notif_banner_dismissed';
const DEFAULT_ICON = '/assets/logo.jpg';
const MAX_DEDUPE_IDS = 120;

let swRegistration = null;
let swMessageBound = false;
let navigateHandler = null;
const notifiedKeys = new Set();

function recordDedupeKey(key) {
  if (!key) return true;
  if (notifiedKeys.has(key)) return false;
  notifiedKeys.add(key);
  if (notifiedKeys.size > MAX_DEDUPE_IDS) {
    const oldest = notifiedKeys.values().next().value;
    notifiedKeys.delete(oldest);
  }
  return true;
}

export function isNotificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export function isNotificationsEnabled() {
  if (!isNotificationsSupported()) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    return localStorage.getItem(ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setNotificationsEnabled(enabled) {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0');
  } catch {}
}

export function isNotificationBannerDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissNotificationBanner() {
  try {
    localStorage.setItem(DISMISSED_KEY, '1');
  } catch {}
}

async function ensureServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (swRegistration) return swRegistration;
  try {
    swRegistration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return swRegistration;
  } catch {
    return null;
  }
}

export function initNotifications(onNavigate = null) {
  if (typeof onNavigate === 'function') {
    navigateHandler = onNavigate;
  }
  if (!isNotificationsSupported()) return;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && !swMessageBound) {
    swMessageBound = true;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const payload = event.data;
      if (payload?.type === 'notification:click' && typeof navigateHandler === 'function') {
        navigateHandler(payload.data || {});
      }
    });
  }

  if (Notification.permission === 'granted') {
    ensureServiceWorker();
  }
}

function truncateText(text, maxLen = 180) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'رسالة جديدة';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function resolveNotificationIcon(avatarUrl) {
  if (typeof avatarUrl === 'string' && avatarUrl.startsWith('/api/users/')) {
    return avatarUrl;
  }
  return DEFAULT_ICON;
}

function isUserActivelyViewingChat(scope, roomId, threadId) {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState !== 'visible') return false;
  if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
  if (state.activeView !== 'chat' || !state.currentChat) return false;
  if (scope === 'private' && threadId) {
    return state.currentChat.kind === 'dm' && Number(state.currentChat.id) === Number(threadId);
  }
  if (scope === 'public' && roomId) {
    return state.currentChat.kind === 'room' && Number(state.currentChat.id) === Number(roomId);
  }
  return false;
}

async function displayOsNotification({ title, body, icon, tag, data }) {
  const options = {
    body,
    icon: icon || DEFAULT_ICON,
    badge: DEFAULT_ICON,
    tag: tag || undefined,
    renotify: Boolean(tag),
    dir: 'rtl',
    lang: 'ar',
    data: data || {}
  };

  try {
    const reg = swRegistration || await ensureServiceWorker();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, options);
      return true;
    }
  } catch {
    // Fallback to Window Notification API below
  }

  try {
    const notif = new Notification(title, options);
    notif.onclick = () => {
      try { window.focus(); } catch {}
      notif.close();
      if (typeof navigateHandler === 'function') {
        navigateHandler(data || {});
      }
    };
    return true;
  } catch {
    return false;
  }
}

export async function requestNotificationPermission() {
  if (!isNotificationsSupported()) return 'unsupported';
  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  if (permission === 'granted') {
    setNotificationsEnabled(true);
    try { localStorage.removeItem(DISMISSED_KEY); } catch {}
    await ensureServiceWorker();
    await sendTestNotification();
  }
  return permission;
}

export async function sendTestNotification() {
  if (!isNotificationsEnabled()) return false;
  const siteName = state.settings?.site_name || 'مجلس';
  return displayOsNotification({
    title: `رسالة نظام • عام`,
    body: `تم تفعيل إشعارات ${siteName} بنجاح — ستصلك الرسائل الخاصة والعامة ورسائل النظام فوراً.`,
    icon: DEFAULT_ICON,
    tag: 'majlis-test',
    data: { scope: 'system' }
  });
}

/**
 * Formats and displays a WhatsApp-style browser notification containing:
 * - Scope: `خاص` (private) or `عام` (public)
 * - Sender category / name: `رسالة نظام` or user display name & @username
 * - Message content preview
 */
export async function notifyChatMessage({
  scope = 'public', // 'private' | 'public'
  senderKind = 'user', // 'system' | 'user'
  senderName = '',
  senderUsername = '',
  content = '',
  type = 'text',
  roomId = null,
  roomName = '',
  threadId = null,
  avatarUrl = null,
  messageId = null,
  force = false
} = {}) {
  if (!isNotificationsEnabled()) return false;

  const dedupeKey = messageId
    ? `${scope}:${senderKind}:${messageId}`
    : `${scope}:${senderKind}:${roomId || threadId || 'global'}:${senderUsername || senderName}:${content.slice(0, 40)}`;
  if (!recordDedupeKey(dedupeKey)) return false;

  if (!force && isUserActivelyViewingChat(scope, roomId, threadId)) {
    return false;
  }

  const scopeLabel = scope === 'private' ? 'خاص' : 'عام';
  const isSystem = senderKind === 'system' || type === 'system';
  const cleanName = String(senderName || '').trim();
  const cleanUsername = String(senderUsername || '').trim().replace(/^@/, '');

  let title = '';
  let body = '';
  const msgPreview = truncateText(
    type === 'gift' ? (content || 'أرسل لك هدية 🎁')
      : type === 'tip' ? (content || 'أرسل تحويلاً 💸')
        : content
  );

  if (isSystem) {
    title = `رسالة نظام • ${scopeLabel}`;
    body = cleanName && cleanName !== 'النظام'
      ? `${cleanName}: ${msgPreview}`
      : msgPreview;
  } else {
    const userLabel = cleanName
      ? (cleanUsername ? `${cleanName} (@${cleanUsername})` : cleanName)
      : (cleanUsername ? `@${cleanUsername}` : 'مستخدم');
    title = `${scopeLabel} • ${userLabel}`;
    body = scope === 'public' && roomName
      ? `${roomName}: ${msgPreview}`
      : msgPreview;
  }

  const tag = scope === 'private' && threadId
    ? `majlis-dm-${Number(threadId)}`
    : scope === 'public' && roomId
      ? `majlis-room-${Number(roomId)}`
      : isSystem
        ? `majlis-sys-${scope}`
        : 'majlis-general';

  return displayOsNotification({
    title,
    body,
    icon: isSystem ? DEFAULT_ICON : resolveNotificationIcon(avatarUrl),
    tag,
    data: {
      scope,
      roomId: roomId ? Number(roomId) : null,
      threadId: threadId ? Number(threadId) : null,
      url: '/'
    }
  });
}
