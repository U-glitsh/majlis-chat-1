import { api } from '../api.js';
import { state, triggerRender, setLocalCoins, applyLocalItemState } from '../state.js';
import { applyActiveUserTheme, startThemePreview } from '../theme.js';
import { escapeHtml, formatNumber, RARITY_LABELS, toast } from '../ui.js';

let themesCache = null;

export function resetThemesCache() {
  themesCache = null;
}

export async function renderThemesView(container) {
  let themes = themesCache;
  if (!themes && Array.isArray(state.storeItems) && state.storeItems.some(i => i.category === 'theme')) {
    themes = state.storeItems.filter(i => i.category === 'theme');
    themesCache = themes;
  }

  if (!themes || !themes.length) {
    container.innerHTML = `<div class="panel-page"><div class="panel-inner"><p style="color:var(--text-muted);">جاري تحميل استوديو الثيمات…</p></div></div>`;
    try {
      const res = await api('/store/items?category=theme');
      themes = res.items || [];
      themesCache = themes;
      setLocalCoins(res.coins);
      themes.forEach(t => {
        if (t.owned) state.ownedIds.add(t.id);
      });
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
  } else {
    api('/store/items?category=theme').then(res => {
      if (!res || !Array.isArray(res.items)) return;
      themesCache = res.items;
      if (res.coins !== undefined) setLocalCoins(res.coins);
      res.items.forEach(t => {
        if (t.owned) state.ownedIds.add(t.id);
      });
    }).catch(() => {});
  }

  let modeFilter = 'all';

  function draw() {
    const list = themes.filter(t => modeFilter === 'all' || (t.preview_data?.mode || 'dark') === modeFilter);

    container.innerHTML = `
      <div class="panel-page">
        <div class="panel-inner">
          <div class="panel-header">
            <div>
              <h1>🎨 استوديو الثيمات</h1>
              <p>عاين أي ثيم لحظياً على كامل الموقع قبل شرائه أو تفعيله.</p>
            </div>
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="coin-pill" data-coins-text style="font-size:0.95rem;padding:7px 14px;">🪙 ${formatNumber(state.user?.coins)} عملة</span>
              <div class="filter-bar">
                <button type="button" class="filter-pill ${modeFilter === 'all' ? 'active' : ''}" data-mode="all">الكل (${themes.length})</button>
                <button type="button" class="filter-pill ${modeFilter === 'dark' ? 'active' : ''}" data-mode="dark">ليلي</button>
                <button type="button" class="filter-pill ${modeFilter === 'light' ? 'active' : ''}" data-mode="light">نهاري</button>
              </div>
            </div>
          </div>

          <div class="store-grid" style="grid-template-columns:repeat(auto-fill,minmax(290px,1fr));">
            ${list.map(t => {
              const pd = t.preview_data || {};
              const sw = pd.swatches || ['#0d1217', '#171f29', '#14b8a6', '#e6b44c'];
              return `
                <article class="store-card ${t.equipped ? 'equipped' : ''}">
                  <div class="store-card-preview" style="height:130px;background:${escapeHtml(sw[0])};flex-direction:column;gap:10px;">
                    <div class="theme-card-mini-ui" style="background:${escapeHtml(sw[0])};width:86%;height:88px;">
                      <div class="theme-mini-rail" style="background:${escapeHtml(sw[1])};border-left:1px solid rgba(255,255,255,0.08);"></div>
                      <div class="theme-mini-body" style="padding:12px;gap:8px;">
                        <div class="theme-mini-bar" style="background:${escapeHtml(sw[2])};height:10px;width:58%;"></div>
                        <div style="display:flex;flex-direction:column;gap:5px;">
                          <div style="height:12px;width:72%;border-radius:6px;background:${escapeHtml(sw[1])};align-self:flex-start;"></div>
                          <div style="height:12px;width:54%;border-radius:6px;background:${escapeHtml(sw[2])};opacity:0.45;align-self:flex-end;"></div>
                        </div>
                        <div class="theme-mini-pills">
                          <div class="theme-mini-pill" style="background:${escapeHtml(sw[3])};height:8px;max-width:44px;"></div>
                        </div>
                      </div>
                    </div>
                    <span class="rarity-tag rarity-${escapeHtml(t.rarity)}">${pd.mode === 'light' ? '☀️ نهاري' : '🌙 ليلي'} • ${RARITY_LABELS[t.rarity] || t.rarity}</span>
                  </div>

                  <div class="store-card-body">
                    <h3>${escapeHtml(t.icon)} ${escapeHtml(t.name)}</h3>
                    <p>${escapeHtml(t.description)}</p>
                    <div style="display:flex;gap:6px;margin-top:8px;">
                      ${sw.map(hex => `<span title="${escapeHtml(hex)}" style="width:22px;height:22px;border-radius:50%;background:${escapeHtml(hex)};border:1px solid var(--border-strong);"></span>`).join('')}
                    </div>
                  </div>

                  <div class="store-card-footer">
                    <span class="price-tag ${t.is_free ? 'free' : ''}">${t.is_free ? 'مجاني' : `🪙 ${formatNumber(t.price)}`}</span>
                    <div style="display:flex;gap:6px;">
                      <button type="button" class="btn btn-secondary btn-sm" data-theme-preview="${t.id}">معاينة مباشرة</button>
                      ${t.equipped
                        ? `<span class="badge badge-success" style="padding:6px 12px;">مُطبّق ✓</span>`
                        : t.owned
                          ? `<button type="button" class="btn btn-primary btn-sm" data-theme-equip="${t.id}">تطبيق</button>`
                          : `<button type="button" class="btn btn-coin btn-sm" data-theme-buy="${t.id}">شراء</button>`
                      }
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-mode]').forEach(btn => {
      btn.onclick = () => { modeFilter = btn.dataset.mode; draw(); };
    });
    container.querySelectorAll('[data-theme-preview]').forEach(btn => {
      btn.onclick = () => {
        const item = themes.find(x => x.id === Number(btn.dataset.themePreview));
        if (!item) return;
        startThemePreview(item, async (it) => {
          if (it.owned || it.is_free) await equipTheme(it.id);
          else await buyTheme(it.id);
        });
      };
    });
    container.querySelectorAll('[data-theme-equip]').forEach(btn => {
      btn.onclick = () => equipTheme(Number(btn.dataset.themeEquip));
    });
    container.querySelectorAll('[data-theme-buy]').forEach(btn => {
      btn.onclick = () => buyTheme(Number(btn.dataset.themeBuy));
    });
  }

  async function equipTheme(id) {
<<<<<<< HEAD
    const target = themes.find(t => Number(t.id) === Number(id));
    if (!target) return;

    const prevUser = state.user ? { ...state.user, cosmetics: { ...(state.user.cosmetics || {}) } } : null;
    const prevThemesState = themes.map(t => ({ id: t.id, owned: t.owned, equipped: t.equipped }));

    // Optimistic local update
    for (const t of themes) t.equipped = Number(t.id) === Number(id);
    applyLocalItemState({ itemId: id, category: 'theme', equipped: true });
    if (state.user && state.user.cosmetics) state.user.cosmetics.theme = target;
    applyActiveUserTheme();
=======
    const prevThemes = themes.map(t => ({ ...t }));
    const prevUserTheme = state.user?.cosmetics?.theme;
    const prevActiveId = state.user?.active_theme_id;
    const target = themes.find(t => t.id === id);

    // Optimistic theme switch with rollback on error
    themes.forEach(t => { t.equipped = (t.id === id); });
    if (target && state.user) {
      state.user.active_theme_id = id;
      state.user.cosmetics = { ...(state.user.cosmetics || {}), theme: target };
      applyActiveUserTheme();
    }
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    draw();

    try {
      const res = await api('/store/equip', { method: 'POST', body: { item_id: id, category: 'theme' } });
      state.user = { ...state.user, ...res.user };
      applyActiveUserTheme();
      toast('تم تغيير ثيم الموقع بنجاح 🎨', 'success');
    } catch (err) {
<<<<<<< HEAD
      if (prevUser) state.user = prevUser;
      for (const snap of prevThemesState) {
        const cur = themes.find(t => t.id === snap.id);
        if (cur) {
          cur.owned = snap.owned;
          cur.equipped = snap.equipped;
        }
      }
      applyActiveUserTheme();
=======
      themes = prevThemes;
      if (state.user) {
        state.user.active_theme_id = prevActiveId;
        state.user.cosmetics = { ...(state.user.cosmetics || {}), theme: prevUserTheme };
        applyActiveUserTheme();
      }
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
      draw();
      toast(err.message, 'error');
    }
  }

  async function buyTheme(id) {
    const target = themes.find(t => Number(t.id) === Number(id));
    if (!target) return;

    const prevCoins = Number(state.user?.coins) || 0;
    const price = target.is_free ? 0 : (Number(target.price) || 0);
    if (!target.owned && prevCoins < price) {
      toast('رصيدك غير كافٍ لشراء هذا الثيم', 'error');
      return;
    }

    const prevUser = state.user ? { ...state.user, cosmetics: { ...(state.user.cosmetics || {}) } } : null;
    const prevThemesState = themes.map(t => ({ id: t.id, owned: t.owned, equipped: t.equipped }));
    const prevOwnedIds = new Set(state.ownedIds);

    // Optimistic local update
    setLocalCoins(prevCoins - price);
    for (const t of themes) {
      t.equipped = Number(t.id) === Number(id);
      if (Number(t.id) === Number(id)) t.owned = true;
    }
    applyLocalItemState({ itemId: id, category: 'theme', owned: true, equipped: true });
    if (state.user && state.user.cosmetics) state.user.cosmetics.theme = target;
    applyActiveUserTheme();
    draw();

    try {
      const res = await api('/store/purchase', { method: 'POST', body: { item_id: id, auto_equip: true } });
      state.user = { ...state.user, ...res.user };
<<<<<<< HEAD
      setLocalCoins(res.coins ?? res.user?.coins ?? state.user.coins);
      applyLocalItemState({ itemId: id, category: 'theme', owned: true, equipped: true });
=======
      state.ownedIds.add(id);
      themes.forEach(t => {
        if (t.id === id) t.owned = true;
        t.equipped = (t.id === id);
      });
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
      applyActiveUserTheme();
      draw();
      toast(`تم شراء وتفعيل ثيم «${res.item.name}» 🎉`, 'success');
<<<<<<< HEAD
=======
      if (state.onRender) state.onRender('coins');
      draw();
>>>>>>> e7a3698 (refactor: eliminate view reloads, unify Realtime, expand Optimistic UI, and prevent overlapping room responses)
    } catch (err) {
      if (prevUser) state.user = prevUser;
      state.ownedIds = prevOwnedIds;
      for (const snap of prevThemesState) {
        const cur = themes.find(t => t.id === snap.id);
        if (cur) {
          cur.owned = snap.owned;
          cur.equipped = snap.equipped;
        }
      }
      applyActiveUserTheme();
      triggerRender('coins');
      draw();
      toast(err.message, 'error');
    }
  }

  draw();
}
