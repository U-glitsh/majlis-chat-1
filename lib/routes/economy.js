const express = require('express');
const db = require('../db');
const { getSupabase } = require('../supabase');
const { createAuthMiddleware, getUserChannel, getRoomChannel } = require('../auth');
const { broadcastBatch, broadcastUser, appendRoomNotifyBatch } = require('../realtime');

function createEconomyRouter() {
  const router = express.Router();
  const { requireAuth } = createAuthMiddleware(db);

  router.get('/summary', requireAuth, async (req, res, next) => {
    try {
      const sb = getSupabase();
      const [settings, userRes, txRes, allTxAmountsRes] = await Promise.all([
        db.getSettings(),
        sb.from('users').select('coins, last_daily_claim, daily_streak').eq('id', req.user.id).single(),
        sb.from('transactions')
          .select('id, user_id, type, amount, balance_after, description, related_user_id, related_item_id, created_at')
          .eq('user_id', req.user.id)
          .order('id', { ascending: false })
          .limit(40),
        sb.from('transactions').select('amount').eq('user_id', req.user.id)
      ]);
      db.throwIfError(userRes.error);
      db.throwIfError(txRes.error);
      db.throwIfError(allTxAmountsRes.error);

      const userRow = userRes.data;
      const today = new Date().toISOString().slice(0, 10);
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const canClaim = userRow.last_daily_claim !== today;
      const nextStreak = userRow.last_daily_claim === yesterday ? (userRow.daily_streak || 0) + 1 : 1;
      const baseBonus = Number(settings.daily_bonus_base) || 60;
      const streakBonus = Number(settings.daily_streak_bonus) || 15;
      const nextReward = baseBonus + Math.min(nextStreak - 1, 6) * streakBonus;

      let totalEarned = 0;
      let totalSpent = 0;
      for (const r of allTxAmountsRes.data || []) {
        const amt = Number(r.amount) || 0;
        if (amt > 0) totalEarned += amt;
        else if (amt < 0) totalSpent += Math.abs(amt);
      }

      const rawTx = txRes.data || [];
      const relUserIds = Array.from(new Set(rawTx.map(t => t.related_user_id).filter(Boolean)));
      const relItemIds = Array.from(new Set(rawTx.map(t => t.related_item_id).filter(Boolean)));
      const [relUsersRes, relItemsRes] = await Promise.all([
        relUserIds.length ? sb.from('users').select('id, display_name, username').in('id', relUserIds) : Promise.resolve({ data: [], error: null }),
        relItemIds.length ? sb.from('store_items').select('id, name, icon').in('id', relItemIds) : Promise.resolve({ data: [], error: null })
      ]);
      const relUserMap = new Map((relUsersRes.data || []).map(u => [Number(u.id), u]));
      const relItemMap = new Map((relItemsRes.data || []).map(i => [Number(i.id), i]));

      const transactions = rawTx.map(t => {
        const ru = t.related_user_id ? relUserMap.get(Number(t.related_user_id)) : null;
        const ri = t.related_item_id ? relItemMap.get(Number(t.related_item_id)) : null;
        return {
          ...t,
          id: Number(t.id),
          amount: Number(t.amount),
          balance_after: Number(t.balance_after),
          related_user_name: ru?.display_name || null,
          related_username: ru?.username || null,
          related_item_name: ri?.name || null,
          related_item_icon: ri?.icon || null
        };
      });

      res.json({
        coins: Number(userRow.coins) || 0,
        total_earned: totalEarned,
        total_spent: totalSpent,
        daily: {
          can_claim: canClaim,
          streak: Number(userRow.daily_streak) || 0,
          next_streak: canClaim ? nextStreak : Number(userRow.daily_streak) || 0,
          next_reward: nextReward,
          base_bonus: baseBonus,
          streak_bonus: streakBonus
        },
        rules: {
          coins_per_message: Number(settings.coins_per_message) || 0,
          cooldown_sec: Number(settings.message_coin_cooldown_sec) || 0,
          min_transfer_amount: Number(settings.min_transfer_amount) || 1,
          transfer_fee_percent: Number(settings.transfer_fee_percent) || 0
        },
        transactions
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/daily-bonus', requireAuth, async (req, res) => {
    try {
      const settings = await db.getSettings();
      const baseBonus = Number(settings.daily_bonus_base) || 60;
      const streakBonus = Number(settings.daily_streak_bonus) || 15;
      const today = new Date().toISOString().slice(0, 10);
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

      const sb = getSupabase();
      const { data, error } = await sb.rpc('claim_daily_bonus', {
        p_user_id: req.user.id,
        p_today: today,
        p_yesterday: yesterday,
        p_base_bonus: baseBonus,
        p_streak_bonus: streakBonus
      });
      if (error) throw new Error(error.message);

      const outcome = {
        reward: Number(data.reward),
        streak: Number(data.streak),
        coins: Number(data.coins)
      };

      await broadcastUser(req.user.id, 'coins:updated', {
        coins: outcome.coins,
        delta: outcome.reward,
        reason: 'المكافأة اليومية'
      });

      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/transfer', requireAuth, async (req, res) => {
    try {
      const settings = await db.getSettings();
      const minTransfer = Number(settings.min_transfer_amount) || 5;
      const feePct = Math.max(0, Math.min(50, Number(settings.transfer_fee_percent) || 0));
      const amount = Math.trunc(Number(req.body.amount));
      const targetUsername = String(req.body.username || '').trim().toLowerCase();
      const targetId = Number(req.body.user_id) || 0;
      const note = String(req.body.note || '').trim().slice(0, 120);
      const roomId = req.body.room_id ? Number(req.body.room_id) : null;

      if (!Number.isFinite(amount) || amount < minTransfer) {
        return res.status(400).json({ error: `الحد الأدنى للتحويل هو ${minTransfer} عملة` });
      }

      const sb = getSupabase();
      const recRes = targetId
        ? await sb.from('users').select('*').eq('id', targetId).maybeSingle()
        : await sb.from('users').select('*').ilike('username', targetUsername).maybeSingle();
      db.throwIfError(recRes.error);
      const recipient = recRes.data;
      if (!recipient) {
        return res.status(404).json({ error: 'المستخدم المستلم غير موجود' });
      }
      if (Number(recipient.id) === req.user.id) {
        return res.status(400).json({ error: 'لا يمكنك تحويل العملات لنفسك' });
      }

      const { data, error } = await sb.rpc('transfer_coins', {
        p_sender_id: req.user.id,
        p_recipient_id: Number(recipient.id),
        p_amount: amount,
        p_fee_pct: feePct,
        p_note: note,
        p_room_id: roomId
      });
      if (error) throw new Error(error.message);

      const senderBalance = Number(data.sender_balance);
      const recipientBalance = Number(data.recipient_balance);
      const fee = Number(data.fee);
      const netReceived = Number(data.net_received);

      const batch = [
        {
          topic: getUserChannel(req.user.id),
          event: 'coins:updated',
          payload: {
            coins: senderBalance,
            delta: -amount,
            reason: `تحويل إلى ${recipient.display_name}`
          }
        },
        {
          topic: getUserChannel(Number(recipient.id)),
          event: 'coins:updated',
          payload: {
            coins: recipientBalance,
            delta: netReceived,
            reason: `استلام تحويل من ${req.user.display_name}`
          }
        }
      ];

      if (data.message_id && roomId) {
        const [msgRes, roomRes] = await Promise.all([
          sb.from('messages').select('*').eq('id', Number(data.message_id)).single(),
          sb.from('rooms').select('id, name, min_role').eq('id', Number(roomId)).maybeSingle()
        ]);
        if (msgRes.data) {
          const formatted = await db.formatMessage(msgRes.data);
          batch.push({
            topic: getRoomChannel(roomId),
            event: 'message:new',
            payload: formatted
          });
          if (roomRes.data) {
            await appendRoomNotifyBatch(batch, sb, roomRes.data, formatted);
          }
        }
      }

      await broadcastBatch(batch);

      res.json({
        ok: true,
        coins: senderBalance,
        transferred: amount,
        fee,
        received: netReceived,
        recipient: await db.formatUser(recipient, false)
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/leaderboard', requireAuth, async (_req, res, next) => {
    try {
      const sb = getSupabase();
      const [richRes, activeRes] = await Promise.all([
        sb.from('users').select('*').eq('is_banned', false).order('coins', { ascending: false }).limit(10),
        sb.from('users').select('*').eq('is_banned', false).order('messages_count', { ascending: false }).order('xp', { ascending: false }).limit(10)
      ]);
      db.throwIfError(richRes.error);
      db.throwIfError(activeRes.error);
      const [richest, mostActive] = await Promise.all([
        db.formatUsersBatch(richRes.data || [], false),
        db.formatUsersBatch(activeRes.data || [], false)
      ]);
      res.json({ richest, most_active: mostActive });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createEconomyRouter };
