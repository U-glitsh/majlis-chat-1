import { state } from './state.js';
import { escapeHtml } from './ui.js';

const APPLIED_KEYS = new Set();

export function applyThemeObject(themeObj) {
  const root = document.documentElement;
  const preview = themeObj?.preview_data || {};
  const vars = preview.vars || {};
  const mode = preview.mode === 'light' ? 'light' : 'dark';

  // Reset previously applied custom vars
  for (const k of APPLIED_KEYS) {
    root.style.removeProperty(k);
  }
  APPLIED_KEYS.clear();

  root.setAttribute('data-theme-mode', mode);
  for (const [k, v] of Object.entries(vars)) {
    if (k.startsWith('--') && typeof v === 'string') {
      root.style.setProperty(k, v);
      APPLIED_KEYS.add(k);
    }
  }
}

export function applyActiveUserTheme() {
  state.previewTheme = null;
  hidePreviewBar();
  const userTheme = state.user?.cosmetics?.theme;
  if (userTheme && userTheme.preview_data?.vars) {
    applyThemeObject(userTheme);
    return;
  }
  if (state.defaultTheme) {
    applyThemeObject(state.defaultTheme);
  }
}

export function startThemePreview(themeItem, onConfirmAction) {
  state.previewTheme = themeItem;
  applyThemeObject(themeItem);
  const bar = document.getElementById('preview-bar');
  if (!bar) return;

  const isOwned = themeItem.is_free || themeItem.owned || state.ownedIds.has(themeItem.id);
  const actionLabel = isOwned ? 'تطبيق الثيم' : `شراء (${themeItem.price} عملة)`;

  bar.innerHTML = `
    <span>👁️ معاينة: <strong>${escapeHtml(themeItem.name)}</strong></span>
    <button type="button" class="btn btn-primary btn-sm" id="preview-apply-btn">${actionLabel}</button>
    <button type="button" class="btn btn-ghost btn-sm" id="preview-cancel-btn">إلغاء</button>
  `;
  bar.classList.remove('hidden');

  bar.querySelector('#preview-cancel-btn').onclick = () => applyActiveUserTheme();
  bar.querySelector('#preview-apply-btn').onclick = async () => {
    if (onConfirmAction) await onConfirmAction(themeItem);
    hidePreviewBar();
  };
}

export function hidePreviewBar() {
  const bar = document.getElementById('preview-bar');
  if (bar) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
  }
}
