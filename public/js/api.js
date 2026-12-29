const TOKEN_KEY = 'majlis_token';
const DEVICE_KEY = 'majlis_device_id';
const DEVICE_FP_KEY = 'majlis_device_fp';

let cachedFingerprint = '';
let fingerprintPromise = null;

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY) || '';
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        id = crypto.randomUUID().replace(/-/g, '');
      } else {
        id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 10)}`;
      }
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

function fallbackHashHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const p3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const p4 = ((h1 + h2) >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}${p3}${p4}`;
}

function collectCanvasSignal() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 36;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.textBaseline = 'top';
    ctx.font = '14px Arial, sans-serif';
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(0, 0, 180, 36);
    ctx.fillStyle = '#0f172a';
    ctx.fillText('MajlisFP#2026', 6, 8);
    ctx.strokeStyle = '#e6b44c';
    ctx.beginPath();
    ctx.arc(140, 18, 12, 0, Math.PI * 2);
    ctx.stroke();
    return canvas.toDataURL();
  } catch {
    return '';
  }
}

function collectWebglSignal() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return String(gl.getParameter(gl.RENDERER) || '');
    const vendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '';
    const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
    return `${vendor}|${renderer}`;
  } catch {
    return '';
  }
}

export function getDeviceFingerprintSync() {
  if (cachedFingerprint) return cachedFingerprint;
  try {
    const stored = localStorage.getItem(DEVICE_FP_KEY) || '';
    if (/^fp_[a-f0-9]{16,64}$/i.test(stored)) return stored.toLowerCase();
  } catch {}
  return '';
}

export async function getDeviceFingerprint() {
  if (cachedFingerprint) return cachedFingerprint;
  if (fingerprintPromise) return fingerprintPromise;

  fingerprintPromise = (async () => {
    try {
      const tz = (() => {
        try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
      })();
      const parts = [
        navigator.platform || '',
        navigator.language || '',
        (navigator.languages || []).slice(0, 4).join(','),
        String(navigator.hardwareConcurrency || ''),
        String(navigator.deviceMemory || ''),
        String(navigator.maxTouchPoints || ''),
        `${screen.width || 0}x${screen.height || 0}x${screen.colorDepth || 0}`,
        `${screen.availWidth || 0}x${screen.availHeight || 0}`,
        String(window.devicePixelRatio || 1),
        tz,
        collectWebglSignal(),
        collectCanvasSignal()
      ];
      const raw = parts.join('||');
      let hex = '';
      if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
        hex = Array.from(new Uint8Array(buf))
          .slice(0, 16)
          .map(b => b.toString(16).padStart(2, '0'))
          .join('');
      } else {
        hex = fallbackHashHex(raw);
      }
      cachedFingerprint = `fp_${hex}`;
      try { localStorage.setItem(DEVICE_FP_KEY, cachedFingerprint); } catch {}
      return cachedFingerprint;
    } catch {
      return getDeviceFingerprintSync();
    }
  })();

  return fingerprintPromise;
}

export async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const deviceId = getDeviceId();
  if (deviceId) headers['X-Device-Id'] = deviceId;
  const deviceFp = await getDeviceFingerprint();
  if (deviceFp) headers['X-Device-Fp'] = deviceFp;

  const res = await fetch(`/api${path}`, {
    cache: 'no-store',
    ...options,
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  let data = {};
  try { data = await res.json(); } catch {}

  if (!res.ok) {
    if (res.status === 403 && data?.code === 'DEVICE_BANNED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('majlis:device-banned', { detail: data }));
    }
    const err = new Error(data.error || `حدث خطأ (${res.status})`);
    err.status = res.status;
    err.code = data.code || '';
    throw err;
  }
  return data;
}

export async function apiBlobUrl(url) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'include'
  });
  if (!res.ok) {
    let msg = `تعذر تحميل الصورة (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.error) msg = errData.error;
    } catch {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
