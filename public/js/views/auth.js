import { api, setToken } from '../api.js';
import { state } from '../state.js';
import { applyThemeObject, applyActiveUserTheme } from '../theme.js';
import { escapeHtml, renderAvatar, renderLiveClockHtml, startLiveClock, toast } from '../ui.js';

export function renderDeviceBannedScreen(container, errorText = '') {
  const siteName = state.settings?.site_name || 'مجلس';
  const msg = errorText || 'تم حظر هذا الجهاز من دخول الموقع نهائياً.';
  container.innerHTML = `
    <main class="auth-screen" style="grid-template-columns:1fr;place-items:center;padding:24px;">
      <section class="surface-card" style="max-width:480px;width:100%;text-align:center;display:flex;flex-direction:column;align-items:center;gap:14px;padding:34px 26px;border-color:rgba(239,68,68,0.4);">
        <div style="width:68px;height:68px;border-radius:50%;background:var(--danger-soft);color:var(--danger);display:flex;align-items:center;justify-content:center;font-size:2rem;border:1px solid rgba(239,68,68,0.3);">🚫</div>
        <h1 style="margin:0;font-size:1.35rem;font-weight:800;color:var(--danger);">هذا الجهاز محظور</h1>
        <p style="margin:0;font-size:0.94rem;line-height:1.7;color:var(--text-primary);">${escapeHtml(msg)}</p>
        <div style="width:100%;padding:12px 14px;border-radius:var(--radius-sm);background:var(--bg-elevated);border:1px solid var(--border-subtle);font-size:0.83rem;color:var(--text-secondary);line-height:1.6;">
          تم تقييد بصمة هذا الجهاز عن الدخول إلى <strong>${escapeHtml(siteName)}</strong> — لا يمكن تسجيل الدخول بحساب قديم أو إنشاء حساب جديد من نفس الجهاز.
        </div>
        <p style="margin:0;font-size:0.78rem;color:var(--text-muted);">إذا كنت تعتقد أن الحظر تم عن طريق الخطأ، يُرجى التواصل مع إدارة الموقع.</p>
      </section>
    </main>
  `;
}

export function renderAuthView(container, onAuthenticated) {
  let mode = 'login';
  let errorText = '';
  let freeThemes = [];

  api('/auth/config').then(({ settings, defaultTheme, freeThemes: ft, demo_login_enabled, configured, device_banned, ban_error }) => {
    state.settings = settings;
    state.defaultTheme = defaultTheme;
    state.demoLoginEnabled = Boolean(demo_login_enabled);
    state.dbConfigured = configured !== false;
    freeThemes = ft || [];
    if (device_banned) {
      renderDeviceBannedScreen(container, ban_error);
      return;
    }
    const activeTag = document.activeElement?.tagName;
    if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
      draw();
    }
  }).catch(() => {});

  function draw() {
    const siteName = state.settings.site_name || 'مجلس';
    const siteTag = state.settings.site_tagline || 'منصة دردشة عربية متكاملة';
    const regOpen = state.settings.allow_registration !== false;
    const showDemo = Boolean(state.demoLoginEnabled);
    const dbMissing = state.dbConfigured === false;

    container.innerHTML = `
      <main class="auth-screen">
        <section class="auth-form-pane">
          <div class="auth-clock-bar">${renderLiveClockHtml('live-clock-pill')}</div>
          <div class="auth-brand">
            <img src="/assets/logo.jpg" alt="${escapeHtml(siteName)}" />
            <div class="auth-brand-text">
              <h1 class="auth-site-name">${escapeHtml(siteName)}</h1>
              <p class="auth-site-tag">${escapeHtml(siteTag)}</p>
            </div>
          </div>

          <div class="auth-intro">
            <h2>${mode === 'login' ? 'مرحباً بعودتك' : 'أنشئ حسابك الجديد'}</h2>
            <p>${mode === 'login'
              ? 'ادخل إلى غرف الدردشة الفورية، تابع محفظتك من العملات، وخصّص تجربتك من المتجر.'
              : `انضم الآن واحصل على مكافأة ترحيبية بقيمة ${state.settings.signup_bonus || 200} عملة فوراً.`}</p>
          </div>

          ${dbMissing ? `<div class="auth-error" role="alert">⚠️ لم يتم ربط قاعدة البيانات بعد — أضف متغيرات <code>SUPABASE_URL</code> و<code>SUPABASE_ANON_KEY</code> و<code>SUPABASE_SERVICE_ROLE_KEY</code> في إعدادات Vercel ثم أعد النشر.</div>` : ''}

          <div class="auth-tabs" role="tablist">
            <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-auth-tab="login">تسجيل الدخول</button>
            <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" data-auth-tab="register" ${!regOpen ? 'disabled' : ''}>حساب جديد</button>
          </div>

          ${errorText ? `<div class="auth-error" role="alert">${escapeHtml(errorText)}</div>` : ''}

          <form id="auth-form" class="auth-form" autocomplete="on">
            ${mode === 'register' ? `
              <div class="field">
                <label for="reg-display">الاسم الظاهر</label>
                <input id="reg-display" name="display_name" class="input" type="text" placeholder="مثال: طارق سالم" required minlength="2" maxlength="32" />
              </div>
              <div class="field">
                <label for="reg-username">اسم المستخدم (إنجليزي)</label>
                <input id="reg-username" name="username" class="input" type="text" placeholder="tarek_99" required pattern="[a-zA-Z0-9_]{3,20}" dir="ltr" />
              </div>
              <div class="field">
                <label for="reg-email">البريد الإلكتروني</label>
                <input id="reg-email" name="email" class="input" type="email" placeholder="you@example.com" required dir="ltr" />
              </div>
            ` : `
              <div class="field">
                <label for="login-id">اسم المستخدم أو البريد الإلكتروني</label>
                <input id="login-id" name="identifier" class="input" type="text" placeholder="admin أو sara@majlis.chat" required dir="ltr" />
              </div>
            `}
            <div class="field">
              <label for="auth-password">كلمة المرور</label>
              <input id="auth-password" name="password" class="input" type="password" placeholder="••••••" required minlength="6" dir="ltr" />
            </div>
            <button type="submit" class="btn btn-primary" id="auth-submit-btn" style="width:100%;margin-top:6px;padding:12px;">
              ${mode === 'login' ? 'دخول إلى المجلس' : 'إنشاء الحساب والحصول على المكافأة'}
            </button>
          </form>

          ${showDemo ? `
          <div class="auth-demo-box">
            <div class="auth-demo-title">أو جرّب الموقع فوراً بحساب تجريبي جاهز:</div>
            <div class="auth-demo-grid">
              <button type="button" class="demo-btn" data-demo="admin">
                ${renderAvatar({ display_name: 'أحمد', avatar_color: '#14b8a6' }, 'avatar-sm')}
                <div><strong>أحمد المنصور</strong><span>المؤسس • لوحة الإدارة</span></div>
              </button>
              <button type="button" class="demo-btn" data-demo="sara">
                ${renderAvatar({ display_name: 'سارة', avatar_color: '#e07a5f' }, 'avatar-sm')}
                <div><strong>سارة العلي</strong><span>VIP • 1,420 عملة</span></div>
              </button>
              <button type="button" class="demo-btn" data-demo="khaled">
                ${renderAvatar({ display_name: 'خالد', avatar_color: '#38bdf8' }, 'avatar-sm')}
                <div><strong>خالد النجار</strong><span>مشرف الغرف</span></div>
              </button>
              <button type="button" class="demo-btn" data-demo="layla">
                ${renderAvatar({ display_name: 'ليلى', avatar_color: '#d99b38' }, 'avatar-sm')}
                <div><strong>ليلى حسن</strong><span>عضوة نشطة</span></div>
              </button>
            </div>
          </div>
          ` : ''}

          <div class="auth-theme-toggle">
            <span>المظهر:</span>
            <button type="button" class="btn btn-secondary btn-sm" id="auth-dark-btn">🌙 ليلي</button>
            <button type="button" class="btn btn-secondary btn-sm" id="auth-light-btn">☀️ نهاري</button>
          </div>
        </section>

        <aside class="auth-visual-pane">
          ${window.innerWidth > 860 ? `<img src="/assets/auth-art.jpg" alt="ساحة مجلس هادئة في المساء" loading="lazy" decoding="async" />` : ''}
          <div class="auth-visual-overlay">
            <h3>مساحة حوار عربية فورية<br />مربوطة باقتصاد متكامل</h3>
            <p>تواصل داخل غرف عامة أو محادثات خاصة، واكسب العملات تلقائياً مع نشاطك لتخصيص مظهرك الكامل من المتجر والثيمات.</p>
            <div class="auth-features">
              <div class="auth-feature">
                <strong>💬 دردشة فورية</strong>
                <span>غرف ورسائل خاصة وتفاعلات</span>
              </div>
              <div class="auth-feature">
                <strong>🪙 عملات ومتجر</strong>
                <span>هدايا، إطارات، وشارات</span>
              </div>
              <div class="auth-feature">
                <strong>🛡️ إدارة كاملة</strong>
                <span>تحكم شامل في الموقع</span>
              </div>
            </div>
          </div>
        </aside>
      </main>
    `;

    container.querySelectorAll('[data-auth-tab]').forEach(btn => {
      btn.onclick = () => {
        mode = btn.dataset.authTab;
        errorText = '';
        draw();
      };
    });

    container.querySelector('#auth-form').onsubmit = async (e) => {
      e.preventDefault();
      errorText = '';
      const btn = container.querySelector('#auth-submit-btn');
      btn.disabled = true;
      const fd = new FormData(e.target);
      try {
        const res = mode === 'login'
          ? await api('/auth/login', {
              method: 'POST',
              body: { identifier: fd.get('identifier'), password: fd.get('password') }
            })
          : await api('/auth/register', {
              method: 'POST',
              body: {
                display_name: fd.get('display_name'),
                username: fd.get('username'),
                email: fd.get('email'),
                password: fd.get('password')
              }
            });
        setToken(res.token);
        toast(mode === 'login' ? `أهلاً بك ${res.user.display_name}!` : 'تم إنشاء حسابك وإضافة مكافأة الترحيب 🎉', 'success');
        await onAuthenticated();
      } catch (err) {
        errorText = err.message;
        draw();
      }
    };

    container.querySelectorAll('[data-demo]').forEach(btn => {
      btn.onclick = async () => {
        try {
          const res = await api('/auth/demo-login', {
            method: 'POST',
            body: { username: btn.dataset.demo }
          });
          setToken(res.token);
          toast(`تم الدخول بحساب ${res.user.display_name}`, 'success');
          await onAuthenticated();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    container.querySelector('#auth-dark-btn').onclick = () => {
      const t = freeThemes.find(x => x.preview_data?.mode === 'dark') || state.defaultTheme;
      if (t) applyThemeObject(t);
      else applyActiveUserTheme();
    };
    container.querySelector('#auth-light-btn').onclick = () => {
      const t = freeThemes.find(x => x.preview_data?.mode === 'light');
      if (t) applyThemeObject(t);
      else document.documentElement.setAttribute('data-theme-mode', 'light');
    };
    startLiveClock();
  }

  draw();
}
