import { api } from '../api.js';
import { state, setLocalCoins, triggerRender } from '../state.js';
import {
  escapeHtml, formatNumber, formatDateTime, TX_LABELS, renderAvatar, renderUserName, toast
} from '../ui.js';

let cachedWalletSummary = null;
let cachedLeaderboard = null;

export function resetWalletCache() {
  cachedWalletSummary = null;
  cachedLeaderboard = null;
}

export async function renderWalletView(container) {
  try {
    let summary = cachedWalletSummary;
    let lb = cachedLeaderboard;

    if (!summary || !lb) {
      container.innerHTML = `<div class="panel-page"><div class="panel-inner"><p style="color:var(--text-muted);">جاري تحميل المحفظة…</p></div></div>`;
      [summary, lb] = await Promise.all([
        api('/wallet/summary'),
        api('/wallet/leaderboard')
      ]);
      cachedWalletSummary = summary;
      cachedLeaderboard = lb;
    } else {
      // Keep local balance in sync immediately and refresh quietly in background
      if (state.user?.coins !== undefined) summary.coins = state.user.coins;
      Promise.all([api('/wallet/summary'), api('/wallet/leaderboard')])
        .then(([freshSummary, freshLb]) => {
          if (freshSummary) cachedWalletSummary = freshSummary;
          if (freshLb) cachedLeaderboard = freshLb;
          if (freshSummary?.coins !== undefined) setLocalCoins(freshSummary.coins);
        })
        .catch(() => {});
    }

    setLocalCoins(summary.coins);
    state.canClaimDaily = summary.daily.can_claim;

    const others = state.users.filter(u => u.id !== state.user?.id);

    const draw = () => {
      const streakDone = Math.min(summary.daily.streak || 0, 7);

      container.innerHTML = `
        <div class="panel-page">
          <div class="panel-inner">
            <div class="panel-header">
              <div>
                <h1>🪙 المحفظة ونظام العملات</h1>
                <p>تابع رصيدك، استلم مكافأتك اليومية، حوّل العملات لأصدقائك، وراجع سجل معاملاتك الكامل.</p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn btn-coin btn-sm" id="wallet-buy-coins">💳 شراء عملات</button>
                <button type="button" class="btn btn-primary btn-sm" id="wallet-go-store">🛍️ انفق عملاتك في المتجر</button>
              </div>
            </div>

            <div class="wallet-hero">
              <div class="balance-card">
                <div>
                  <div class="balance-label">الرصيد المتاح حالياً</div>
                  <div class="balance-value" data-coins-value>🪙 ${formatNumber(summary.coins)}</div>
                </div>
                <div class="balance-stats">
                  <div class="balance-stat">
                    <strong style="color:var(--success);">+${formatNumber(summary.total_earned)}</strong>
                    <span>إجمالي العملات المكتسبة</span>
                  </div>
                  <div class="balance-stat">
                    <strong style="color:var(--danger);">-${formatNumber(summary.total_spent)}</strong>
                    <span>إجمالي الإنفاق والتحويلات</span>
                  </div>
                </div>
                <div style="font-size:0.8rem;color:var(--text-muted);">
                  تكسب <strong>${summary.rules.coins_per_message} عملات</strong> لكل رسالة تفاعلية (كل ${summary.rules.cooldown_sec} ثوانٍ).
                </div>
              </div>

              <div class="daily-card">
                <div>
                  <h3 style="margin:0 0 6px;font-size:1.05rem;">🎁 المكافأة اليومية المتزايدة</h3>
                  <p style="margin:0;font-size:0.84rem;color:var(--text-secondary);">
                    سلسلتك الحالية: <strong>${summary.daily.streak} يوم</strong> • مكافأة اليوم القادم: <strong style="color:var(--coin);">+${summary.daily.next_reward} عملة</strong>
                  </p>
                </div>
                <div class="streak-dots">
                  ${Array.from({ length: 7 }, (_, i) => `
                    <div class="streak-dot ${i < streakDone ? 'done' : ''}">
                      ${i < streakDone ? '✓' : `ي${i + 1}`}
                    </div>
                  `).join('')}
                </div>
                <button type="button" class="btn ${summary.daily.can_claim ? 'btn-primary' : 'btn-secondary'}" id="claim-daily-btn" ${!summary.daily.can_claim ? 'disabled' : ''}>
                  ${summary.daily.can_claim ? `استلام +${summary.daily.next_reward} عملة الآن` : 'تم استلام مكافأة اليوم ✓'}
                </button>
              </div>
            </div>

            <div class="wallet-grid">
              <div class="surface-card">
                <h3>💸 تحويل عملات لعضو آخر</h3>
                <form id="transfer-form" style="display:flex;flex-direction:column;gap:12px;">
                  <div class="field">
                    <label>اختر المستلم</label>
                    <select name="user_id" class="select" required>
                      ${others.map(u => `<option value="${u.id}">${escapeHtml(u.display_name)} (@${escapeHtml(u.username)})</option>`).join('')}
                    </select>
                  </div>
                  <div class="field">
                    <label>المبلغ (الحد الأدنى ${summary.rules.min_transfer_amount} عملة${summary.rules.transfer_fee_percent ? ` • رسوم ${summary.rules.transfer_fee_percent}%` : ''})</label>
                    <input name="amount" type="number" class="input" min="${summary.rules.min_transfer_amount}" value="20" required />
                  </div>
                  <div class="field">
                    <label>رسالة مرفقة (اختياري)</label>
                    <input name="note" type="text" class="input" maxlength="120" placeholder="هدية سريعة تقديراً لتفاعلك" />
                  </div>
                  <button type="submit" class="btn btn-coin">تنفيذ التحويل الفوري</button>
                </form>
              </div>

              <div class="surface-card">
                <h3>📜 سجل المعاملات (${summary.transactions.length})</h3>
                <div class="tx-list">
                  ${summary.transactions.map(tx => `
                    <div class="tx-row">
                      <div class="tx-desc">
                        <strong>${escapeHtml(tx.description || TX_LABELS[tx.type] || tx.type)}</strong>
                        <span>${TX_LABELS[tx.type] || tx.type} • ${formatDateTime(tx.created_at)} • الرصيد بعدها: ${formatNumber(tx.balance_after)}</span>
                      </div>
                      <div class="tx-amount ${tx.amount >= 0 ? 'pos' : 'neg'}">
                        ${tx.amount >= 0 ? '+' : ''}${formatNumber(tx.amount)}
                      </div>
                    </div>
                  `).join('') || `<p style="font-size:0.86rem;color:var(--text-muted);">لا توجد معاملات بعد.</p>`}
                </div>
              </div>
            </div>

            <div class="leader-grid">
              <div class="surface-card">
                <h3>🏆 أغنى أعضاء المجلس</h3>
                ${(lb.richest || []).map((u, i) => `
                  <div class="leader-row">
                    <span class="leader-rank ${i < 3 ? 'top' : ''}">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</span>
                    ${renderAvatar(u, 'avatar-sm')}
                    <div style="flex:1;min-width:0;">${renderUserName(u)}<div style="font-size:0.74rem;color:var(--text-muted);">@${escapeHtml(u.username)}</div></div>
                    <strong style="color:var(--coin);">🪙 ${formatNumber(u.coins)}</strong>
                  </div>
                `).join('')}
              </div>

              <div class="surface-card">
                <h3>🔥 الأكثر تفاعلاً</h3>
                ${(lb.most_active || []).map((u, i) => `
                  <div class="leader-row">
                    <span class="leader-rank ${i < 3 ? 'top' : ''}">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</span>
                    ${renderAvatar(u, 'avatar-sm')}
                    <div style="flex:1;min-width:0;">${renderUserName(u)}<div style="font-size:0.74rem;color:var(--text-muted);">مستوى ${u.level || 1}</div></div>
                    <strong style="color:var(--accent);">${formatNumber(u.messages_count)} رسالة</strong>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      container.querySelector('#wallet-buy-coins')?.addEventListener('click', () => {
        state.storeCategory = 'buy_coins';
        triggerRender('navigate', 'store');
      });
      container.querySelector('#wallet-go-store')?.addEventListener('click', () => {
        state.storeCategory = 'all';
        triggerRender('navigate', 'store');
      });

      container.querySelector('#claim-daily-btn')?.addEventListener('click', async () => {
        if (!summary.daily.can_claim) return;

        const prevCoins = Number(summary.coins) || 0;
        const prevEarned = Number(summary.total_earned) || 0;
        const prevDaily = { ...summary.daily };
        const prevTx = summary.transactions.slice();
        const prevRichest = (lb.richest || []).map(u => ({ ...u }));

        const estReward = Number(summary.daily.next_reward) || 0;
        const estCoins = prevCoins + estReward;
        const optTx = {
          id: `tmp_${Date.now()}`,
          type: 'daily_bonus',
          amount: estReward,
          balance_after: estCoins,
          description: `المكافأة اليومية (سلسلة ${summary.daily.next_streak || prevDaily.streak + 1} يوم)`,
          created_at: new Date().toISOString()
        };

        // Optimistic local update
        summary.coins = estCoins;
        summary.total_earned = prevEarned + estReward;
        summary.daily.can_claim = false;
        summary.daily.streak = summary.daily.next_streak || prevDaily.streak + 1;
        summary.transactions = [optTx, ...summary.transactions];
        const selfLb = (lb.richest || []).find(u => Number(u.id) === Number(state.user?.id));
        if (selfLb) {
          selfLb.coins = estCoins;
          lb.richest.sort((a, b) => (Number(b.coins) || 0) - (Number(a.coins) || 0));
        }
        state.canClaimDaily = false;
        setLocalCoins(estCoins);
        draw();

        try {
          const res = await api('/wallet/daily-bonus', { method: 'POST' });
          const finalCoins = Number(res.coins);
          const finalReward = Number(res.reward);
          summary.coins = finalCoins;
          summary.total_earned = prevEarned + finalReward;
          summary.daily.streak = Number(res.streak);
          optTx.amount = finalReward;
          optTx.balance_after = finalCoins;
          optTx.description = `المكافأة اليومية (سلسلة ${res.streak} يوم)`;
          const curSelfLb = (lb.richest || []).find(u => Number(u.id) === Number(state.user?.id));
          if (curSelfLb) {
            curSelfLb.coins = finalCoins;
            lb.richest.sort((a, b) => (Number(b.coins) || 0) - (Number(a.coins) || 0));
          }
          setLocalCoins(finalCoins);
          draw();
          toast(`مبروك! حصلت على +${res.reward} عملة (سلسلة ${res.streak} يوم) 🎉`, 'coin');
        } catch (err) {
          summary.coins = prevCoins;
          summary.total_earned = prevEarned;
          summary.daily = prevDaily;
          summary.transactions = prevTx;
          lb.richest = prevRichest;
          state.canClaimDaily = prevDaily.can_claim;
          setLocalCoins(prevCoins);
          draw();
          toast(err.message, 'error');
        }
      });

      container.querySelector('#transfer-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const recipientId = Number(fd.get('user_id'));
        const amount = Math.trunc(Number(fd.get('amount')));
        const note = String(fd.get('note') || '').trim();
        const recipientObj = others.find(u => Number(u.id) === recipientId);

        if (!Number.isFinite(amount) || amount < summary.rules.min_transfer_amount) {
          toast(`الحد الأدنى للتحويل هو ${summary.rules.min_transfer_amount} عملة`, 'error');
          return;
        }
        if (amount > (Number(summary.coins) || 0)) {
          toast('رصيدك غير كافٍ لإتمام هذا التحويل', 'error');
          return;
        }

        const prevCoins = Number(summary.coins) || 0;
        const prevSpent = Number(summary.total_spent) || 0;
        const prevTx = summary.transactions.slice();
        const prevRichest = (lb.richest || []).map(u => ({ ...u }));

        const feePct = Math.max(0, Math.min(50, Number(summary.rules.transfer_fee_percent) || 0));
        const estFee = Math.floor((amount * feePct) / 100);
        const estNet = Math.max(0, amount - estFee);
        const estCoins = prevCoins - amount;
        const optTx = {
          id: `tmp_${Date.now()}`,
          type: 'transfer_out',
          amount: -amount,
          balance_after: estCoins,
          description: `تحويل إلى ${recipientObj?.display_name || 'عضو'}${note ? ` — ${note}` : ''}`,
          created_at: new Date().toISOString()
        };

        // Optimistic local update
        summary.coins = estCoins;
        summary.total_spent = prevSpent + amount;
        summary.transactions = [optTx, ...summary.transactions];
        const selfLb = (lb.richest || []).find(u => Number(u.id) === Number(state.user?.id));
        if (selfLb) selfLb.coins = estCoins;
        const recLb = (lb.richest || []).find(u => Number(u.id) === recipientId);
        if (recLb) recLb.coins = (Number(recLb.coins) || 0) + estNet;
        if (lb.richest) lb.richest.sort((a, b) => (Number(b.coins) || 0) - (Number(a.coins) || 0));
        setLocalCoins(estCoins);
        draw();

        try {
          const res = await api('/wallet/transfer', {
            method: 'POST',
            body: { user_id: recipientId, amount, note }
          });
          const finalCoins = Number(res.coins);
          summary.coins = finalCoins;
          optTx.balance_after = finalCoins;
          optTx.description = `تحويل إلى ${res.recipient?.display_name || recipientObj?.display_name || 'عضو'}${note ? ` — ${note}` : ''}`;
          const curSelfLb = (lb.richest || []).find(u => Number(u.id) === Number(state.user?.id));
          if (curSelfLb) curSelfLb.coins = finalCoins;
          if (res.recipient?.coins !== undefined) {
            const curRecLb = (lb.richest || []).find(u => Number(u.id) === recipientId);
            if (curRecLb) curRecLb.coins = Number(res.recipient.coins);
          }
          if (lb.richest) lb.richest.sort((a, b) => (Number(b.coins) || 0) - (Number(a.coins) || 0));
          setLocalCoins(finalCoins);
          draw();
          toast(`تم تحويل ${res.transferred} عملة إلى ${res.recipient.display_name}`, 'success');
        } catch (err) {
          summary.coins = prevCoins;
          summary.total_spent = prevSpent;
          summary.transactions = prevTx;
          lb.richest = prevRichest;
          setLocalCoins(prevCoins);
          draw();
          toast(err.message, 'error');
        }
      });
    };

    draw();
  } catch (err) {
    toast(err.message, 'error');
  }
}
