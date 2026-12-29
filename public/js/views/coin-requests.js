import { api, apiBlobUrl } from '../api.js';
import { state, isAdmin, triggerRender } from '../state.js';
import {
  escapeHtml,
  formatNumber,
  formatDateTime,
  formatBytes,
  ROLE_LABELS,
  toast,
  openModal
} from '../ui.js';

const STATUS_MAP = {
  pending: { label: 'قيد المراجعة', cls: 'badge-warning' },
  approved: { label: 'تم الاعتماد ✓', cls: 'badge-success' },
  rejected: { label: 'مرفوض', cls: 'badge-danger' }
};

function copyText(text) {
  if (!text) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => toast(`تم نسخ الرقم: ${text}`, 'success', 2000))
      .catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    toast(`تم نسخ الرقم: ${text}`, 'success', 2000);
  } catch {
    toast('تعذر النسخ التلقائي', 'error');
  }
  ta.remove();
}

function openReviewModal(reqItem, action, onDone) {
  const isApprove = action === 'approve';
  openModal({
    title: isApprove ? `✅ قبول طلب الشحن #${reqItem.id}` : `✕ رفض طلب الشحن #${reqItem.id}`,
    bodyHtml: `
      <div class="cr-confirm-summary">
        <div class="cr-confirm-row"><span>العضو:</span><strong>${escapeHtml(reqItem.user_display_name)} <small>(@${escapeHtml(reqItem.user_username)})</small></strong></div>
        <div class="cr-confirm-row"><span>الباقة:</span><strong>${escapeHtml(reqItem.package_name)}</strong></div>
        <div class="cr-confirm-row"><span>العملات:</span><strong style="color:var(--coin);">🪙 ${formatNumber(reqItem.coins_amount)} عملة</strong></div>
        <div class="cr-confirm-row"><span>المبلغ:</span><strong>${formatNumber(reqItem.price_egp)} ج.م</strong></div>
        <div class="cr-confirm-row"><span>المحفظة:</span><strong>${escapeHtml(reqItem.payment_method_label)}</strong></div>
        <div class="cr-confirm-row"><span>رقم المحوِّل:</span><strong dir="ltr" class="cp-mono">${escapeHtml(reqItem.sender_phone)}</strong></div>
      </div>
      <p style="margin:0;font-size:0.86rem;color:var(--text-secondary);">
        ${isApprove
          ? `عند التأكيد سيتم إضافة <strong>${formatNumber(reqItem.coins_amount)} عملة</strong> فوراً إلى رصيد العضو.`
          : `سيتم رفض الطلب بدون إضافة أي عملات، وسيصل إشعار للمستخدم بالسبب.`}
      </p>
      <div class="field">
        <label>${isApprove ? 'ملاحظة للمستخدم (اختياري)' : 'سبب الرفض (موصى به)'}</label>
        <input id="cr-review-note" type="text" class="input" maxlength="240" placeholder="${isApprove ? 'تم التحقق من التحويل بنجاح' : 'مثال: الصورة غير واضحة أو لم يصل التحويل'}" />
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
      <button type="button" class="btn ${isApprove ? 'btn-primary' : 'btn-danger'}" id="cr-confirm-review">
        ${isApprove ? 'تأكيد القبول وإضافة العملات' : 'تأكيد الرفض'}
      </button>
    `,
    onMount: (el, close) => {
      const btn = el.querySelector('#cr-confirm-review');
      btn.onclick = async () => {
        btn.disabled = true;
        const review_note = el.querySelector('#cr-review-note').value.trim();
        try {
          await api(`/admin/coin-requests/${reqItem.id}/review`, {
            method: 'POST',
            body: { action, review_note }
          });
          toast(
            isApprove
              ? `تم قبول الطلب #${reqItem.id} وإضافة ${formatNumber(reqItem.coins_amount)} عملة ✓`
              : `تم رفض الطلب #${reqItem.id}`,
            isApprove ? 'success' : 'info'
          );
          close();
          if (onDone) await onDone();
        } catch (err) {
          btn.disabled = false;
          toast(err.message, 'error');
        }
      };
    }
  });
}

async function openAdminReceiptModal(reqItem, onDone) {
  let objectUrl = null;
  const canAct = reqItem.status === 'pending' && isAdmin();
  const modal = openModal({
    title: `إيصال طلب #${reqItem.id} — ${reqItem.user_display_name}`,
    size: 'lg',
    bodyHtml: `
      <div class="cr-receipt-meta">
        <span><strong>${escapeHtml(reqItem.package_name)}</strong> • <strong style="color:var(--coin);">🪙 ${formatNumber(reqItem.coins_amount)}</strong></span>
        <span><strong>${formatNumber(reqItem.price_egp)} ج.م</strong> • ${escapeHtml(reqItem.payment_method_label)}</span>
        <span>المحوِّل: <strong dir="ltr" class="cp-mono">${escapeHtml(reqItem.sender_phone)}</strong></span>
      </div>
      <div class="screenshot-modal-body"><p style="color:var(--text-muted);">جاري تحميل الإيصال…</p></div>
    `,
    footerHtml: canAct
      ? `
        <button type="button" class="btn btn-ghost" data-close-modal>إغلاق</button>
        <button type="button" class="btn btn-danger" id="cr-shot-reject">✕ رفض الطلب</button>
        <button type="button" class="btn btn-primary" id="cr-shot-approve">✓ قبول وإضافة العملات</button>
      `
      : `<button type="button" class="btn btn-secondary" data-close-modal>إغلاق</button>`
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

  if (canAct) {
    modal.el.querySelector('#cr-shot-approve')?.addEventListener('click', () => {
      cleanup();
      modal.close();
      openReviewModal(reqItem, 'approve', onDone);
    });
    modal.el.querySelector('#cr-shot-reject')?.addEventListener('click', () => {
      cleanup();
      modal.close();
      openReviewModal(reqItem, 'reject', onDone);
    });
  }

  try {
    objectUrl = await apiBlobUrl(reqItem.screenshot_url);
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

export async function renderCoinRequestsPanel(container, { standalone = false } = {}) {
  if (!isAdmin()) {
    container.innerHTML = `
      <div class="${standalone ? 'panel-page' : ''}">
        <div class="${standalone ? 'panel-inner' : ''}">
          <div class="surface-card empty-state">
            <div class="empty-icon">🔒</div>
            <h4>صفحة مخصصة للإدارة فقط</h4>
            <p>مراجعة وقبول أو رفض طلبات شراء العملات متاحة لحسابات الإدارة والمؤسس فقط.</p>
          </div>
        </div>
      </div>
    `;
    return;
  }

  let requests = [];
  let statusFilter = 'pending';
  let searchTerm = '';
  let loading = true;

  function renderFrame() {
    const pendingCount = requests.filter(r => r.status === 'pending').length;
    const approvedList = requests.filter(r => r.status === 'approved');
    const rejectedCount = requests.filter(r => r.status === 'rejected').length;
    const approvedEgp = approvedList.reduce((sum, r) => sum + (Number(r.price_egp) || 0), 0);
    const approvedCoins = approvedList.reduce((sum, r) => sum + (Number(r.coins_amount) || 0), 0);

    const content = `
      ${standalone ? `
        <div class="panel-header">
          <div>
            <h1>💳 طلبات شراء العملات</h1>
            <p>راجع إيصالات التحويل عبر فودافون كاش وأورنج كاش واعتمد أو ارفض الطلبات بضغطة واحدة.</p>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="badge badge-${escapeHtml(state.user.role)}" style="font-size:0.8rem;padding:6px 12px;">
              ${ROLE_LABELS[state.user.role] || state.user.role}
            </span>
            <button type="button" class="btn btn-secondary btn-sm" id="cr-open-admin-btn">🛡️ لوحة الإدارة</button>
            <button type="button" class="btn btn-primary btn-sm" id="cr-refresh-btn">🔄 تحديث</button>
          </div>
        </div>
      ` : ''}

      <div class="kpi-grid cr-kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">طلبات معلقة بانتظار المراجعة</span>
          <strong class="kpi-value ${pendingCount > 0 ? 'coin' : ''}">${formatNumber(pendingCount)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">طلبات معتمدة</span>
          <strong class="kpi-value accent">${formatNumber(approvedList.length)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">طلبات مرفوضة</span>
          <strong class="kpi-value ${rejectedCount > 0 ? 'danger' : ''}">${formatNumber(rejectedCount)}</strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">إجمالي المعتمد</span>
          <strong class="kpi-value coin">${formatNumber(approvedEgp)} <small style="font-size:0.9rem;">ج.م</small></strong>
          <span style="font-size:0.74rem;color:var(--text-muted);">🪙 ${formatNumber(approvedCoins)} عملة مضافة</span>
        </div>
      </div>

      <div class="surface-card">
        <div class="cr-toolbar">
          <div class="filter-bar" id="cr-filters">
            <button type="button" class="filter-pill ${statusFilter === 'pending' ? 'active' : ''}" data-cr-filter="pending">معلقة (${pendingCount})</button>
            <button type="button" class="filter-pill ${statusFilter === 'all' ? 'active' : ''}" data-cr-filter="all">الكل (${requests.length})</button>
            <button type="button" class="filter-pill ${statusFilter === 'approved' ? 'active' : ''}" data-cr-filter="approved">معتمدة (${approvedList.length})</button>
            <button type="button" class="filter-pill ${statusFilter === 'rejected' ? 'active' : ''}" data-cr-filter="rejected">مرفوضة (${rejectedCount})</button>
          </div>
          <div class="cr-toolbar-actions">
            <input type="search" id="cr-search-input" class="input cr-search-input" placeholder="ابحث بالاسم، الرقم، الباقة، أو #ID…" value="${escapeHtml(searchTerm)}" />
            ${!standalone ? `<button type="button" class="btn btn-secondary btn-sm" id="cr-refresh-btn">🔄 تحديث</button>` : ''}
          </div>
        </div>
        <div id="cr-list-slot">${buildListHtml()}</div>
      </div>
    `;

    container.innerHTML = standalone
      ? `<div class="panel-page"><div class="panel-inner">${content}</div></div>`
      : content;

    bindEvents();
  }

  function getFiltered() {
    const q = searchTerm.trim().toLowerCase();
    return requests.filter(r => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${r.id} ${r.user_display_name} ${r.user_username} ${r.sender_phone} ${r.package_name} ${r.payment_method_label} ${r.target_wallet_number}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function buildListHtml() {
    if (loading) {
      return `<p style="color:var(--text-muted);text-align:center;padding:28px 0;">جاري تحميل طلبات شراء العملات…</p>`;
    }
    const shown = getFiltered();
    if (!shown.length) {
      return `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-icon">${statusFilter === 'pending' ? '✅' : '📭'}</div>
          <h4>${statusFilter === 'pending' ? 'لا توجد طلبات معلقة حالياً' : 'لا توجد طلبات مطابقة'}</h4>
          <p>${statusFilter === 'pending' ? 'تمت مراجعة جميع طلبات شحن العملات.' : 'جرّب تغيير الفلتر أو عبارة البحث.'}</p>
        </div>
      `;
    }

    return `
      <div class="table-wrap cr-desktop-table">
        <table class="admin-table">
          <thead>
            <tr>
              <th>#</th>
              <th>العضو</th>
              <th>الباقة والمبلغ</th>
              <th>المحفظة</th>
              <th>رقم المحوِّل</th>
              <th>الإيصال</th>
              <th>الحالة</th>
              <th>القرار</th>
            </tr>
          </thead>
          <tbody>
            ${shown.map(r => {
              const st = STATUS_MAP[r.status] || { label: r.status, cls: 'badge-member' };
              return `
                <tr>
                  <td style="color:var(--text-muted);font-variant-numeric:tabular-nums;">#${r.id}</td>
                  <td>
                    <strong>${escapeHtml(r.user_display_name)}</strong>
                    <div style="font-size:0.74rem;color:var(--text-muted);">@${escapeHtml(r.user_username)} • ${formatDateTime(r.created_at)}</div>
                  </td>
                  <td>
                    <strong style="color:var(--coin);">🪙 ${formatNumber(r.coins_amount)}</strong>
                    <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(r.package_name)} • ${formatNumber(r.price_egp)} ج.م</div>
                  </td>
                  <td>
                    <strong>${escapeHtml(r.payment_method_label)}</strong>
                    <div style="font-size:0.72rem;color:var(--text-muted);" dir="ltr">${escapeHtml(r.target_wallet_number)}</div>
                  </td>
                  <td>
                    <div class="cr-phone-cell">
                      <span dir="ltr" class="cp-mono" style="font-weight:700;">${escapeHtml(r.sender_phone)}</span>
                      <button type="button" class="btn-icon cr-copy-btn" data-cr-copy="${escapeHtml(r.sender_phone)}" title="نسخ الرقم">📋</button>
                    </div>
                    ${r.notes ? `<div style="font-size:0.72rem;color:var(--text-muted);max-width:170px;">${escapeHtml(r.notes)}</div>` : ''}
                  </td>
                  <td>
                    <button type="button" class="btn btn-secondary btn-sm" data-cr-shot="${r.id}">
                      🖼️ عرض (${formatBytes(r.screenshot_size)})
                    </button>
                  </td>
                  <td>
                    <span class="badge ${st.cls}">${st.label}</span>
                    ${r.review_note ? `<div style="font-size:0.7rem;color:var(--text-muted);max-width:150px;margin-top:4px;">${escapeHtml(r.review_note)}</div>` : ''}
                  </td>
                  <td>
                    ${r.status === 'pending' ? `
                      <div class="table-actions">
                        <button type="button" class="btn btn-primary btn-sm" data-cr-review="${r.id}" data-cr-action="approve">قبول ✓</button>
                        <button type="button" class="btn btn-danger btn-sm" data-cr-review="${r.id}" data-cr-action="reject">رفض</button>
                      </div>
                    ` : `<span style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(r.reviewer_name || '—')}</span>`}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>

      <div class="cr-mobile-cards">
        ${shown.map(r => {
          const st = STATUS_MAP[r.status] || { label: r.status, cls: 'badge-member' };
          return `
            <article class="cr-mcard">
              <div class="cr-mcard-head">
                <div>
                  <strong>#${r.id} • ${escapeHtml(r.user_display_name)}</strong>
                  <div style="font-size:0.74rem;color:var(--text-muted);">@${escapeHtml(r.user_username)} • ${formatDateTime(r.created_at)}</div>
                </div>
                <span class="badge ${st.cls}">${st.label}</span>
              </div>
              <div class="cr-mcard-grid">
                <div><span>العملات</span><strong style="color:var(--coin);">🪙 ${formatNumber(r.coins_amount)}</strong></div>
                <div><span>المبلغ</span><strong>${formatNumber(r.price_egp)} ج.م</strong></div>
                <div><span>المحفظة</span><strong>${escapeHtml(r.payment_method_label)}</strong></div>
                <div>
                  <span>رقم المحوِّل</span>
                  <div class="cr-phone-cell">
                    <strong dir="ltr" class="cp-mono">${escapeHtml(r.sender_phone)}</strong>
                    <button type="button" class="btn-icon cr-copy-btn" data-cr-copy="${escapeHtml(r.sender_phone)}" title="نسخ الرقم">📋</button>
                  </div>
                </div>
              </div>
              ${r.notes ? `<div class="cp-req-note">ملاحظة العضو: ${escapeHtml(r.notes)}</div>` : ''}
              ${r.review_note ? `<div class="cp-req-note">قرار الإدارة: ${escapeHtml(r.review_note)}</div>` : ''}
              <div class="cr-mcard-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-cr-shot="${r.id}">🖼️ الإيصال (${formatBytes(r.screenshot_size)})</button>
                ${r.status === 'pending' ? `
                  <button type="button" class="btn btn-primary btn-sm" data-cr-review="${r.id}" data-cr-action="approve">قبول ✓</button>
                  <button type="button" class="btn btn-danger btn-sm" data-cr-review="${r.id}" data-cr-action="reject">رفض</button>
                ` : ''}
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function updateListOnly() {
    const slot = container.querySelector('#cr-list-slot');
    if (slot) slot.innerHTML = buildListHtml();
  }

  function bindEvents() {
    container.querySelector('#cr-open-admin-btn')?.addEventListener('click', () => {
      state.activeView = 'admin';
      triggerRender('all');
    });
    container.querySelector('#cr-refresh-btn')?.addEventListener('click', loadRequests);
    container.querySelector('#cr-filters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cr-filter]');
      if (!btn) return;
      statusFilter = btn.dataset.crFilter;
      container.querySelectorAll('[data-cr-filter]').forEach(x => {
        x.classList.toggle('active', x.dataset.crFilter === statusFilter);
      });
      updateListOnly();
    });
    container.querySelector('#cr-search-input')?.addEventListener('input', (e) => {
      searchTerm = e.target.value;
      updateListOnly();
    });

    const slot = container.querySelector('#cr-list-slot');
    if (slot && slot.dataset.bound !== '1') {
      slot.dataset.bound = '1';
      slot.addEventListener('click', (e) => {
        const copyBtn = e.target.closest('[data-cr-copy]');
        if (copyBtn) {
          copyText(copyBtn.dataset.crCopy);
          return;
        }
        const shotBtn = e.target.closest('[data-cr-shot]');
        if (shotBtn) {
          const item = requests.find(x => x.id === Number(shotBtn.dataset.crShot));
          if (item) openAdminReceiptModal(item, loadRequests);
          return;
        }
        const revBtn = e.target.closest('[data-cr-review]');
        if (revBtn) {
          const item = requests.find(x => x.id === Number(revBtn.dataset.crReview));
          if (item) openReviewModal(item, revBtn.dataset.crAction, loadRequests);
        }
      });
    }
  }

  async function loadRequests() {
    loading = true;
    updateListOnly();
    try {
      const res = await api('/admin/coin-requests');
      requests = res.requests || [];
      state.pendingCoinRequests = requests.filter(r => r.status === 'pending').length;
      triggerRender('coin-requests-badge');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      loading = false;
      renderFrame();
    }
  }

  renderFrame();
  await loadRequests();
}

export async function renderCoinRequestsView(container) {
  await renderCoinRequestsPanel(container, { standalone: true });
}
