import { api } from '../api.js';
import { state, isAdmin, triggerRender } from '../state.js';
import { applyThemeObject, applyActiveUserTheme } from '../theme.js';
import {
  escapeHtml, formatNumber, formatDateTime, normalizeEgyptianPhone, ROLE_LABELS, CATEGORY_LABELS, RARITY_LABELS, renderAvatar, toast, openModal
} from '../ui.js';
import { renderCoinRequestsPanel } from './coin-requests.js';

const TABS = [
  { id: 'overview', label: 'نظرة عامة', icon: '📊' },
  { id: 'coin_requests', label: 'طلبات الشحن', icon: '💳', adminOnly: true },
  { id: 'users', label: 'المستخدمون', icon: '👥' },
  { id: 'rooms', label: 'الغرف', icon: '🏛️' },
  { id: 'store', label: 'المتجر', icon: '🛍️' },
  { id: 'themes', label: 'منشئ الثيمات', icon: '🎨' },
  { id: 'settings', label: 'الإعدادات', icon: '⚙️' },
  { id: 'moderation', label: 'البلاغات والرسائل', icon: '🛡️' },
  { id: 'logs', label: 'سجل العمليات', icon: '📋' }
];

export async function renderAdminView(container) {
  let tab = state.adminTab || 'overview';
  if (tab === 'coin_requests' && !isAdmin()) tab = 'overview';

  function shell(bodyHtml) {
    const visibleTabs = TABS.filter(t => !t.adminOnly || isAdmin());
    container.innerHTML = `
      <div class="panel-page">
        <div class="panel-inner">
          <div class="panel-header">
            <div>
              <h1>🛡️ لوحة إدارة الموقع الكاملة</h1>
              <p>تحكم شامل في الأعضاء، العملات، الغرف، المتجر، الثيمات، الإشراف، وإعدادات المنصة.</p>
            </div>
            <span class="badge badge-${escapeHtml(state.user.role)}" style="font-size:0.82rem;padding:6px 12px;">
              صلاحيتك: ${ROLE_LABELS[state.user.role] || state.user.role}
            </span>
          </div>

          <div class="admin-tabs" role="tablist">
            ${visibleTabs.map(t => `
              <button type="button" class="admin-tab ${tab === t.id ? 'active' : ''}" data-admin-tab="${t.id}">
                <span>${t.icon}</span><span>${t.label}</span>
                ${t.id === 'coin_requests' && state.pendingCoinRequests > 0 ? `<span class="badge badge-warning" style="margin-right:2px;">${state.pendingCoinRequests}</span>` : ''}
              </button>
            `).join('')}
          </div>

          <div id="admin-tab-body">${bodyHtml}</div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-admin-tab]').forEach(btn => {
      btn.onclick = () => {
        tab = btn.dataset.adminTab;
        state.adminTab = tab;
        loadTab();
      };
    });
  }

  async function loadTab() {
    shell(`<p style="color:var(--text-muted);">جاري تحميل البيانات…</p>`);
    const body = () => container.querySelector('#admin-tab-body');

    try {
      if (tab === 'overview') {
        const data = await api('/admin/overview');
        const k = data.kpis;
        state.pendingCoinRequests = Number(k.pending_coin_requests) || 0;
        triggerRender('coin-requests-badge');
        const maxMsgs = Math.max(1, ...data.room_stats.map(r => r.message_count));
        shell(`
          <div class="kpi-grid">
            <div class="kpi-card"><span class="kpi-label">إجمالي الأعضاء</span><strong class="kpi-value">${formatNumber(k.total_users)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">متصلون الآن</span><strong class="kpi-value accent">${formatNumber(k.online_users)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">إجمالي الرسائل</span><strong class="kpi-value">${formatNumber(k.total_messages)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">الغرف النشطة</span><strong class="kpi-value">${formatNumber(k.total_rooms)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">العملات المتداولة</span><strong class="kpi-value coin">🪙 ${formatNumber(k.total_coins)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">مبيعات المتجر</span><strong class="kpi-value coin">${formatNumber(k.total_sales)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">الإنفاق في المتجر</span><strong class="kpi-value coin">🪙 ${formatNumber(k.revenue_coins)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">بلاغات معلقة</span><strong class="kpi-value ${k.pending_reports > 0 ? 'danger' : ''}">${formatNumber(k.pending_reports)}</strong></div>
            <button type="button" class="kpi-card kpi-card-btn" id="adm-kpi-coin-reqs" ${!isAdmin() ? 'disabled' : ''}>
              <span class="kpi-label">طلبات شحن معلقة</span>
              <strong class="kpi-value ${k.pending_coin_requests > 0 ? 'coin' : ''}">${formatNumber(k.pending_coin_requests || 0)}</strong>
              ${isAdmin() ? `<span style="font-size:0.74rem;color:var(--accent);">اضغط للمراجعة ←</span>` : ''}
            </button>
          </div>

          <div class="admin-two-col" style="margin-top:18px;">
            <div class="surface-card">
              <h3>نشاط الغرف (عدد الرسائل)</h3>
              ${data.room_stats.map(r => `
                <div class="bar-row">
                  <span class="bar-row-label">${escapeHtml(r.icon)} ${escapeHtml(r.name)}</span>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.round((r.message_count / maxMsgs) * 100)}%;"></div></div>
                  <span class="bar-val">${formatNumber(r.message_count)}</span>
                </div>
              `).join('')}
            </div>
            <div class="surface-card">
              <h3>الأكثر مبيعاً في المتجر</h3>
              ${data.top_items.map(it => `
                <div class="tx-row" style="margin-bottom:8px;">
                  <div><strong>${escapeHtml(it.icon)} ${escapeHtml(it.name)}</strong><div style="font-size:0.74rem;color:var(--text-muted);">${CATEGORY_LABELS[it.category] || it.category} • ${formatNumber(it.price)} عملة</div></div>
                  <span class="badge badge-success">${formatNumber(it.sales_count)} عملية</span>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="surface-card" style="margin-top:18px;">
            <h3>آخر الإجراءات الإدارية</h3>
            ${data.recent_logs.map(l => `
              <div class="tx-row" style="margin-bottom:6px;">
                <div class="tx-desc"><strong>${escapeHtml(l.action)}</strong><span>بواسطة ${escapeHtml(l.actor_name || 'النظام')} • ${formatDateTime(l.created_at)}</span></div>
                <span style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(l.target_type)} #${escapeHtml(l.target_id)}</span>
              </div>
            `).join('') || '<p style="color:var(--text-muted);">لا توجد سجلات</p>'}
          </div>
        `);
        body().querySelector('#adm-kpi-coin-reqs')?.addEventListener('click', () => {
          if (!isAdmin()) return;
          tab = 'coin_requests';
          state.adminTab = tab;
          loadTab();
        });
      }

      else if (tab === 'coin_requests') {
        const { packages } = await api('/admin/coin-packages');
        const drawCoinAdmin = async () => {
          shell(`
            <div id="coin-requests-admin-slot" style="display:flex;flex-direction:column;gap:18px;margin-bottom:18px;"></div>

            <div class="surface-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
                <h3 style="margin:0;">🪙 باقات العملات في المتجر (${packages.length})</h3>
                ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" id="adm-new-pkg-btn">+ إضافة باقة جديدة</button>` : ''}
              </div>
              <div class="table-wrap">
                <table class="admin-table">
                  <thead>
                    <tr>
                      <th>الاسم</th>
                      <th>العملات</th>
                      <th>السعر (ج.م)</th>
                      <th>الشارة</th>
                      <th>الحالة</th>
                      <th>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${packages.map(p => `
                      <tr>
                        <td><strong>${escapeHtml(p.name)}</strong></td>
                        <td><strong style="color:var(--coin);">🪙 ${formatNumber(p.coins)}</strong>${p.bonus_coins ? ` <span style="font-size:0.74rem;color:var(--success);">+${formatNumber(p.bonus_coins)}</span>` : ''}</td>
                        <td><strong>${formatNumber(p.price_egp)} ج.م</strong></td>
                        <td>${p.badge ? `<span class="badge badge-vip">${escapeHtml(p.badge)}</span>` : '—'}</td>
                        <td>${p.is_active ? '<span class="badge badge-success">ظاهرة</span>' : '<span class="badge badge-danger">مخفية</span>'}</td>
                        <td>
                          ${isAdmin() ? `
                            <div class="table-actions">
                              <button type="button" class="btn btn-secondary btn-sm" data-pkg-edit="${p.id}">تعديل</button>
                              <button type="button" class="btn btn-ghost btn-sm" data-pkg-toggle="${p.id}" data-active="${p.is_active ? '1' : '0'}">${p.is_active ? 'إخفاء' : 'تفعيل'}</button>
                              <button type="button" class="btn btn-danger btn-sm" data-pkg-del="${p.id}">حذف</button>
                            </div>
                          ` : '—'}
                        </td>
                      </tr>
                    `).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">لا توجد باقات بعد</td></tr>`}
                  </tbody>
                </table>
              </div>
            </div>
          `);

          const root = body();
          const crSlot = root.querySelector('#coin-requests-admin-slot');
          if (crSlot) await renderCoinRequestsPanel(crSlot, { standalone: false });

          const openPkgModal = (pkg = null) => {
            openModal({
              title: pkg ? `تعديل ${pkg.name}` : 'إضافة باقة عملات جديدة',
              bodyHtml: `
                <div style="display:flex;flex-direction:column;gap:12px;">
                  <div class="field"><label>اسم الباقة</label><input id="pkg-name" class="input" value="${escapeHtml(pkg?.name || '')}" placeholder="مثال: باقة التميز" /></div>
                  <div class="settings-grid">
                    <div class="field"><label>عدد العملات</label><input id="pkg-coins" type="number" min="1" class="input" value="${escapeHtml(pkg?.coins ?? 500)}" /></div>
                    <div class="field"><label>عملات هدية إضافية</label><input id="pkg-bonus" type="number" min="0" class="input" value="${escapeHtml(pkg?.bonus_coins ?? 0)}" /></div>
                    <div class="field"><label>السعر بالجنيه (ج.م)</label><input id="pkg-price" type="number" min="1" step="0.5" class="input" value="${escapeHtml(pkg?.price_egp ?? 75)}" /></div>
                    <div class="field"><label>شارة مميزة (اختياري)</label><input id="pkg-badge" class="input" value="${escapeHtml(pkg?.badge || '')}" placeholder="مثال: الأكثر طلباً" /></div>
                  </div>
                  <div class="field"><label>الترتيب</label><input id="pkg-order" type="number" class="input" value="${escapeHtml(pkg?.sort_order ?? 10)}" /></div>
                </div>
              `,
              footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="pkg-save-btn">حفظ الباقة</button>`,
              onMount: (el, close) => {
                el.querySelector('#pkg-save-btn').onclick = async () => {
                  const payload = {
                    name: el.querySelector('#pkg-name').value.trim(),
                    coins: Number(el.querySelector('#pkg-coins').value),
                    bonus_coins: Number(el.querySelector('#pkg-bonus').value) || 0,
                    price_egp: Number(el.querySelector('#pkg-price').value),
                    badge: el.querySelector('#pkg-badge').value.trim(),
                    sort_order: Number(el.querySelector('#pkg-order').value) || 0
                  };
                  try {
                    if (pkg) await api(`/admin/coin-packages/${pkg.id}`, { method: 'PATCH', body: payload });
                    else await api('/admin/coin-packages', { method: 'POST', body: payload });
                    toast(pkg ? 'تم تحديث الباقة' : 'تمت إضافة الباقة بنجاح', 'success');
                    close();
                    loadTab();
                  } catch (err) { toast(err.message, 'error'); }
                };
              }
            });
          };

          root.querySelector('#adm-new-pkg-btn')?.addEventListener('click', () => openPkgModal(null));
          root.querySelectorAll('[data-pkg-edit]').forEach(btn => {
            btn.onclick = () => openPkgModal(packages.find(p => p.id === Number(btn.dataset.pkgEdit)));
          });
          root.querySelectorAll('[data-pkg-toggle]').forEach(btn => {
            btn.onclick = async () => {
              const active = btn.dataset.active === '1';
              await api(`/admin/coin-packages/${btn.dataset.pkgToggle}`, { method: 'PATCH', body: { is_active: !active } });
              toast(active ? 'تم إخفاء الباقة' : 'تم تفعيل الباقة', 'success');
              loadTab();
            };
          });
          root.querySelectorAll('[data-pkg-del]').forEach(btn => {
            btn.onclick = async () => {
              if (!confirm('هل تريد حذف هذه الباقة نهائياً؟')) return;
              await api(`/admin/coin-packages/${btn.dataset.pkgDel}`, { method: 'DELETE' });
              toast('تم حذف الباقة', 'info');
              loadTab();
            };
          });
        };

        drawCoinAdmin();
      }

      else if (tab === 'users') {
        const { users } = await api('/admin/users');
        const formatModUntil = (iso) => formatDateTime(iso);
        const isUserMuted = (u) => Boolean(u.muted_until && new Date(u.muted_until).getTime() > Date.now());
        const isUserBannedActive = (u) => Boolean(u.is_banned && (!u.banned_until || new Date(u.banned_until).getTime() > Date.now()));

        shell(`
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
            <input type="search" id="adm-user-search" class="input" placeholder="ابحث بالاسم أو البريد…" style="max-width:300px;" />
            <span style="font-size:0.85rem;color:var(--text-muted);">الإجمالي: ${users.length} عضو</span>
          </div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>العضو</th>
                  <th>الرتبة</th>
                  <th>العملات</th>
                  <th>الرسائل</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody id="adm-users-tbody">
                ${users.map(u => {
                  const muted = isUserMuted(u);
                  const banned = isUserBannedActive(u);
                  const canModerate = u.role !== 'owner' && u.id !== state.user.id;
                  const statusHtml = banned
                    ? `<span class="badge badge-danger" title="${escapeHtml(u.ban_reason || '')}">${u.banned_until ? `محظور مؤقتاً حتى ${escapeHtml(formatModUntil(u.banned_until))}` : 'محظور دائم'}</span>`
                    : muted
                      ? `<span class="badge badge-warning">مكتوم حتى ${escapeHtml(formatModUntil(u.muted_until))}</span>`
                      : u.online
                        ? '<span class="badge badge-success">متصل</span>'
                        : '<span class="badge badge-member">نشط</span>';

                  return `
                  <tr data-search="${escapeHtml(`${u.display_name} ${u.username} ${u.email}`.toLowerCase())}">
                    <td>
                      <div style="display:flex;align-items:center;gap:9px;">
                        ${renderAvatar(u, 'avatar-sm', true, u.online)}
                        <div><strong>${escapeHtml(u.display_name)}</strong><div style="font-size:0.74rem;color:var(--text-muted);">@${escapeHtml(u.username)} • ${escapeHtml(u.email)}</div></div>
                      </div>
                    </td>
                    <td><span class="badge badge-${escapeHtml(u.role)}">${ROLE_LABELS[u.role] || u.role}</span></td>
                    <td><strong style="color:var(--coin);">🪙 ${formatNumber(u.coins)}</strong></td>
                    <td>${formatNumber(u.messages_count)}</td>
                    <td>${statusHtml}</td>
                    <td>
                      <div class="table-actions">
                        ${isAdmin() ? `<button type="button" class="btn btn-coin btn-sm" data-adm-coins="${u.id}" data-name="${escapeHtml(u.display_name)}">🪙 عملات</button>` : ''}
                        ${isAdmin() && u.role !== 'owner' ? `<button type="button" class="btn btn-secondary btn-sm" data-adm-role="${u.id}" data-role="${u.role}">رتبة</button>` : ''}
                        ${canModerate ? `<button type="button" class="btn ${muted ? 'btn-primary' : 'btn-secondary'} btn-sm" data-adm-mute="${u.id}" data-muted="${muted ? '1' : '0'}" data-name="${escapeHtml(u.display_name)}">${muted ? '🔊 فك الكتم' : '🔇 كتم'}</button>` : ''}
                        ${canModerate ? `<button type="button" class="btn ${banned ? 'btn-primary' : 'btn-danger'} btn-sm" data-adm-ban="${u.id}" data-banned="${banned ? '1' : '0'}" data-name="${escapeHtml(u.display_name)}">${banned ? 'فك الحظر' : '⏳ حظر'}</button>` : ''}
                      </div>
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `);
        const root = body();
        root.querySelector('#adm-user-search')?.addEventListener('input', (e) => {
          const q = e.target.value.trim().toLowerCase();
          root.querySelectorAll('#adm-users-tbody tr').forEach(tr => {
            tr.style.display = !q || tr.dataset.search.includes(q) ? '' : 'none';
          });
        });
        root.querySelectorAll('[data-adm-coins]').forEach(btn => {
          btn.onclick = () => openModal({
            title: `تعديل عملات ${btn.dataset.name}`,
            bodyHtml: `
              <div class="field"><label>المبلغ (موجب للإضافة أو سالب للخصم)</label><input id="adm-coin-amt" type="number" class="input" value="100" /></div>
              <div class="field"><label>السبب</label><input id="adm-coin-reason" type="text" class="input" value="مكافأة من الإدارة" /></div>
            `,
            footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="adm-coin-save">تنفيذ</button>`,
            onMount: (el, close) => {
              el.querySelector('#adm-coin-save').onclick = async () => {
                try {
                  await api(`/admin/users/${btn.dataset.admCoins}/coins`, {
                    method: 'POST',
                    body: { amount: Number(el.querySelector('#adm-coin-amt').value), reason: el.querySelector('#adm-coin-reason').value }
                  });
                  toast('تم تعديل رصيد العملات', 'success');
                  close();
                  loadTab();
                } catch (err) { toast(err.message, 'error'); }
              };
            }
          });
        });
        root.querySelectorAll('[data-adm-role]').forEach(btn => {
          btn.onclick = () => openModal({
            title: 'تغيير رتبة العضو',
            bodyHtml: `
              <div class="field">
                <label>الرتبة الجديدة</label>
                <select id="adm-role-sel" class="select">
                  ${['member', 'vip', 'moderator', ...(state.user.role === 'owner' ? ['admin'] : [])].map(r => `<option value="${r}" ${r === btn.dataset.role ? 'selected' : ''}>${ROLE_LABELS[r]}</option>`).join('')}
                </select>
              </div>
            `,
            footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="adm-role-save">حفظ</button>`,
            onMount: (el, close) => {
              el.querySelector('#adm-role-save').onclick = async () => {
                try {
                  await api(`/admin/users/${btn.dataset.admRole}`, { method: 'PATCH', body: { role: el.querySelector('#adm-role-sel').value } });
                  toast('تم تحديث الرتبة', 'success');
                  close();
                  loadTab();
                } catch (err) { toast(err.message, 'error'); }
              };
            }
          });
        });
        root.querySelectorAll('[data-adm-mute]').forEach(btn => {
          btn.onclick = async () => {
            const userId = btn.dataset.admMute;
            const name = btn.dataset.name;
            const currentlyMuted = btn.dataset.muted === '1';

            if (currentlyMuted) {
              try {
                await api(`/admin/users/${userId}`, {
                  method: 'PATCH',
                  body: { mute_minutes: 0 }
                });
                toast(`تم فك الكتم عن ${name}`, 'success');
                loadTab();
              } catch (err) { toast(err.message, 'error'); }
              return;
            }

            openModal({
              title: `🔇 كتم ${name} مؤقتاً`,
              bodyHtml: `
                <div class="field">
                  <label>مدة الكتم</label>
                  <select id="adm-mute-preset" class="select">
                    <option value="10">10 دقائق</option>
                    <option value="30">30 دقيقة</option>
                    <option value="60" selected>ساعة واحدة</option>
                    <option value="360">6 ساعات</option>
                    <option value="1440">يوم كامل</option>
                    <option value="custom">مدة مخصصة (بالدقائق)</option>
                  </select>
                </div>
                <div class="field hidden" id="adm-mute-custom-wrap" style="margin-top:10px;">
                  <label>عدد الدقائق</label>
                  <input id="adm-mute-custom" type="number" min="1" max="43200" class="input" value="15" />
                </div>
              `,
              footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="adm-mute-save">تنفيذ الكتم</button>`,
              onMount: (el, close) => {
                const preset = el.querySelector('#adm-mute-preset');
                const customWrap = el.querySelector('#adm-mute-custom-wrap');
                preset.onchange = () => {
                  customWrap.classList.toggle('hidden', preset.value !== 'custom');
                };
                el.querySelector('#adm-mute-save').onclick = async () => {
                  const mins = preset.value === 'custom'
                    ? Math.trunc(Number(el.querySelector('#adm-mute-custom').value))
                    : Number(preset.value);
                  if (!Number.isFinite(mins) || mins <= 0) {
                    return toast('أدخل مدة كتم صحيحة بالدقائق', 'error');
                  }
                  try {
                    await api(`/admin/users/${userId}`, {
                      method: 'PATCH',
                      body: { mute_minutes: mins }
                    });
                    toast(`تم كتم ${name} لمدة ${mins} دقيقة`, 'success');
                    close();
                    loadTab();
                  } catch (err) { toast(err.message, 'error'); }
                };
              }
            });
          };
        });
        root.querySelectorAll('[data-adm-ban]').forEach(btn => {
          btn.onclick = async () => {
            const userId = btn.dataset.admBan;
            const name = btn.dataset.name;
            const currentlyBanned = btn.dataset.banned === '1';

            if (currentlyBanned) {
              try {
                await api(`/admin/users/${userId}`, {
                  method: 'PATCH',
                  body: { is_banned: false }
                });
                toast(`تم فك الحظر عن ${name}`, 'success');
                loadTab();
              } catch (err) { toast(err.message, 'error'); }
              return;
            }

            openModal({
              title: `⏳ حظر ${name}`,
              bodyHtml: `
                <div class="field">
                  <label>نوع / مدة الحظر</label>
                  <select id="adm-ban-preset" class="select">
                    <option value="60">حظر مؤقت — ساعة واحدة</option>
                    <option value="360">حظر مؤقت — 6 ساعات</option>
                    <option value="1440" selected>حظر مؤقت — يوم واحد</option>
                    <option value="4320">حظر مؤقت — 3 أيام</option>
                    <option value="10080">حظر مؤقت — أسبوع</option>
                    <option value="custom">مدة مخصصة (بالدقائق)</option>
                    <option value="permanent">حظر دائم</option>
                  </select>
                </div>
                <div class="field hidden" id="adm-ban-custom-wrap" style="margin-top:10px;">
                  <label>عدد الدقائق</label>
                  <input id="adm-ban-custom" type="number" min="1" max="525600" class="input" value="120" />
                </div>
                <div class="field" style="margin-top:10px;">
                  <label>سبب الحظر</label>
                  <input id="adm-ban-reason" type="text" class="input" value="مخالفة شروط المجلس" maxlength="160" />
                </div>
                <label class="toggle-row" style="margin-top:12px;cursor:pointer;">
                  <div>
                    <strong>🚫 حظر بصمة الجهاز أيضاً</strong>
                    <span>يمنع دخوله مرة أخرى بحساب قديم أو جديد من نفس الجهاز</span>
                  </div>
                  <span class="switch">
                    <input id="adm-ban-device" type="checkbox" checked />
                    <span class="switch-slider"></span>
                  </span>
                </label>
              `,
              footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-danger" id="adm-ban-save">تأكيد الحظر</button>`,
              onMount: (el, close) => {
                const preset = el.querySelector('#adm-ban-preset');
                const customWrap = el.querySelector('#adm-ban-custom-wrap');
                preset.onchange = () => {
                  customWrap.classList.toggle('hidden', preset.value !== 'custom');
                };
                el.querySelector('#adm-ban-save').onclick = async () => {
                  const reason = el.querySelector('#adm-ban-reason').value.trim() || 'مخالفة شروط المجلس';
                  const banDevice = Boolean(el.querySelector('#adm-ban-device')?.checked);
                  const bodyPayload = { is_banned: true, ban_reason: reason, ban_device: banDevice };

                  if (preset.value !== 'permanent') {
                    const mins = preset.value === 'custom'
                      ? Math.trunc(Number(el.querySelector('#adm-ban-custom').value))
                      : Number(preset.value);
                    if (!Number.isFinite(mins) || mins <= 0) {
                      return toast('أدخل مدة حظر صحيحة بالدقائق', 'error');
                    }
                    bodyPayload.ban_minutes = mins;
                  }

                  try {
                    const res = await api(`/admin/users/${userId}`, { method: 'PATCH', body: bodyPayload });
                    let msg = preset.value === 'permanent' ? `تم حظر ${name} نهائياً` : `تم حظر ${name} مؤقتاً`;
                    if (banDevice && res?.banned_devices_count > 0) {
                      msg += ` وحظر ${res.banned_devices_count} جهاز بالبصمة 🚫`;
                    } else if (res?.banned_migration_required) {
                      msg += ' (شغّل ملف 20261225_banned_devices.sql لتفعيل حظر البصمة)';
                    }
                    toast(msg, 'success', 5000);
                    close();
                    loadTab();
                  } catch (err) { toast(err.message, 'error'); }
                };
              }
            });
          };
        });
      }

      else if (tab === 'rooms') {
        const { rooms } = await api('/admin/rooms');
        shell(`
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <span style="font-size:0.88rem;color:var(--text-secondary);">إدارة غرف الدردشة (${rooms.length})</span>
            ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" id="adm-new-room">＋ إضافة غرفة جديدة</button>` : ''}
          </div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead><tr><th>الغرفة</th><th>التصنيف</th><th>الحد الأدنى</th><th>الرسائل</th><th>الوضع البطيء</th><th>الحالة</th><th>إجراءات</th></tr></thead>
              <tbody>
                ${rooms.map(r => `
                  <tr>
                    <td><strong>${escapeHtml(r.icon)} ${escapeHtml(r.name)}</strong><div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(r.description)}</div></td>
                    <td>${escapeHtml(r.category)}</td>
                    <td><span class="badge badge-${escapeHtml(r.min_role)}">${ROLE_LABELS[r.min_role] || r.min_role}</span></td>
                    <td>${formatNumber(r.message_count)}</td>
                    <td>${r.slow_mode_seconds ? `${r.slow_mode_seconds}ث` : '—'}</td>
                    <td>${r.is_locked ? '<span class="badge badge-danger">مقفلة</span>' : '<span class="badge badge-success">مفتوحة</span>'}</td>
                    <td>
                      <div class="table-actions">
                        ${isAdmin() ? `<button type="button" class="btn btn-secondary btn-sm" data-room-lock="${r.id}" data-locked="${r.is_locked ? '1' : '0'}">${r.is_locked ? 'فتح' : 'قفل'}</button>` : ''}
                        ${isAdmin() ? `<button type="button" class="btn btn-danger btn-sm" data-room-del="${r.id}">حذف</button>` : ''}
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `);
        const root = body();
        root.querySelector('#adm-new-room')?.addEventListener('click', () => openModal({
          title: '＋ إنشاء غرفة جديدة',
          bodyHtml: `
            <div class="field"><label>اسم الغرفة</label><input id="ar-name" class="input" placeholder="مثال: استراحة الشعراء" /></div>
            <div class="field"><label>الوصف</label><input id="ar-desc" class="input" /></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="field"><label>الأيقونة</label><input id="ar-icon" class="input" value="🎙️" /></div>
              <div class="field"><label>الرتبة المطلوبة</label><select id="ar-role" class="select"><option value="member">الجميع</option><option value="vip">VIP فأعلى</option><option value="moderator">مشرفون فأعلى</option></select></div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="field"><label>الوضع البطيء (ثوانٍ)</label><input id="ar-slow" type="number" class="input" value="0" min="0" /></div>
              <div class="field"><label>مكافأة الرسالة (فارغ = افتراضي)</label><input id="ar-coin" type="number" class="input" placeholder="افتراضي" /></div>
            </div>
          `,
          footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="ar-save">إنشاء</button>`,
          onMount: (el, close) => {
            el.querySelector('#ar-save').onclick = async () => {
              try {
                await api('/admin/rooms', {
                  method: 'POST',
                  body: {
                    name: el.querySelector('#ar-name').value,
                    description: el.querySelector('#ar-desc').value,
                    icon: el.querySelector('#ar-icon').value,
                    min_role: el.querySelector('#ar-role').value,
                    slow_mode_seconds: el.querySelector('#ar-slow').value,
                    coin_reward: el.querySelector('#ar-coin').value
                  }
                });
                toast('تمت إضافة الغرفة', 'success');
                close();
                loadTab();
              } catch (err) { toast(err.message, 'error'); }
            };
          }
        }));
        root.querySelectorAll('[data-room-lock]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/admin/rooms/${btn.dataset.roomLock}`, { method: 'PATCH', body: { is_locked: btn.dataset.locked !== '1' } });
            toast('تم تحديث حالة الغرفة', 'success');
            loadTab();
          };
        });
        root.querySelectorAll('[data-room-del]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/admin/rooms/${btn.dataset.roomDel}`, { method: 'DELETE' });
            toast('تم حذف الغرفة', 'info');
            loadTab();
          };
        });
      }

      else if (tab === 'store') {
        const { items } = await api('/admin/store');
        shell(`
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <span style="font-size:0.88rem;color:var(--text-secondary);">عناصر المتجر والثيمات (${items.length})</span>
            ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" id="adm-new-item">＋ إضافة عنصر جديد</button>` : ''}
          </div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead><tr><th>العنصر</th><th>القسم</th><th>الندرة</th><th>السعر</th><th>المبيعات</th><th>الحالة</th><th>إجراءات</th></tr></thead>
              <tbody>
                ${items.map(it => `
                  <tr>
                    <td><strong>${escapeHtml(it.icon)} ${escapeHtml(it.name)}</strong><div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(it.description).slice(0, 60)}</div></td>
                    <td>${CATEGORY_LABELS[it.category] || it.category}</td>
                    <td><span class="rarity-${escapeHtml(it.rarity)}">${RARITY_LABELS[it.rarity] || it.rarity}</span></td>
                    <td><strong style="color:var(--coin);">${it.is_free ? 'مجاني' : `🪙 ${it.price}`}</strong></td>
                    <td>${formatNumber(it.sales_count)}</td>
                    <td>${it.is_active ? '<span class="badge badge-success">معروض</span>' : '<span class="badge badge-danger">مخفي</span>'}</td>
                    <td>
                      <div class="table-actions">
                        ${isAdmin() ? `<button type="button" class="btn btn-secondary btn-sm" data-item-price="${it.id}" data-cur="${it.price}">السعر</button>` : ''}
                        ${isAdmin() ? `<button type="button" class="btn btn-ghost btn-sm" data-item-toggle="${it.id}" data-active="${it.is_active ? '1' : '0'}">${it.is_active ? 'إخفاء' : 'إظهار'}</button>` : ''}
                        ${isAdmin() ? `<button type="button" class="btn btn-danger btn-sm" data-item-del="${it.id}">حذف</button>` : ''}
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `);
        const root = body();
        root.querySelector('#adm-new-item')?.addEventListener('click', () => openModal({
          title: '＋ إضافة عنصر للمتجر',
          bodyHtml: `
            <div class="field"><label>اسم العنصر</label><input id="ai-name" class="input" placeholder="مثال: وسام الإبداع" /></div>
            <div class="field"><label>الوصف</label><input id="ai-desc" class="input" /></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="field"><label>القسم</label><select id="ai-cat" class="select"><option value="badge">شارة</option><option value="gift">هدية</option><option value="name_color">لون اسم</option><option value="frame">إطار</option><option value="bubble">فقاعة</option></select></div>
              <div class="field"><label>الندرة</label><select id="ai-rarity" class="select"><option value="common">عادي</option><option value="rare">نادر</option><option value="epic">مميز</option><option value="legendary">أسطوري</option></select></div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="field"><label>السعر (0 = مجاني)</label><input id="ai-price" type="number" class="input" value="120" min="0" /></div>
              <div class="field"><label>الأيقونة / الرمز</label><input id="ai-icon" class="input" value="🏅" /></div>
            </div>
            <div class="field"><label>اللون (لألوان الأسماء فقط)</label><input id="ai-color" type="color" value="#14b8a6" /></div>
          `,
          footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="ai-save">إضافة للمتجر</button>`,
          onMount: (el, close) => {
            el.querySelector('#ai-save').onclick = async () => {
              const cat = el.querySelector('#ai-cat').value;
              const icon = el.querySelector('#ai-icon').value;
              const color = el.querySelector('#ai-color').value;
              const pd = cat === 'name_color' ? { color } : cat === 'badge' ? { symbol: icon } : cat === 'gift' ? { rewardPercent: 75 } : cat === 'frame' ? { cssClass: 'frame-emerald', color } : { cssClass: 'bubble-emerald' };
              try {
                await api('/admin/store', {
                  method: 'POST',
                  body: {
                    name: el.querySelector('#ai-name').value,
                    description: el.querySelector('#ai-desc').value,
                    category: cat,
                    rarity: el.querySelector('#ai-rarity').value,
                    price: Number(el.querySelector('#ai-price').value),
                    icon,
                    preview_data: pd
                  }
                });
                toast('تم إضافة العنصر إلى المتجر', 'success');
                close();
                loadTab();
              } catch (err) { toast(err.message, 'error'); }
            };
          }
        }));
        root.querySelectorAll('[data-item-price]').forEach(btn => {
          btn.onclick = () => openModal({
            title: 'تعديل سعر العنصر',
            bodyHtml: `<div class="field"><label>السعر الجديد بالعملات</label><input id="np-val" type="number" class="input" min="0" value="${btn.dataset.cur}" /></div>`,
            footerHtml: `<button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button><button type="button" class="btn btn-primary" id="np-save">حفظ</button>`,
            onMount: (el, close) => {
              el.querySelector('#np-save').onclick = async () => {
                await api(`/admin/store/${btn.dataset.itemPrice}`, { method: 'PATCH', body: { price: Number(el.querySelector('#np-val').value) } });
                toast('تم تحديث السعر', 'success');
                close();
                loadTab();
              };
            }
          });
        });
        root.querySelectorAll('[data-item-toggle]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/admin/store/${btn.dataset.itemToggle}`, { method: 'PATCH', body: { is_active: btn.dataset.active !== '1' } });
            toast('تم تحديث حالة العنصر', 'success');
            loadTab();
          };
        });
        root.querySelectorAll('[data-item-del]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/admin/store/${btn.dataset.itemDel}`, { method: 'DELETE' });
            toast('تم حذف العنصر', 'info');
            loadTab();
          };
        });
      }

      else if (tab === 'themes') {
        shell(`
          <div class="surface-card">
            <h3>🎨 إنشاء ونشر ثيم مخصص جديد</h3>
            <p style="margin:0 0 18px;font-size:0.86rem;color:var(--text-secondary);">صمّم لوحة ألوان جديدة، عاينها مباشرة، ثم انشرها مجاناً أو بسعر في متجر الثيمات ليشتريها الأعضاء.</p>
            <form id="theme-builder-form" style="display:flex;flex-direction:column;gap:16px;">
              <div class="settings-grid">
                <div class="field"><label>اسم الثيم</label><input name="name" class="input" placeholder="مثال: ليل القاهرة" required /></div>
                <div class="field"><label>الوصف</label><input name="description" class="input" placeholder="ثيم مخصص مستوحى من…" /></div>
                <div class="field"><label>النمط</label><select name="mode" class="select"><option value="dark">داكن (ليلي)</option><option value="light">فاتح (نهاري)</option></select></div>
                <div class="field"><label>السعر (0 = مجاني للجميع)</label><input name="price" type="number" class="input" value="250" min="0" /></div>
                <div class="field"><label>الندرة</label><select name="rarity" class="select"><option value="rare">نادر</option><option value="epic">مميز</option><option value="legendary">أسطوري</option><option value="common">عادي</option></select></div>
                <div class="field"><label>الأيقونة</label><input name="icon" class="input" value="🌆" /></div>
              </div>
              <div class="settings-grid">
                <div class="field"><label>خلفية الصفحة</label><div class="color-input-row"><input type="color" name="bg_canvas" value="#11161c" /><span>الخلفية الرئيسية</span></div></div>
                <div class="field"><label>خلفية القوائم والبطاقات</label><div class="color-input-row"><input type="color" name="bg_surface" value="#1a222b" /><span>البطاقات والرسائل</span></div></div>
                <div class="field"><label>اللون الأساسي (Accent)</label><div class="color-input-row"><input type="color" name="accent" value="#14b8a6" /><span>الأزرار والتحديد</span></div></div>
                <div class="field"><label>لون العملات (Coin)</label><div class="color-input-row"><input type="color" name="coin" value="#e6b44c" /><span>الرصيد والهدايا</span></div></div>
                <div class="field"><label>لون النص الأساسي</label><div class="color-input-row"><input type="color" name="text_primary" value="#edf2f7" /><span>الخطوط</span></div></div>
                <div class="field"><label>لون رسائلي</label><div class="color-input-row"><input type="color" name="msg_own_bg" value="#133a3a" /><span>فقاعة المرسل</span></div></div>
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary" id="tb-preview-btn">👁️ معاينة لحظية</button>
                <button type="button" class="btn btn-ghost" id="tb-reset-btn">إعادة ضبط المعاينة</button>
                <button type="submit" class="btn btn-primary" ${!isAdmin() ? 'disabled' : ''}>نشر الثيم في المتجر</button>
              </div>
            </form>
          </div>
        `);
        const form = body().querySelector('#theme-builder-form');
        const buildThemePayload = () => {
          const fd = new FormData(form);
          const mode = fd.get('mode');
          const bgCanvas = fd.get('bg_canvas');
          const bgSurface = fd.get('bg_surface');
          const accent = fd.get('accent');
          const coin = fd.get('coin');
          const textPrimary = fd.get('text_primary');
          const msgOwn = fd.get('msg_own_bg');
          return {
            name: fd.get('name') || 'ثيم مخصص',
            description: fd.get('description') || 'ثيم من تصميم إدارة المجلس',
            category: 'theme',
            price: Number(fd.get('price')) || 0,
            rarity: fd.get('rarity'),
            icon: fd.get('icon') || '🎨',
            preview_data: {
              mode,
              swatches: [bgCanvas, bgSurface, accent, coin],
              vars: {
                '--bg-canvas': bgCanvas,
                '--bg-rail': bgCanvas,
                '--bg-sidebar': bgSurface,
                '--bg-surface': bgSurface,
                '--bg-elevated': bgSurface,
                '--bg-hover': mode === 'light' ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)',
                '--bg-input': bgCanvas,
                '--text-primary': textPrimary,
                '--text-secondary': mode === 'light' ? '#4b5563' : '#9ca3af',
                '--text-muted': mode === 'light' ? '#6b7280' : '#6c7c8e',
                '--border-subtle': mode === 'light' ? 'rgba(0,0,0,0.1)' : 'rgba(255,255,255,0.08)',
                '--border-strong': mode === 'light' ? 'rgba(0,0,0,0.2)' : 'rgba(255,255,255,0.16)',
                '--accent': accent,
                '--accent-hover': accent,
                '--accent-soft': `${accent}26`,
                '--accent-contrast': mode === 'light' ? '#ffffff' : '#0b1116',
                '--coin': coin,
                '--coin-soft': `${coin}24`,
                '--msg-own-bg': msgOwn,
                '--msg-own-text': textPrimary
              }
            }
          };
        };
        form.querySelector('#tb-preview-btn').onclick = () => {
          applyThemeObject(buildThemePayload());
          toast('تم تطبيق معاينة الثيم مؤقتاً', 'info');
        };
        form.querySelector('#tb-reset-btn').onclick = () => applyActiveUserTheme();
        form.onsubmit = async (e) => {
          e.preventDefault();
          try {
            await api('/admin/store', { method: 'POST', body: buildThemePayload() });
            applyActiveUserTheme();
            toast('تم نشر الثيم بنجاح في المتجر واستوديو الثيمات 🎉', 'success');
            form.reset();
          } catch (err) { toast(err.message, 'error'); }
        };
      }

      else if (tab === 'settings') {
        let subTab = state.settingsSubTab || 'general';
        let deviceSearch = '';
        let deviceFilter = 'all';
        let devicesCache = null;

        const subNavHtml = () => `
          <div class="settings-subnav" role="tablist">
            <button type="button" class="settings-subtab ${subTab === 'general' ? 'active' : ''}" data-settings-sub="general">
              ⚙️ إعدادات الموقع
            </button>
            <button type="button" class="settings-subtab ${subTab === 'devices' ? 'active' : ''}" data-settings-sub="devices">
              📱 أجهزة الحسابات والثقة
            </button>
          </div>
        `;

        const bindSubNav = () => {
          const root = body();
          root?.querySelectorAll('[data-settings-sub]').forEach(btn => {
            btn.onclick = () => {
              subTab = btn.dataset.settingsSub;
              state.settingsSubTab = subTab;
              renderSettingsSubTab();
            };
          });
        };

        const deviceIcon = (type) => {
          if (type === 'mobile') return '📱';
          if (type === 'tablet') return '📟';
          if (type === 'desktop') return '💻';
          return '🖥️';
        };

        const renderDevicesSubPage = async () => {
          if (!devicesCache) {
            shell(`${subNavHtml()}<p style="color:var(--text-muted);">جاري تحميل سجل الأجهزة والحسابات…</p>`);
            bindSubNav();
          }

          let data = null;
          try {
            const params = new URLSearchParams();
            if (deviceFilter && deviceFilter !== 'all') params.set('filter', deviceFilter);
            if (deviceSearch.trim()) params.set('q', deviceSearch.trim());
            const qs = params.toString();
            data = await api(`/admin/devices${qs ? `?${qs}` : ''}`);
            devicesCache = data;
          } catch (err) {
            shell(`${subNavHtml()}<div class="surface-card"><p style="color:var(--danger);margin:0;">تعذر تحميل الأجهزة: ${escapeHtml(err.message)}</p></div>`);
            bindSubNav();
            return;
          }

          const s = data.summary || {};
          const accounts = data.accounts || [];
          const bannedDevices = data.banned_devices || [];

          const migrationBanner = data.migration_required ? `
            <div class="surface-card device-migration-banner">
              <strong>⚠️ يلزم تفعيل جدول الأجهزة في قاعدة البيانات أولاً</strong>
              <p>شغّل ملف الترحيل <code>supabase/migrations/20261225_banned_devices.sql</code> في لوحة Supabase → SQL Editor لتفعيل تسجيل الأجهزة وحظر بصمة الجهاز.</p>
            </div>
          ` : data.banned_migration_required ? `
            <div class="surface-card device-migration-banner">
              <strong>⚠️ لتفعيل حظر بصمة الجهاز بالكامل</strong>
              <p>شغّل ملف الترحيل <code>supabase/migrations/20261225_banned_devices.sql</code> في لوحة Supabase → SQL Editor لحظر الأجهزة المطرودة ومنع دخولها بحساب جديد أو قديم.</p>
            </div>
          ` : '';

          const shortFp = (fp) => fp ? `${fp.slice(0, 12)}…` : '';

          const accountsHtml = accounts.length ? accounts.map(acc => {
            const u = acc.user;
            const isMulti = acc.device_count > 1;
            const countBadgeCls = acc.device_count === 0 ? 'badge-member' : isMulti ? 'badge-danger' : 'badge-success';
            const countLabel = acc.device_count === 0
              ? 'لا توجد أجهزة مسجلة'
              : acc.device_count === 1
                ? 'جهاز واحد (1)'
                : acc.device_count === 2
                  ? 'جهازان (2)'
                  : `${formatNumber(acc.device_count)} أجهزة`;

            return `
              <div class="device-account-card ${isMulti ? 'is-multi' : ''}">
                <div class="device-account-head">
                  <div class="device-account-user">
                    ${renderAvatar(u, 'avatar-sm', true, u.online)}
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <strong>${escapeHtml(u.display_name)}</strong>
                        <span class="badge badge-${escapeHtml(u.role)}">${ROLE_LABELS[u.role] || u.role}</span>
                      </div>
                      <span class="device-account-sub">@${escapeHtml(u.username)} • ${escapeHtml(u.email || '')}</span>
                    </div>
                  </div>
                  <div class="device-account-badges">
                    <span class="badge ${countBadgeCls}">${isMulti ? '⚠️ ' : '📱 '}${countLabel}</span>
                    ${acc.banned_count > 0 ? `<span class="badge badge-danger">🚫 ${formatNumber(acc.banned_count)} محظور</span>` : ''}
                    ${acc.trusted_count > 0 ? `<span class="badge badge-success">✓ ${formatNumber(acc.trusted_count)} موثوق</span>` : ''}
                    ${acc.untrusted_count > 0 ? `<span class="badge badge-warning">${formatNumber(acc.untrusted_count)} غير موثوق</span>` : ''}
                  </div>
                </div>

                ${acc.devices.length ? `
                  <div class="table-wrap device-table-wrap">
                    <table class="admin-table device-table">
                      <thead>
                        <tr>
                          <th>اسم الجهاز والبصمة</th>
                          <th>الموقع</th>
                          <th>الدخول / آخر ظهور</th>
                          <th>الحالة والثقة</th>
                          <th>إجراءات</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${acc.devices.map(d => `
                          <tr class="${(d.is_revoked || d.is_device_banned) ? 'device-row-revoked' : ''}">
                            <td>
                              <div class="device-name-cell">
                                <span class="device-type-icon" aria-hidden="true">${deviceIcon(d.device_type)}</span>
                                <div>
                                  <strong>${escapeHtml(d.device_name)}</strong>
                                  <div class="device-meta-sub">
                                    ${escapeHtml([d.os, d.browser].filter(Boolean).join(' • ') || 'غير محدد')}
                                    ${d.ip_address ? ` • <span dir="ltr" class="cp-mono">${escapeHtml(d.ip_address)}</span>` : ''}
                                  </div>
                                  <div class="device-meta-sub" dir="ltr" style="font-size:0.7rem;">
                                    ${d.fingerprint_hash ? `<span title="${escapeHtml(d.fingerprint_hash)}">🔑 ${escapeHtml(shortFp(d.fingerprint_hash))}</span>` : `<span>🔑 ${escapeHtml(shortFp(d.device_key))}</span>`}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span class="device-location-cell">📍 ${escapeHtml(d.location || 'غير معروف')}</span>
                            </td>
                            <td>
                              <div style="font-size:0.82rem;font-weight:600;">${formatNumber(d.login_count)} مرة</div>
                              <div class="device-meta-sub">${formatDateTime(d.last_seen)}</div>
                            </td>
                            <td>
                              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                ${d.is_device_banned
                                  ? `<span class="badge badge-danger">🚫 محظور بالبصمة</span>`
                                  : d.is_trusted
                                    ? `<span class="badge badge-success">✓ موثوق</span>`
                                    : `<span class="badge badge-warning">⚠ غير موثوق</span>`}
                                ${d.is_revoked && !d.is_device_banned ? `<span class="badge badge-danger">تم الطرد</span>` : ''}
                              </div>
                              ${d.is_device_banned && d.ban_reason ? `<div class="device-meta-sub" style="color:var(--danger);">${escapeHtml(d.ban_reason)}</div>` : ''}
                              ${d.is_trusted && d.trusted_by_name && !d.is_device_banned ? `<div class="device-meta-sub">بواسطة: ${escapeHtml(d.trusted_by_name)}</div>` : ''}
                            </td>
                            <td>
                              ${isAdmin() ? `
                                <div class="table-actions">
                                  ${!d.is_device_banned ? `
                                    <button type="button" class="btn ${d.is_trusted ? 'btn-secondary' : 'btn-primary'} btn-sm" data-dev-trust="${d.id}" data-trusted="${d.is_trusted ? '1' : '0'}">
                                      ${d.is_trusted ? 'إلغاء الثقة' : 'توثيق ✓'}
                                    </button>
                                    <button type="button" class="btn btn-danger btn-sm" data-dev-revoke="${d.id}" data-dev-name="${escapeHtml(d.device_name)}" data-dev-user="${escapeHtml(u.display_name)}">طرد وحظر</button>
                                  ` : `
                                    <button type="button" class="btn btn-primary btn-sm" data-dev-unban="${d.id}" data-dev-name="${escapeHtml(d.device_name)}">فك حظر الجهاز</button>
                                  `}
                                  <button type="button" class="btn btn-ghost btn-sm" data-dev-del="${d.id}" title="حذف سجل الجهاز">🗑</button>
                                </div>
                              ` : '—'}
                            </td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                ` : `
                  <p class="device-empty-note">لم يتم تسجيل دخول أجهزة لهذا الحساب بعد (سيُضاف تلقائياً مع أول دخول أو نشاط).</p>
                `}
              </div>
            `;
          }).join('') : `
            <div class="surface-card" style="text-align:center;color:var(--text-muted);padding:32px;">
              لا توجد حسابات مطابقة للبحث أو الفلتر الحالي.
            </div>
          `;

          const bannedListHtml = bannedDevices.length ? `
            <div class="surface-card" style="margin-top:18px;">
              <h3 style="margin:0 0 12px;">🚫 الأجهزة المحظورة ببصمة الجهاز (${formatNumber(bannedDevices.length)})</h3>
              <div class="table-wrap device-table-wrap">
                <table class="admin-table device-table">
                  <thead>
                    <tr>
                      <th>الجهاز والبصمة</th>
                      <th>الحساب المرتبط</th>
                      <th>السبب والمدة</th>
                      <th>تاريخ الحظر</th>
                      <th>إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${bannedDevices.map(b => `
                      <tr>
                        <td>
                          <strong>${escapeHtml(b.device_name)}</strong>
                          <div class="device-meta-sub" dir="ltr">
                            ${b.fingerprint_hash ? `🔑 ${escapeHtml(shortFp(b.fingerprint_hash))}` : ''}
                            ${b.ip_address ? ` • IP: ${escapeHtml(b.ip_address)}` : ''}
                          </div>
                        </td>
                        <td>
                          ${b.banned_user_name ? `<strong>${escapeHtml(b.banned_user_name)}</strong><div class="device-meta-sub">@${escapeHtml(b.banned_user_username || '')}</div>` : '—'}
                        </td>
                        <td>
                          <div>${escapeHtml(b.reason)}</div>
                          <div class="device-meta-sub">${b.banned_until ? `مؤقت حتى ${formatDateTime(b.banned_until)}` : 'حظر دائم على الجهاز'}</div>
                        </td>
                        <td>
                          <div>${formatDateTime(b.created_at)}</div>
                          ${b.banned_by_name ? `<div class="device-meta-sub">بواسطة: ${escapeHtml(b.banned_by_name)}</div>` : ''}
                        </td>
                        <td>
                          ${isAdmin() ? `<button type="button" class="btn btn-primary btn-sm" data-ban-lift="${b.id}" data-dev-name="${escapeHtml(b.device_name)}">فك الحظر</button>` : '—'}
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : '';

          shell(`
            ${subNavHtml()}
            ${migrationBanner}

            <div class="kpi-grid" style="margin-bottom:16px;">
              <div class="kpi-card"><span class="kpi-label">إجمالي الحسابات</span><strong class="kpi-value">${formatNumber(s.total_accounts)}</strong></div>
              <div class="kpi-card"><span class="kpi-label">حسابات دخل عليها أكثر من جهاز</span><strong class="kpi-value ${s.multi_device_accounts > 0 ? 'danger' : ''}">${formatNumber(s.multi_device_accounts)}</strong></div>
              <div class="kpi-card"><span class="kpi-label">إجمالي الأجهزة المسجلة</span><strong class="kpi-value accent">${formatNumber(s.total_devices)}</strong></div>
              <div class="kpi-card"><span class="kpi-label">أجهزة موثوقة</span><strong class="kpi-value" style="color:var(--success);">${formatNumber(s.trusted_devices)}</strong></div>
              <div class="kpi-card"><span class="kpi-label">أجهزة محظورة بالبصمة</span><strong class="kpi-value ${s.banned_devices_count > 0 ? 'danger' : ''}">${formatNumber(s.banned_devices_count || 0)}</strong></div>
            </div>

            <div class="surface-card" style="margin-bottom:16px;">
              <div class="device-toolbar">
                <form id="dev-search-form" class="device-search-form">
                  <input id="dev-search-input" class="input" type="search" placeholder="ابحث بالاسم، @username، اسم الجهاز، البصمة، الموقع أو IP…" value="${escapeHtml(deviceSearch)}" />
                  <button type="submit" class="btn btn-secondary btn-sm">بحث</button>
                </form>
                <div class="device-toolbar-right">
                  <div class="filter-bar">
                    ${[
                      { id: 'all', label: 'الكل' },
                      { id: 'banned', label: `محظورة بالبصمة (${formatNumber(s.banned_devices_count || 0)})` },
                      { id: 'multi', label: `أكثر من جهاز (${formatNumber(s.multi_device_accounts)})` },
                      { id: 'untrusted', label: 'غير موثوقة' },
                      { id: 'trusted', label: 'موثوقة' },
                      { id: 'active_devices', label: 'لها أجهزة فقط' }
                    ].map(f => `<button type="button" class="filter-pill ${deviceFilter === f.id ? 'active' : ''}" data-dev-filter="${f.id}">${f.label}</button>`).join('')}
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" id="dev-refresh-btn">🔄 تحديث</button>
                </div>
              </div>
            </div>

            <div class="device-accounts-list">
              ${accountsHtml}
            </div>
            ${bannedListHtml}
          `);

          bindSubNav();
          const root = body();
          root.querySelector('#dev-search-form')?.addEventListener('submit', (e) => {
            e.preventDefault();
            deviceSearch = root.querySelector('#dev-search-input')?.value || '';
            renderDevicesSubPage();
          });
          root.querySelector('#dev-refresh-btn')?.addEventListener('click', () => {
            renderDevicesSubPage();
          });
          root.querySelectorAll('[data-dev-filter]').forEach(btn => {
            btn.onclick = () => {
              deviceFilter = btn.dataset.devFilter;
              renderDevicesSubPage();
            };
          });
          root.querySelectorAll('[data-dev-trust]').forEach(btn => {
            btn.onclick = async () => {
              const id = Number(btn.dataset.devTrust);
              const nextTrusted = btn.dataset.trusted !== '1';
              try {
                await api(`/admin/devices/${id}`, { method: 'PATCH', body: { is_trusted: nextTrusted } });
                toast(nextTrusted ? 'تم توثيق الجهاز بنجاح ✓' : 'تم إلغاء الثقة عن الجهاز', nextTrusted ? 'success' : 'info');
                renderDevicesSubPage();
              } catch (err) {
                toast(err.message, 'error');
              }
            };
          });
          root.querySelectorAll('[data-dev-revoke]').forEach(btn => {
            btn.onclick = () => {
              const id = Number(btn.dataset.devRevoke);
              const name = btn.dataset.devName || 'هذا الجهاز';
              const ownerName = btn.dataset.devUser || 'المستخدم';
              openModal({
                title: `🚫 طرد وحظر بصمة الجهاز`,
                bodyHtml: `
                  <p style="margin:0 0 12px;font-size:0.9rem;color:var(--text-secondary);line-height:1.6;">
                    سيتم طرد <strong>${escapeHtml(name)}</strong> (حساب: <strong>${escapeHtml(ownerName)}</strong>) وحظر بصمة الجهاز نفسه، بحيث <strong>لا يستطيع الدخول مجدداً لا بحساب قديم ولا بحساب جديد</strong>.
                  </p>
                  <div class="field">
                    <label>مدة الحظر</label>
                    <select id="dev-ban-duration" class="select">
                      <option value="permanent" selected>حظر دائم على الجهاز</option>
                      <option value="1440">حظر مؤقت — يوم واحد</option>
                      <option value="4320">حظر مؤقت — 3 أيام</option>
                      <option value="10080">حظر مؤقت — أسبوع</option>
                      <option value="43200">حظر مؤقت — شهر</option>
                    </select>
                  </div>
                  <div class="field" style="margin-top:10px;">
                    <label>سبب الحظر</label>
                    <input id="dev-ban-reason" type="text" class="input" value="تم طرد وحظر هذا الجهاز لمخالفة القوانين" maxlength="200" />
                  </div>
                `,
                footerHtml: `
                  <button type="button" class="btn btn-ghost" data-close-modal>إلغاء</button>
                  <button type="button" class="btn btn-danger" id="dev-ban-confirm">تأكيد الطرد والحظر</button>
                `,
                onMount: (el, close) => {
                  el.querySelector('#dev-ban-confirm').onclick = async () => {
                    const reason = el.querySelector('#dev-ban-reason').value.trim() || 'تم طرد وحظر هذا الجهاز';
                    const dur = el.querySelector('#dev-ban-duration').value;
                    const payload = { reason, ban_device: true };
                    if (dur !== 'permanent') payload.ban_minutes = Number(dur);
                    try {
                      const res = await api(`/admin/devices/${id}/revoke`, { method: 'POST', body: payload });
                      if (res?.banned_migration_required) {
                        toast('تم طرد الجهاز — شغّل ملف 20261225_banned_devices.sql لتفعيل حظر البصمة', 'warning', 5500);
                      } else {
                        toast(`تم طرد وحظر بصمة «${name}» نهائياً 🚫`, 'success', 4500);
                      }
                      close();
                      renderDevicesSubPage();
                    } catch (err) {
                      toast(err.message, 'error');
                    }
                  };
                }
              });
            };
          });
          root.querySelectorAll('[data-dev-unban]').forEach(btn => {
            btn.onclick = async () => {
              const id = Number(btn.dataset.devUnban);
              const name = btn.dataset.devName || 'الجهاز';
              try {
                await api(`/admin/devices/${id}/unban`, { method: 'POST' });
                toast(`تم فك الحظر عن بصمة «${name}» بنجاح`, 'success');
                renderDevicesSubPage();
              } catch (err) {
                toast(err.message, 'error');
              }
            };
          });
          root.querySelectorAll('[data-ban-lift]').forEach(btn => {
            btn.onclick = async () => {
              const banId = Number(btn.dataset.banLift);
              const name = btn.dataset.devName || 'الجهاز';
              try {
                await api(`/admin/banned-devices/${banId}`, { method: 'DELETE' });
                toast(`تم فك الحظر عن «${name}» بنجاح`, 'success');
                renderDevicesSubPage();
              } catch (err) {
                toast(err.message, 'error');
              }
            };
          });
          root.querySelectorAll('[data-dev-del]').forEach(btn => {
            btn.onclick = async () => {
              const id = Number(btn.dataset.devDel);
              try {
                await api(`/admin/devices/${id}`, { method: 'DELETE' });
                toast('تم حذف سجل الجهاز', 'info');
                renderDevicesSubPage();
              } catch (err) {
                toast(err.message, 'error');
              }
            };
          });
        };

        const renderGeneralSubPage = async () => {
          const { settings } = await api('/admin/settings');
          shell(`
            ${subNavHtml()}
            <form id="adm-settings-form" style="display:flex;flex-direction:column;gap:18px;">
              <div class="surface-card">
                <h3>⚙️ الهوية والإعدادات العامة</h3>
                <div class="settings-grid">
                  <div class="field"><label>اسم الموقع</label><input name="site_name" class="input" value="${escapeHtml(settings.site_name)}" /></div>
                  <div class="field"><label>الشعار اللفظي</label><input name="site_tagline" class="input" value="${escapeHtml(settings.site_tagline)}" /></div>
                  <div class="field" style="grid-column:1/-1;"><label>شريط الإعلان العلوي</label><input name="announcement" class="input" value="${escapeHtml(settings.announcement)}" /></div>
                </div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:14px;">
                  <label class="toggle-row"><div><strong>إظهار شريط الإعلان</strong><span>يعرض الشريط أعلى الدردشة</span></div><span class="switch"><input type="checkbox" name="announcement_enabled" ${settings.announcement_enabled === '1' ? 'checked' : ''} /><span class="switch-slider"></span></span></label>
                  <label class="toggle-row"><div><strong>السماح بالتسجيل الجديد</strong><span>فتح أو إغلاق إنشاء الحسابات</span></div><span class="switch"><input type="checkbox" name="allow_registration" ${settings.allow_registration === '1' ? 'checked' : ''} /><span class="switch-slider"></span></span></label>
                  <label class="toggle-row"><div><strong>وضع الصيانة</strong><span>حصر الدخول للإدارة فقط</span></div><span class="switch"><input type="checkbox" name="maintenance_mode" ${settings.maintenance_mode === '1' ? 'checked' : ''} /><span class="switch-slider"></span></span></label>
                </div>
              </div>

              <div class="surface-card">
                <h3>🪙 اقتصاد العملات والمكافآت</h3>
                <div class="settings-grid">
                  <div class="field"><label>عملات كل رسالة</label><input name="coins_per_message" type="number" class="input" value="${escapeHtml(settings.coins_per_message)}" /></div>
                  <div class="field"><label>فترة التهدئة بين المكافآت (ثانية)</label><input name="message_coin_cooldown_sec" type="number" class="input" value="${escapeHtml(settings.message_coin_cooldown_sec)}" /></div>
                  <div class="field"><label>المكافأة اليومية الأساسية</label><input name="daily_bonus_base" type="number" class="input" value="${escapeHtml(settings.daily_bonus_base)}" /></div>
                  <div class="field"><label>زيادة السلسلة اليومية</label><input name="daily_streak_bonus" type="number" class="input" value="${escapeHtml(settings.daily_streak_bonus)}" /></div>
                  <div class="field"><label>مكافأة التسجيل الجديد</label><input name="signup_bonus" type="number" class="input" value="${escapeHtml(settings.signup_bonus)}" /></div>
                  <div class="field"><label>رسوم التحويل (%)</label><input name="transfer_fee_percent" type="number" class="input" min="0" max="50" value="${escapeHtml(settings.transfer_fee_percent)}" /></div>
                </div>
              </div>

              <div class="surface-card">
                <h3>💳 محافظ شراء العملات (مصر)</h3>
                <div class="settings-grid">
                  <div class="field">
                    <label>رقم محفظة فودافون كاش</label>
                    <input name="vodafone_cash_number" type="tel" dir="ltr" class="input cp-mono" value="${escapeHtml(settings.vodafone_cash_number || '01033757279')}" placeholder="01033757279" />
                  </div>
                  <div class="field">
                    <label>رقم محفظة أورنج كاش</label>
                    <input name="orange_cash_number" type="tel" dir="ltr" class="input cp-mono" value="${escapeHtml(settings.orange_cash_number || '01210307569')}" placeholder="01210307569" />
                  </div>
                </div>
                <div style="margin-top:14px;">
                  <label class="toggle-row">
                    <div><strong>تفعيل شراء العملات من المتجر</strong><span>السماح للأعضاء بإرسال طلبات شحن جديدة بالاسكرين شوت</span></div>
                    <span class="switch"><input type="checkbox" name="coin_purchase_enabled" ${settings.coin_purchase_enabled !== '0' ? 'checked' : ''} /><span class="switch-slider"></span></span>
                  </label>
                </div>
              </div>

              <div style="display:flex;gap:10px;justify-content:flex-end;">
                <button type="submit" class="btn btn-primary" ${!isAdmin() ? 'disabled' : ''}>حفظ وتطبيق الإعدادات فوراً</button>
              </div>
            </form>

            <div class="surface-card" style="margin-top:18px;">
              <h3>📢 بث إعلان فوري لكل المتصلين</h3>
              <form id="adm-broadcast-form" style="display:flex;gap:10px;">
                <input name="content" class="input" placeholder="اكتب إعلاناً ليصل كتنبيه فوري لجميع المستخدمين المتصلين…" required />
                <button type="submit" class="btn btn-coin" ${!isAdmin() ? 'disabled' : ''}>إرسال البث</button>
              </form>
            </div>
          `);
          bindSubNav();
          const root = body();
          root.querySelector('#adm-settings-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const form = e.target;
            const submitBtn = form.querySelector('button[type="submit"]');
            const fd = new FormData(form);
            const payload = {};
            for (const [k, v] of fd.entries()) payload[k] = v;
            payload.announcement_enabled = form.announcement_enabled.checked ? '1' : '0';
            payload.allow_registration = form.allow_registration.checked ? '1' : '0';
            payload.maintenance_mode = form.maintenance_mode.checked ? '1' : '0';
            payload.coin_purchase_enabled = form.coin_purchase_enabled.checked ? '1' : '0';
            const vfCheck = normalizeEgyptianPhone(payload.vodafone_cash_number);
            if (!vfCheck.valid) return toast(`فودافون كاش: ${vfCheck.error}`, 'error');
            const orCheck = normalizeEgyptianPhone(payload.orange_cash_number);
            if (!orCheck.valid) return toast(`أورنج كاش: ${orCheck.error}`, 'error');
            payload.vodafone_cash_number = vfCheck.phone;
            payload.orange_cash_number = orCheck.phone;
            if (submitBtn) submitBtn.disabled = true;
            try {
              const res = await api('/admin/settings', { method: 'PATCH', body: payload });
              if (res.public_settings) {
                state.settings = { ...state.settings, ...res.public_settings };
                state.announcementDismissed = false;
                document.title = `${state.settings.site_name || 'مجلس'} — منصة دردشة عربية متكاملة`;
              }
              toast('تم حفظ وتطبيق إعدادات الموقع فوراً', 'success');
              triggerRender('chrome');
            } catch (err) {
              toast(err.message, 'error');
            } finally {
              if (submitBtn) submitBtn.disabled = false;
            }
          });
          root.querySelector('#adm-broadcast-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const inp = e.target.content;
            try {
              await api('/admin/broadcast', { method: 'POST', body: { content: inp.value } });
              inp.value = '';
              toast('تم بث الإعلان لجميع المتصلين 📢', 'success');
            } catch (err) { toast(err.message, 'error'); }
          });
        };

        const renderSettingsSubTab = async () => {
          if (subTab === 'devices') await renderDevicesSubPage();
          else await renderGeneralSubPage();
        };

        await renderSettingsSubTab();
      }

      else if (tab === 'moderation') {
        const [{ reports }, { messages }] = await Promise.all([
          api('/admin/reports'),
          api('/admin/messages')
        ]);
        shell(`
          <div class="surface-card" style="margin-bottom:18px;">
            <h3>⚑ قائمة البلاغات (${reports.length})</h3>
            <div class="table-wrap">
              <table class="admin-table">
                <thead><tr><th>المبلِّغ</th><th>السبب</th><th>التفاصيل</th><th>الحالة</th><th>إجراء</th></tr></thead>
                <tbody>
                  ${reports.map(r => `
                    <tr>
                      <td>${escapeHtml(r.reporter_name || '—')}</td>
                      <td><strong>${escapeHtml(r.reason)}</strong>${r.reported_name ? `<div style="font-size:0.74rem;color:var(--text-muted);">ضد: ${escapeHtml(r.reported_name)}</div>` : ''}</td>
                      <td>${escapeHtml(r.details || r.message_content || '—')}</td>
                      <td><span class="badge ${r.status === 'pending' ? 'badge-warning' : r.status === 'resolved' ? 'badge-success' : 'badge-member'}">${r.status === 'pending' ? 'معلق' : r.status === 'resolved' ? 'تم الحل' : 'مرفوض'}</span></td>
                      <td>
                        ${r.status === 'pending' ? `
                          <div class="table-actions">
                            <button type="button" class="btn btn-primary btn-sm" data-rep-act="${r.id}" data-status="resolved">قبول وحل</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-rep-act="${r.id}" data-status="dismissed">تجاهل</button>
                          </div>
                        ` : '—'}
                      </td>
                    </tr>
                  `).join('') || '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);">لا توجد بلاغات</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="surface-card">
            <h3>💬 أحدث الرسائل في الموقع (إشراف سريع)</h3>
            <div class="table-wrap">
              <table class="admin-table">
                <thead><tr><th>الكاتب</th><th>الغرفة</th><th>الرسالة</th><th>التوقيت</th><th>حذف</th></tr></thead>
                <tbody>
                  ${messages.slice(0, 20).map(m => `
                    <tr>
                      <td><strong>${escapeHtml(m.display_name)}</strong></td>
                      <td>${escapeHtml(m.room_name || 'خاصة')}</td>
                      <td style="max-width:340px;">${escapeHtml(m.content).slice(0, 120)}</td>
                      <td style="white-space:nowrap;">${formatDateTime(m.created_at)}</td>
                      <td><button type="button" class="btn btn-danger btn-sm" data-mod-del="${m.id}">حذف</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `);
        const root = body();
        root.querySelectorAll('[data-rep-act]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/admin/reports/${btn.dataset.repAct}`, { method: 'PATCH', body: { status: btn.dataset.status } });
            toast('تم تحديث حالة البلاغ', 'success');
            loadTab();
          };
        });
        root.querySelectorAll('[data-mod-del]').forEach(btn => {
          btn.onclick = async () => {
            await api(`/messages/${btn.dataset.modDel}`, { method: 'DELETE' });
            toast('تم حذف الرسالة', 'info');
            loadTab();
          };
        });
      }

      else if (tab === 'logs') {
        const { logs } = await api('/admin/logs');
        shell(`
          <div class="table-wrap">
            <table class="admin-table">
              <thead><tr><th>الوقت</th><th>المنفّذ</th><th>العملية</th><th>الهدف</th><th>التفاصيل</th></tr></thead>
              <tbody>
                ${logs.map(l => `
                  <tr>
                    <td style="white-space:nowrap;">${formatDateTime(l.created_at)}</td>
                    <td><strong>${escapeHtml(l.actor_name || 'النظام')}</strong></td>
                    <td><span class="badge badge-vip">${escapeHtml(l.action)}</span></td>
                    <td>${escapeHtml(l.target_type)} #${escapeHtml(l.target_id)}</td>
                    <td style="font-size:0.78rem;color:var(--text-muted);max-width:300px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(l.details)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `);
      }
    } catch (err) {
      shell(`<div class="auth-error">${escapeHtml(err.message)}</div>`);
    }
  }

  await loadTab();
}
