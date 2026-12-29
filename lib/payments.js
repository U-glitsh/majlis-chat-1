const EGYPT_MOBILE_REGEX = /^01[0125]\d{8}$/;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024; // 2 MB decoded binary
const MIN_SCREENSHOT_BYTES = 100;

const ALLOWED_PAYMENT_METHODS = {
  vodafone_cash: {
    id: 'vodafone_cash',
    label: 'فودافون كاش',
    short_label: 'Vodafone Cash',
    color: '#e60000',
    setting_key: 'vodafone_cash_number',
    default_number: '01033757279',
    icon: '📱'
  },
  orange_cash: {
    id: 'orange_cash',
    label: 'أورنج كاش',
    short_label: 'Orange Cash',
    color: '#ff7900',
    setting_key: 'orange_cash_number',
    default_number: '01210307569',
    icon: '🧡'
  }
};

function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

/**
 * Normalizes and validates an Egyptian mobile number (11 digits: 010/011/012/015).
 * Accepts optional spaces, dashes, or +20 / 0020 country code prefix.
 * Rejects any non-Egyptian prefix, wrong length, or empty value.
 */
function validateEgyptianPhone(raw) {
  const original = normalizeDigits(raw).trim();
  if (!original) {
    return { valid: false, error: 'يجب إدخال رقم هاتف المحوِّل لإتمام العملية' };
  }

  // Strip common formatting separators only; reject letters or unexpected symbols
  const compact = original.replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(compact)) {
    return { valid: false, error: 'رقم الهاتف يجب أن يحتوي على أرقام مصرية صحيحة فقط' };
  }

  let normalized = compact;
  if (normalized.startsWith('+20')) {
    normalized = `0${normalized.slice(3)}`;
  } else if (normalized.startsWith('0020')) {
    normalized = `0${normalized.slice(4)}`;
  } else if (normalized.startsWith('20') && normalized.length === 12) {
    normalized = `0${normalized.slice(2)}`;
  }

  if (!EGYPT_MOBILE_REGEX.test(normalized)) {
    return {
      valid: false,
      error: 'رقم هاتف غير صالح — يُقبل فقط أرقام الموبايل المصرية (11 رقم تبدأ بـ 010 أو 011 أو 012 أو 015)'
    };
  }

  return { valid: true, phone: normalized };
}

function detectImageMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function validateImageDataUrl(raw, {
  maxBytes = MAX_SCREENSHOT_BYTES,
  minBytes = MIN_SCREENSHOT_BYTES,
  label = 'الصورة'
} = {}) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: `يجب اختيار ${label} صالحة لإتمام العملية` };
  }

  const trimmed = raw.trim();
  const match = trimmed.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return {
      valid: false,
      error: `صيغة ${label} غير مدعومة — ارفع صورة بصيغة JPG أو PNG أو WebP فقط`
    };
  }

  const declaredMime = match[1];
  const base64Payload = match[2].replace(/\s+/g, '');
  if (!base64Payload) {
    return { valid: false, error: `ملف ${label} فارغ أو غير صالح` };
  }

  const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  const estimatedBytes = Math.floor((base64Payload.length * 3) / 4);
  if (estimatedBytes > maxBytes + 4096) {
    return { valid: false, error: `حجم ${label} كبير جداً — الحد الأقصى ${maxMb} ميجابايت` };
  }

  const buffer = Buffer.from(base64Payload, 'base64');
  if (buffer.length < minBytes) {
    return { valid: false, error: `${label} صغيرة جداً أو غير صالحة` };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, error: `حجم ${label} كبير جداً — الحد الأقصى ${maxMb} ميجابايت` };
  }

  const actualMime = detectImageMime(buffer);
  if (!actualMime || actualMime !== declaredMime) {
    return { valid: false, error: 'محتوى الملف لا يطابق صورة صالحة (JPG / PNG / WebP)' };
  }

  return {
    valid: true,
    mime: actualMime,
    size: buffer.length,
    dataUrl: `data:${actualMime};base64,${buffer.toString('base64')}`,
    buffer
  };
}

/**
 * Validates a base64 image data URL for transfer screenshots.
 * Verifies allowed MIME type, base64 structure, decoded size bounds, and magic bytes.
 */
function validateScreenshotDataUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: 'يجب رفع صورة (اسكرين شوت) لإيصال التحويل لإتمام العملية' };
  }
  return validateImageDataUrl(raw, {
    maxBytes: MAX_SCREENSHOT_BYTES,
    minBytes: MIN_SCREENSHOT_BYTES,
    label: 'صورة الاسكرين شوت'
  });
}

function getWalletMethods(settings = {}) {
  return Object.values(ALLOWED_PAYMENT_METHODS).map(m => {
    const rawNum = settings[m.setting_key];
    const check = validateEgyptianPhone(rawNum || m.default_number);
    return {
      id: m.id,
      label: m.label,
      short_label: m.short_label,
      color: m.color,
      icon: m.icon,
      number: check.valid ? check.phone : m.default_number
    };
  });
}

function getPaymentMethodLabel(methodId) {
  return ALLOWED_PAYMENT_METHODS[methodId]?.label || methodId;
}

function formatCoinPackage(row) {
  if (!row) return null;
  const coins = Number(row.coins) || 0;
  const bonusCoins = Number(row.bonus_coins) || 0;
  return {
    id: Number(row.id),
    name: row.name,
    coins,
    bonus_coins: bonusCoins,
    total_coins: coins + bonusCoins,
    price_egp: Number(row.price_egp) || 0,
    badge: row.badge || '',
    is_active: Boolean(row.is_active),
    sort_order: Number(row.sort_order) || 0,
    created_at: row.created_at
  };
}

function decodeDataUrlToBuffer(dataUrl, fallbackMime = 'image/jpeg') {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  const mime = detectImageMime(buffer) || match[1] || fallbackMime;
  return { buffer, mime };
}

module.exports = {
  EGYPT_MOBILE_REGEX,
  MAX_SCREENSHOT_BYTES,
  ALLOWED_PAYMENT_METHODS,
  normalizeDigits,
  validateEgyptianPhone,
  detectImageMime,
  validateImageDataUrl,
  validateScreenshotDataUrl,
  getWalletMethods,
  getPaymentMethodLabel,
  formatCoinPackage,
  decodeDataUrlToBuffer
};
