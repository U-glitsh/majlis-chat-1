import { api, apiBlobUrl } from '../api.js';
import { state, triggerRender, setLocalCoins, applyLocalItemState } from '../state.js';
import { applyActiveUserTheme, startThemePreview } from '../theme.js';
import {
  escapeHtml,
  formatNumber,
  formatDateTime,
  formatBytes,
  normalizeEgyptianPhone,
  CATEGORY_LABELS,
  RARITY_LABELS,
  renderAvatar,
  toast,
  openModal
} from '../ui.js';
import { openGiftModal } from './chat.js';

const CATEGORIES = ['all', 'buy_coins', 'theme', 'frame', 'badge', 'bubble', 'name_color', 'gift', 'owned'];

const CATEGORY_TAB_LABELS = {
  ...CATEGORY_LABELS,
  buy_coins: '💳 شراء عملات',
  owned: 'مقتنياتي'
};

let storeLoaded = false;
let coinPackagesCache = null;

export function resetStoreCache() {
  storeLoaded = false;
  coinPackagesCache = null;
}

const STATUS_META = {
  pending: { label: 'قيد المراجعة', cls: 'badge-warning' },
  approved: { label: 'تم الاعتماد ✓', cls: 'badge-success' },
  rejected: { label: 'مرفوض', cls: 'badge-danger' }
};

function renderItemPreview(item) {
  const pd = item.preview_data || {};
  if (item.category === 'theme') {
    const sw = pd.swatches || ['#121820', '#171f29', '#14b8a6', '#e6b44c'];
    return `
      <div class="theme-card-mini-ui" style="background:${escapeHtml(sw[0])};">
        <div class="theme-mini-rail" style="background:${escapeHtml(sw[1])};"></div>
        <div class="theme-mini-body">
          <div class="theme-mini-bar" style="background:${escapeHtml(sw[2])};"></div>
          <div class="theme-mini-pills">
            <div class="theme-mini-pill" style="background:${escapeHtml(sw[1])};"></div>
            <div class="theme-mini-pill" style="background:${escapeHtml(sw[3])};"></div>
          </div>
        </div>
      </div>
    `;
  }
  if (item.category === 'frame') {
    return renderAvatar({ display_name: state.user?.display_name || 'م', avatar_color: state.user?.avatar_color, cosmetics: { frame: item } }, 'avatar-lg');
  }
  if (item.category === 'bubble') {
    return `<div class="msg-bubble ${escapeHtml(pd.cssClass || '')}" style="font-size:0.84rem;padding:8px 14px;">أهلاً بك في مجلس ✨</div>`;
  }
  if (item.category === 'name_color') {
    const style = pd.gradient
      ? `background-image:${escapeHtml(pd.gradient)};-webkit-background-clip:text;background-clip:text;color:transparent;`
      : `color:${escapeHtml(pd.color || 'inherit')};`;
    return `<strong style="font-size:1.15rem;${style}">${escapeHtml(state.user?.display_name || 'اسمك المميز')}</strong>`;
  }
  return `<span class="big-icon">${escapeHtml(item.icon || '✨')}</span>`;
}

export async function openScreenshotModal(url, title = 'صورة إيصال التحويل') {
  let objectUrl = null;
  const modal = openModal({
    title,
    size: 'lg',
    bodyHtml: `<div class="screenshot-modal-body"><p style="color:var(--text-muted);">جاري تحميل الإيصال…</p></div>`,
    footerHtml: `<button type="button" class="btn btn-secondary" data-close-modal>إغلاق</button>`
  });
  if (!modal) return;

  const cleanup = () => {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  };
  modal.el.addEventListener('click', (e) => {
    if (e.target === modal.el || e.target.closest('[data-close-modal]')) cleanup();
  });

  try {
    objectUrl = await apiBlobUrl(url);
    const bodyEl = modal.el.querySelector('.screenshot-modal-body');
    if (bodyEl) {
      bodyEl.innerHTML = `<img src="${objectUrl}" alt="إيصال التحويل" class="screenshot-modal-img" />`;
    }
  } catch (err) {
    const bodyEl = modal.el.querySelector('.screenshot-modal-body');
    if (bodyEl) {
      bodyEl.innerHTML = `<div class="auth-error">${escapeHtml(err.message)}</div>`;
    }
  }
}

const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024;
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر تجهيز بيانات الصورة'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlobAsync(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('تعذر ضغط الصورة'));
      }, mime, quality);
    } else {
      try {
        const dataUrl = canvas.toDataURL(mime, quality);
        const [head, b64] = dataUrl.split(',');
        const bin = atob(b64 || '');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const outMime = (head.match(/data:([^;]+);/) || [])[1] || mime;
        resolve(new Blob([bytes], { type: outMime }));
      } catch (err) {
        reject(err);
      }
    }
  });
}

function loadImageSource(file) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('استغرق فتح الصورة وقتاً طويلاً — جرّب صورة أصغر'));
      }
    }, 15000);

    const finish = (ok, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) resolve(val);
      else reject(val);
    };

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      finish(true, {
        source: img,
        width: srcW,
        height: srcH,
        cleanup: () => {
          URL.revokeObjectURL(objectUrl);
          img.src = '';
        }
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      finish(false, new Error('تعذر فتح الصورة — تأكد أن الملف صورة صالحة'));
    };
    img.src = objectUrl;
  });
}

async function decodeScaledImage(file, maxDim) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try { bitmap.close(); } catch {}
        }
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }
  return loadImageSource(file);
}

async function compressImageFile(file) {
  const mime = String(file.type || '').toLowerCase();
  const isAllowed = ALLOWED_IMAGE_MIMES.has(mime) || (!mime && ALLOWED_IMAGE_EXT.test(file.name || ''));
  if (!isAllowed) {
    throw new Error('صيغة الصورة غير مدعومة — استخدم JPG أو PNG أو WebP فقط');
  }
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('حجم الصورة الأصلي كبير جداً — اختر صورة أصغر من 25 ميجابايت');
  }

  // Yield one frame so the loading indicator paints immediately on mobile
  await new Promise(r => requestAnimationFrame(() => r()));

  const maxDim = 1080;
  const decoded = await decodeScaledImage(file, maxDim);
  const canvas = document.createElement('canvas');

  try {
    let { width, height } = decoded;
    if (!width || !height) {
      throw new Error('تعذر قراءة أبعاد الصورة');
    }
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);
  } finally {
    decoded.cleanup();
  }

  try {
    const outMime = 'image/jpeg';
    let blob = await canvasToBlobAsync(canvas, outMime, 0.78);
    if (blob.size > 900 * 1024) {
      blob = await canvasToBlobAsync(canvas, outMime, 0.62);
    }
    if (blob.size > 1.8 * 1024 * 1024) {
      blob = await canvasToBlobAsync(canvas, outMime, 0.48);
    }
    if (blob.size > 2 * 1024 * 1024) {
      throw new Error('حجم الصورة لا يزال أكبر من 2 ميجابايت — جرّب صورة أصغر');
    }

    const dataUrl = await blobToDataUrl(blob);
    const previewUrl = URL.createObjectURL(blob);
    return {
      blob,
      dataUrl,
      previewUrl,
      mime: blob.type || outMime,
      size: blob.size,
      name: file.name || 'receipt.jpg'
    };
  } finally {
    // Release GPU/RAM backing store immediately on mobile devices
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function renderCoinPurchasePanel(slot, onBackToStore) {
  let data = coinPackagesCache;
  if (!data) {
    slot.innerHTML = `<div class="surface-card"><p style="color:var(--text-muted);margin:0;">جاري تحميل باقات العملات وبيانات المحافظ…</p></div>`;
    try {
      data = await api('/store/coin-packages');
      coinPackagesCache = data;
    } catch (err) {
      slot.innerHTML = `<div class="auth-error">${escapeHtml(err.message)}</div>`;
      return;
    }
  } else {
    api('/store/coin-packages').then(fresh => {
      if (fresh) coinPackagesCache = fresh;
    }).catch(() => {});
  }

  const wallets = data.wallets || [];
  const packages = data.packages || [];
  const myRequests = data.my_requests || [];
  const enabled = Boolean(data.enabled);

  let selectedPackageId = packages[1]?.id || packages[0]?.id || null;
  let selectedWalletId = wallets[0]?.id || 'vodafone_cash';
  let senderPhoneValue = '';
  let notesValue = '';
  let screenshot = null; // { blob, dataUrl, previewUrl, mime, size, name }
  let processingShot = false;
  let submitting = false;

  function clearScreenshot() {
    if (screenshot?.previewUrl) {
      try { URL.revokeObjectURL(screenshot.previewUrl); } catch {}
    }
    screenshot = null;
  }

  function renderShotAreaHtml() {
    if (processingShot) {
      return `
        <div class="cp-shot-loading" role="status">
          <span class="cp-shot-spinner" aria-hidden="true"></span>
          <div>
            <strong>جاري تجهيز وضغط الصورة…</strong>
            <span>يرجى الانتظار لحظة</span>
          </div>
        </div>
      `;
    }
    if (screenshot) {
      return `
        <div class="cp-shot-preview">
          <img src="${screenshot.previewUrl}" alt="معاينة الاسكرين شوت" decoding="async" />
          <div class="cp-shot-meta">
            <strong>${escapeHtml(screenshot.name || 'إيصال التحويل')}</strong>
            <span>${formatBytes(screenshot.size)} • جاهز للإرسال ✓</span>
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <label for="cp-screenshot-input" class="btn btn-secondary btn-sm" style="cursor:pointer;">تغيير الصورة</label>
              <button type="button" class="btn btn-danger btn-sm" id="cp-remove-shot">إزالة</button>
            </div>
          </div>
        </div>
      `;
    }
    return `
      <label for="cp-screenshot-input" class="cp-dropzone" id="cp-dropzone">
        <span class="cp-dropzone-icon">📸</span>
        <strong>اضغط لاختيار صورة إيصال التحويل (اسكرين شوت)</strong>
        <span>JPG أو PNG أو WebP • يتم ضغط الصورة تلقائياً قبل الإرسال (الحد الأقصى 2 MB)</span>
      </label>
    `;
  }

  function updateSubmitState() {
    const submitBtn = slot.querySelector('#cp-submit-btn');
    const phoneErrEl = slot.querySelector('#cp-phone-error');
    const checklistEl = slot.querySelector('#cp-checklist');
    const phoneInput = slot.querySelector('#cp-sender-phone');

    const phoneCheck = normalizeEgyptianPhone(senderPhoneValue);
    const hasPkg = Boolean(packages.find(p => p.id === selectedPackageId));
    const hasWallet = Boolean(wallets.find(w => w.id === selectedWalletId));
    const hasShot = Boolean(screenshot && screenshot.dataUrl);

    if (phoneInput && senderPhoneValue.trim().length > 0) {
      phoneInput.classList.toggle('input-invalid', !phoneCheck.valid);
      phoneInput.classList.toggle('input-valid', phoneCheck.valid);
    } else if (phoneInput) {
      phoneInput.classList.remove('input-invalid', 'input-valid');
    }

    if (phoneErrEl) {
      phoneErrEl.textContent = senderPhoneValue.trim().length > 0 && !phoneCheck.valid ? phoneCheck.error : '';
    }

    const ready = enabled && hasPkg && hasWallet && phoneCheck.valid && hasShot && !processingShot && !submitting;
    if (submitBtn) {
      submitBtn.disabled = !ready;
      submitBtn.textContent = submitting
        ? 'جاري إرسال الطلب…'
        : processingShot
          ? 'جاري تجهيز الصورة…'
          : 'إرسال طلب شراء العملات للمراجعة';
    }
    if (checklistEl) {
      checklistEl.innerHTML = `
        <span class="cp-check-item ${hasPkg ? 'ok' : ''}">${hasPkg ? '✓' : '○'} اختيار باقة</span>
        <span class="cp-check-item ${hasWallet ? 'ok' : ''}">${hasWallet ? '✓' : '○'} اختيار محفظة التحويل</span>
        <span class="cp-check-item ${phoneCheck.valid ? 'ok' : ''}">${phoneCheck.valid ? '✓' : '○'} رقم مصري صحيح</span>
        <span class="cp-check-item ${hasShot ? 'ok' : ''}">${hasShot ? '✓' : '○'} اسكرين شوت التحويل</span>
      `;
    }
  }

  function drawPanel() {
    const activePkg = packages.find(p => p.id === selectedPackageId) || null;
    const activeWallet = wallets.find(w => w.id === selectedWalletId) || wallets[0] || null;

    if (!enabled) {
      slot.innerHTML = `
        <div class="surface-card" style="text-align:center;padding:36px 20px;">
          <div style="font-size:2.4rem;margin-bottom:8px;">⏸️</div>
          <h3 style="justify-content:center;margin-bottom:8px;">شراء العملات متوقف مؤقتاً</h3>
          <p style="color:var(--text-secondary);margin:0 0 16px;">تقوم الإدارة حالياً بصيانة نظام الشحن. يمكنك العودة لاحقاً أو جمع العملات المجانية من المحفظة والدردشة.</p>
          <button type="button" class="btn btn-secondary btn-sm" id="cp-back-store">العودة لعناصر المتجر</button>
        </div>
      `;
      slot.querySelector('#cp-back-store')?.addEventListener('click', onBackToStore);
      return;
    }

    slot.innerHTML = `
      <div class="cp-layout">
        <div class="surface-card cp-main-card">
          <div class="cp-section-head">
            <h3>💳 شراء عملات عبر المحافظ الإلكترونية المصرية</h3>
            <p>حوّل قيمة الباقة إلى إحدى محافظنا الرسمية، ثم أدخل رقم هاتفك المصري المحوِّل وارفع اسكرين شوت التحويل ليتم اعتماد الطلب وإضافة العملات لحسابك.</p>
          </div>

          <!-- Step 1: Packages -->
          <div class="cp-step">
            <div class="cp-step-title"><span class="cp-step-num">1</span> اختر باقة العملات</div>
            <div class="cp-packages-grid">
              ${packages.map(pkg => `
                <button type="button" class="cp-pkg-card ${pkg.id === selectedPackageId ? 'selected' : ''}" data-cp-pkg="${pkg.id}">
                  ${pkg.badge ? `<span class="cp-pkg-badge">${escapeHtml(pkg.badge)}</span>` : ''}
                  <div class="cp-pkg-coins">🪙 ${formatNumber(pkg.total_coins)}</div>
                  <div class="cp-pkg-name">${escapeHtml(pkg.name)}</div>
                  ${pkg.bonus_coins > 0 ? `<div class="cp-pkg-bonus">+${formatNumber(pkg.bonus_coins)} عملة هدية</div>` : ''}
                  <div class="cp-pkg-price">${formatNumber(pkg.price_egp)} ج.م</div>
                </button>
              `).join('') || `<p style="color:var(--text-muted);">لا توجد باقات متاحة حالياً.</p>`}
            </div>
          </div>

          <!-- Step 2: Wallets -->
          <div class="cp-step">
            <div class="cp-step-title"><span class="cp-step-num">2</span> اختر محفظة التحويل وحوّل المبلغ</div>
            <div class="cp-wallets-grid">
              ${wallets.map(w => `
                <div class="cp-wallet-card ${w.id === selectedWalletId ? 'selected' : ''}" data-cp-wallet="${escapeHtml(w.id)}" style="--wallet-accent:${escapeHtml(w.color)};" role="button" tabindex="0">
                  <div class="cp-wallet-head">
                    <span class="cp-wallet-dot"></span>
                    <strong>${escapeHtml(w.label)}</strong>
                    <span class="cp-wallet-tag">${escapeHtml(w.short_label)}</span>
                  </div>
                  <div class="cp-wallet-number-row">
                    <span class="cp-wallet-number" dir="ltr">${escapeHtml(w.number)}</span>
                    <button type="button" class="btn btn-secondary btn-sm cp-copy-btn" data-copy-num="${escapeHtml(w.number)}" data-copy-label="${escapeHtml(w.label)}">نسخ</button>
                  </div>
                </div>
              `).join('')}
            </div>
            ${activePkg && activeWallet ? `
              <div class="cp-transfer-hint">
                حوّل مبلغ <strong>${formatNumber(activePkg.price_egp)} ج.م</strong> إلى رقم
                <strong>${escapeHtml(activeWallet.label)}</strong>
                (<span dir="ltr" class="cp-mono">${escapeHtml(activeWallet.number)}</span>)
                ثم أكمل البيانات بالأسفل 👇
              </div>
            ` : ''}
          </div>

          <!-- Step 3: Form -->
          <form id="cp-form" class="cp-step" novalidate>
            <div class="cp-step-title"><span class="cp-step-num">3</span> بيانات التحويل وإيصال الاسكرين شوت</div>

            <div class="field">
              <label for="cp-sender-phone">رقم الهاتف المصري الذي تم التحويل منه <span class="cp-required">*</span></label>
              <input
                id="cp-sender-phone"
                name="sender_phone"
                type="tel"
                inputmode="tel"
                dir="ltr"
                maxlength="16"
                class="input cp-phone-input"
                placeholder="010xxxxxxxx / 011 / 012 / 015"
                value="${escapeHtml(senderPhoneValue)}"
                autocomplete="tel"
                required
              />
              <small class="cp-field-help">يُقبل فقط رقم موبايل مصري (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015) — لن تتم العملية بدونه.</small>
              <small id="cp-phone-error" class="cp-field-error" role="alert"></small>
            </div>

            <div class="field">
              <label for="cp-screenshot-input">اسكرين شوت لعملية التحويل <span class="cp-required">*</span></label>
              <input
                id="cp-screenshot-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                class="sr-only"
              />
              <div id="cp-shot-area">${renderShotAreaHtml()}</div>
              <small id="cp-shot-error" class="cp-field-error" role="alert"></small>
            </div>

            <div class="field">
              <label for="cp-notes">ملاحظة إضافية (اختياري)</label>
              <input
                id="cp-notes"
                name="notes"
                type="text"
                maxlength="240"
                class="input"
                placeholder="مثال: رقم العملية المرجعي أو وقت التحويل"
                value="${escapeHtml(notesValue)}"
              />
            </div>

            <div class="cp-checklist" id="cp-checklist"></div>

            <div class="cp-submit-row">
              <button type="submit" class="btn btn-coin cp-submit-btn" id="cp-submit-btn" disabled>
                إرسال طلب شراء العملات للمراجعة
              </button>
              <span class="cp-summary-pill">
                ${activePkg ? `${formatNumber(activePkg.total_coins)} عملة • ${formatNumber(activePkg.price_egp)} ج.م` : 'اختر باقة'}
              </span>
            </div>
          </form>
        </div>

        <!-- My Requests Sidebar / History -->
        <aside class="surface-card cp-history-card">
          <h3>🧾 طلبات الشراء السابقة (${myRequests.length})</h3>
          <div class="cp-req-list">
            ${myRequests.map(r => {
              const st = STATUS_META[r.status] || { label: r.status, cls: 'badge-member' };
              return `
                <div class="cp-req-item">
                  <div class="cp-req-top">
                    <strong>🪙 ${formatNumber(r.coins_amount)} عملة</strong>
                    <span class="badge ${st.cls}">${st.label}</span>
                  </div>
                  <div class="cp-req-meta">
                    <span>${escapeHtml(r.package_name)} • <strong>${formatNumber(r.price_egp)} ج.م</strong></span>
                    <span>${escapeHtml(r.payment_method_label)} • من <span dir="ltr" class="cp-mono">${escapeHtml(r.sender_phone)}</span></span>
                    <span>${formatDateTime(r.created_at)}</span>
                  </div>
                  ${r.review_note ? `<div class="cp-req-note">ملاحظة الإدارة: ${escapeHtml(r.review_note)}</div>` : ''}
                  <button type="button" class="btn btn-ghost btn-sm" data-view-shot="${escapeHtml(r.screenshot_url)}" data-shot-title="إيصال طلب #${r.id}" style="align-self:flex-start;padding-inline:8px;">
                    🖼️ عرض الاسكرين شوت
                  </button>
                </div>
              `;
            }).join('') || `
              <div class="empty-state" style="padding:28px 12px;">
                <div class="empty-icon">🧾</div>
                <h4 style="margin:0 0 4px;">لا توجد طلبات بعد</h4>
                <p style="margin:0;font-size:0.82rem;color:var(--text-muted);">عند إرسال أول طلب شحن سيظهر هنا مع حالته.</p>
              </div>
            `}
          </div>
        </aside>
      </div>
    `;

    slot.querySelectorAll('[data-cp-pkg]').forEach(btn => {
      btn.onclick = () => {
        selectedPackageId = Number(btn.dataset.cpPkg);
        drawPanel();
      };
    });

    slot.querySelectorAll('[data-cp-wallet]').forEach(card => {
      card.onclick = (e) => {
        if (e.target.closest('.cp-copy-btn')) return;
        selectedWalletId = card.dataset.cpWallet;
        drawPanel();
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectedWalletId = card.dataset.cpWallet;
          drawPanel();
        }
      };
    });

    slot.querySelectorAll('[data-copy-num]').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const num = btn.dataset.copyNum;
        try {
          await navigator.clipboard.writeText(num);
          toast(`تم نسخ رقم ${btn.dataset.copyLabel}: ${num}`, 'success');
        } catch {
          toast(`رقم ${btn.dataset.copyLabel}: ${num}`, 'info');
        }
      };
    });

    slot.querySelector('#cp-sender-phone')?.addEventListener('input', (e) => {
      senderPhoneValue = e.target.value;
      updateSubmitState();
    });

    slot.querySelector('#cp-notes')?.addEventListener('input', (e) => {
      notesValue = e.target.value;
    });

    const bindShotAreaEvents = () => {
      const dropzone = slot.querySelector('#cp-dropzone');
      if (dropzone) {
        dropzone.addEventListener('dragover', (e) => {
          e.preventDefault();
          dropzone.classList.add('dragover');
        });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', (e) => {
          e.preventDefault();
          dropzone.classList.remove('dragover');
          handleShotFile(e.dataTransfer?.files?.[0]);
        });
      }
      slot.querySelector('#cp-remove-shot')?.addEventListener('click', () => {
        clearScreenshot();
        const errEl = slot.querySelector('#cp-shot-error');
        if (errEl) errEl.textContent = '';
        refreshShotArea();
        updateSubmitState();
      });
    };

    const refreshShotArea = () => {
      const area = slot.querySelector('#cp-shot-area');
      if (!area) return;
      area.innerHTML = renderShotAreaHtml();
      bindShotAreaEvents();
    };

    const handleShotFile = async (file) => {
      if (!file || processingShot) return;
      const errEl = slot.querySelector('#cp-shot-error');
      const inputEl = slot.querySelector('#cp-screenshot-input');
      if (errEl) errEl.textContent = '';

      processingShot = true;
      if (inputEl) inputEl.disabled = true;
      refreshShotArea();
      updateSubmitState();

      try {
        const compressed = await compressImageFile(file);
        clearScreenshot();
        screenshot = compressed;
        toast('تم إرفاق صورة التحويل بنجاح', 'success');
      } catch (err) {
        clearScreenshot();
        if (errEl) errEl.textContent = err.message;
        toast(err.message, 'error');
      } finally {
        processingShot = false;
        if (inputEl) {
          inputEl.disabled = false;
          inputEl.value = '';
        }
        refreshShotArea();
        updateSubmitState();
      }
    };

    slot.querySelector('#cp-screenshot-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      handleShotFile(file);
    });

    bindShotAreaEvents();

    slot.querySelectorAll('[data-view-shot]').forEach(btn => {
      btn.onclick = () => openScreenshotModal(btn.dataset.viewShot, btn.dataset.shotTitle);
    });

    slot.querySelector('#cp-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting || processingShot) return;

      const phoneCheck = normalizeEgyptianPhone(senderPhoneValue);
      if (!phoneCheck.valid) {
        const el = slot.querySelector('#cp-phone-error');
        if (el) el.textContent = phoneCheck.error;
        toast(phoneCheck.error, 'error');
        slot.querySelector('#cp-sender-phone')?.focus();
        return;
      }
      if (!screenshot?.dataUrl) {
        const el = slot.querySelector('#cp-shot-error');
        if (el) el.textContent = 'يجب رفع صورة (اسكرين شوت) لإيصال التحويل لإتمام العملية';
        toast('يجب رفع اسكرين شوت التحويل لإتمام العملية', 'error');
        return;
      }
      if (!selectedPackageId) {
        toast('اختر باقة عملات أولاً', 'error');
        return;
      }

      submitting = true;
      updateSubmitState();
      try {
        await api('/store/coin-purchase', {
          method: 'POST',
          body: {
            package_id: selectedPackageId,
            payment_method: selectedWalletId,
            sender_phone: phoneCheck.phone,
            screenshot: screenshot.dataUrl,
            notes: notesValue.trim()
          }
        });
        clearScreenshot();
        coinPackagesCache = null;
        toast('تم إرسال طلب شراء العملات بنجاح! سيتم مراجعته وإضافة العملات قريباً 🎉', 'success', 5000);
        await renderCoinPurchasePanel(slot, onBackToStore);
      } catch (err) {
        submitting = false;
        updateSubmitState();
        toast(err.message, 'error', 5000);
      }
    });

    updateSubmitState();
  }

  drawPanel();
}

export async function renderStoreView(container) {
  let items = Array.isArray(state.storeItems) ? state.storeItems : [];
  if (!storeLoaded || !items.length) {
    container.innerHTML = `<div class="panel-page"><div class="panel-inner"><p style="color:var(--text-muted);">جاري تحميل المتجر…</p></div></div>`;
    try {
      const res = await api('/store/items');
      items = res.items || [];
      state.storeItems = items;
      storeLoaded = true;
      setLocalCoins(res.coins);
      state.ownedIds = new Set(items.filter(i => i.owned).map(i => i.id));
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
  } else {
    api('/store/items').then(res => {
      if (!res || !Array.isArray(res.items)) return;
      state.storeItems = res.items;
      state.ownedIds = new Set(res.items.filter(i => i.owned).map(i => i.id));
      if (res.coins !== undefined) setLocalCoins(res.coins);
    }).catch(() => {});
  }

  function draw() {
    const cat = state.storeCategory || 'all';
    const isBuyCoins = cat === 'buy_coins';
    const filtered = cat === 'all'
      ? items
      : cat === 'owned'
        ? items.filter(i => i.owned)
        : items.filter(i => i.category === cat);

    container.innerHTML = `
      <div class="panel-page">
        <div class="panel-inner">
          <div class="panel-header">
            <div>
              <h1>🛍️ متجر المجلس</h1>
              <p>اشترِ العملات عبر فودافون كاش أو أورنج كاش، أو استبدل عملاتك بالثيمات والإطارات والهدايا.</p>
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <span class="coin-pill" data-coins-text style="font-size:1rem;padding:8px 16px;">🪙 ${formatNumber(state.user?.coins)} عملة</span>
              <button type="button" class="btn btn-coin btn-sm" id="store-buy-coins-btn">💳 شراء عملات</button>
              <button type="button" class="btn btn-secondary btn-sm" id="store-go-wallet">المحفظة والمكافأة</button>
            </div>
          </div>

          <div class="filter-bar">
            ${CATEGORIES.map(c => `
              <button type="button" class="filter-pill ${cat === c ? 'active' : ''}" data-store-cat="${c}">
                ${CATEGORY_TAB_LABELS[c] || c}
              </button>
            `).join('')}
          </div>

          ${isBuyCoins ? `<div id="coin-purchase-slot"></div>` : `
            <div class="store-grid">
              ${filtered.map(item => `
                <article class="store-card ${item.equipped ? 'equipped' : ''}">
                  <div class="store-card-preview">
                    ${renderItemPreview(item)}
                    <span class="rarity-tag rarity-${escapeHtml(item.rarity)}">${RARITY_LABELS[item.rarity] || item.rarity}</span>
                  </div>
                  <div class="store-card-body">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                      <h3>${escapeHtml(item.name)}</h3>
                      <span class="badge badge-member">${CATEGORY_LABELS[item.category] || item.category}</span>
                    </div>
                    <p>${escapeHtml(item.description)}</p>
                  </div>
                  <div class="store-card-footer">
                    <span class="price-tag ${item.is_free ? 'free' : ''}">
                      ${item.is_free ? 'مجاني' : `🪙 ${formatNumber(item.price)}`}
                    </span>
                    <div style="display:flex;gap:6px;">
                      ${item.category === 'theme' ? `<button type="button" class="btn btn-ghost btn-sm" data-preview-theme="${item.id}">معاينة</button>` : ''}
                      ${item.category === 'gift'
                        ? `<button type="button" class="btn btn-coin btn-sm" data-send-gift-store="${item.id}">إهداء 🎁</button>`
                        : item.equipped
                          ? `<button type="button" class="btn btn-secondary btn-sm" data-unequip="${item.category}">مفعّل ✓</button>`
                          : item.owned
                            ? `<button type="button" class="btn btn-primary btn-sm" data-equip="${item.id}" data-equip-cat="${item.category}">تفعيل</button>`
                            : `<button type="button" class="btn btn-primary btn-sm" data-buy="${item.id}">شراء</button>`
                      }
                    </div>
                  </div>
                </article>
              `).join('') || `<div class="empty-state" style="grid-column:1/-1;"><div class="empty-icon">🛍️</div><h4>لا توجد عناصر في هذا القسم</h4></div>`}
            </div>
          `}
        </div>
      </div>
    `;

    container.querySelector('#store-buy-coins-btn')?.addEventListener('click', () => {
      state.storeCategory = 'buy_coins';
      draw();
    });

    container.querySelector('#store-go-wallet')?.addEventListener('click', () => {
      triggerRender('navigate', 'wallet');
    });

    container.querySelectorAll('[data-store-cat]').forEach(btn => {
      btn.onclick = () => { state.storeCategory = btn.dataset.storeCat; draw(); };
    });

    if (isBuyCoins) {
      const slot = container.querySelector('#coin-purchase-slot');
      if (slot) {
        renderCoinPurchasePanel(slot, () => {
          state.storeCategory = 'all';
          draw();
        });
      }
      return;
    }

    container.querySelectorAll('[data-preview-theme]').forEach(btn => {
      btn.onclick = () => {
        const item = items.find(x => x.id === Number(btn.dataset.previewTheme));
        if (!item) return;
        startThemePreview(item, async (it) => {
          if (it.owned || it.is_free) await equipItem(it.id, 'theme');
          else await buyItem(it.id);
        });
      };
    });

    container.querySelectorAll('[data-buy]').forEach(btn => {
      btn.onclick = () => buyItem(Number(btn.dataset.buy));
    });
    container.querySelectorAll('[data-equip]').forEach(btn => {
      btn.onclick = () => equipItem(Number(btn.dataset.equip), btn.dataset.equipCat);
    });
    container.querySelectorAll('[data-unequip]').forEach(btn => {
      btn.onclick = () => equipItem(null, btn.dataset.unequip);
    });
    container.querySelectorAll('[data-send-gift-store]').forEach(btn => {
      btn.onclick = () => openGiftModal();
    });
  }

  async function buyItem(id) {
    const item = items.find(i => Number(i.id) === Number(id));
    if (!item) return;

    const prevCoins = Number(state.user?.coins) || 0;
    const price = item.is_free ? 0 : (Number(item.price) || 0);
    if (!item.owned && prevCoins < price) {
      toast('رصيدك غير كافٍ لشراء هذا العنصر', 'error');
      return;
    }

    const prevUser = state.user ? { ...state.user, cosmetics: { ...(state.user.cosmetics || {}) } } : null;
    const prevItemsState = items.map(i => ({ id: i.id, owned: i.owned, equipped: i.equipped }));
    const prevOwnedIds = new Set(state.ownedIds);

    // Optimistic local update
    setLocalCoins(prevCoins - price);
    applyLocalItemState({ itemId: item.id, category: item.category, owned: true, equipped: true });
    if (state.user && state.user.cosmetics && item.category !== 'gift') {
      state.user.cosmetics[item.category] = item;
    }
    if (item.category === 'theme') applyActiveUserTheme();
    triggerRender('rail-avatar');
    draw();

    try {
      const res = await api('/store/purchase', { method: 'POST', body: { item_id: id, auto_equip: true } });
      state.user = { ...state.user, ...res.user };
      setLocalCoins(res.coins ?? res.user?.coins ?? state.user.coins);
      applyLocalItemState({ itemId: id, category: res.item?.category || item.category, owned: true, equipped: true });
      if (res.item?.category === 'theme') applyActiveUserTheme();
      triggerRender('rail-avatar');
      draw();
      toast(`مبروك! اشتريت «${res.item.name}» وتم تفعيله 🎉`, 'success');
    } catch (err) {
      // Rollback local state on error
      if (prevUser) state.user = prevUser;
      state.ownedIds = prevOwnedIds;
      for (const snap of prevItemsState) {
        const cur = items.find(i => i.id === snap.id);
        if (cur) {
          cur.owned = snap.owned;
          cur.equipped = snap.equipped;
        }
      }
      if (item.category === 'theme') applyActiveUserTheme();
      triggerRender('coins');
      triggerRender('rail-avatar');
      draw();
      toast(err.message, 'error');
    }
  }

  async function equipItem(id, category) {
    const prevUser = state.user ? { ...state.user, cosmetics: { ...(state.user.cosmetics || {}) } } : null;
    const prevItemsState = items.map(i => ({ id: i.id, owned: i.owned, equipped: i.equipped }));
    const targetItem = id ? items.find(i => Number(i.id) === Number(id)) : null;

    // Optimistic local update
    applyLocalItemState({ itemId: id, category, equipped: Boolean(id) });
    if (state.user && state.user.cosmetics) {
      state.user.cosmetics[category] = targetItem || null;
    }
    if (category === 'theme') applyActiveUserTheme();
    triggerRender('rail-avatar');
    draw();

    try {
      const res = await api('/store/equip', { method: 'POST', body: { item_id: id, category } });
      state.user = { ...state.user, ...res.user };
      if (category === 'theme') applyActiveUserTheme();
      triggerRender('rail-avatar');
      toast(id ? 'تم تفعيل العنصر بنجاح' : 'تمت إزالة التخصيص', 'success');
    } catch (err) {
      // Rollback local state on error
      if (prevUser) state.user = prevUser;
      for (const snap of prevItemsState) {
        const cur = items.find(i => i.id === snap.id);
        if (cur) {
          cur.owned = snap.owned;
          cur.equipped = snap.equipped;
        }
      }
      if (category === 'theme') applyActiveUserTheme();
      triggerRender('rail-avatar');
      draw();
      toast(err.message, 'error');
    }
  }

  draw();
}
