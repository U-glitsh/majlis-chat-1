const { getSupabase } = require('./supabase');

const DEFAULT_SETTINGS = {
  site_name: 'مجلس',
  site_tagline: 'منصة دردشة عربية متكاملة',
  welcome_message: 'أهلاً بك في مجلس! تواصل مع الجميع، اجمع العملات مع كل رسالة، وخصّص مظهرك من المتجر.',
  announcement: '🎉 مكافأة يومية متزايدة متاحة الآن في المحفظة — اجمع عملاتك وجرّب ثيم الزمرد الملكي الجديد!',
  announcement_enabled: '1',
  coins_per_message: '4',
  message_coin_cooldown_sec: '8',
  daily_bonus_base: '60',
  daily_streak_bonus: '15',
  signup_bonus: '200',
  min_transfer_amount: '5',
  transfer_fee_percent: '0',
  default_theme_sku: 'theme_slate_teal',
  allow_registration: '1',
  maintenance_mode: '0',
  max_message_length: '1000',
  coin_purchase_enabled: '1',
  vodafone_cash_number: '01033757279',
  orange_cash_number: '01210307569'
};

const EQUIP_FIELDS = [
  'active_theme_id',
  'equipped_frame_id',
  'equipped_badge_id',
  'equipped_bubble_id',
  'equipped_name_color_id'
];

function safeParseJson(val, fallback = {}) {
  if (val && typeof val === 'object') return val;
  try {
    return JSON.parse(val || '{}');
  } catch {
    return fallback;
  }
}

function hydrateItem(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    price: Number(row.price) || 0,
    sales_count: Number(row.sales_count) || 0,
    sort_order: Number(row.sort_order) || 0,
    is_active: Boolean(row.is_active),
    is_free: Boolean(row.is_free),
    preview_data: safeParseJson(row.preview_data, {})
  };
}

function toCosmeticBrief(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    sku: row.sku,
    name: row.name,
    category: row.category,
    icon: row.icon,
    rarity: row.rarity,
    preview_data: safeParseJson(row.preview_data, {})
  };
}

function buildPublicSettings(s) {
  return {
    site_name: s.site_name,
    site_tagline: s.site_tagline,
    welcome_message: s.welcome_message,
    announcement: s.announcement,
    announcement_enabled: s.announcement_enabled === '1' || s.announcement_enabled === true,
    coins_per_message: Number(s.coins_per_message) || 0,
    daily_bonus_base: Number(s.daily_bonus_base) || 0,
    daily_streak_bonus: Number(s.daily_streak_bonus) || 0,
    signup_bonus: Number(s.signup_bonus) || 0,
    min_transfer_amount: Number(s.min_transfer_amount) || 1,
    transfer_fee_percent: Number(s.transfer_fee_percent) || 0,
    allow_registration: s.allow_registration === '1' || s.allow_registration === true,
    maintenance_mode: s.maintenance_mode === '1' || s.maintenance_mode === true,
    max_message_length: Number(s.max_message_length) || 1000,
    default_theme_sku: s.default_theme_sku,
    coin_purchase_enabled: s.coin_purchase_enabled !== '0' && s.coin_purchase_enabled !== false,
    vodafone_cash_number: s.vodafone_cash_number || '01033757279',
    orange_cash_number: s.orange_cash_number || '01210307569'
  };
}

function formatRoom(row) {
  if (!row) return null;
  return {
    ...row,
    id: Number(row.id),
    is_locked: Boolean(row.is_locked),
    slow_mode_seconds: Number(row.slow_mode_seconds) || 0,
    coin_reward: row.coin_reward === null || row.coin_reward === undefined ? null : Number(row.coin_reward),
    sort_order: Number(row.sort_order) || 0
  };
}

function throwIfError(error, fallbackMsg = 'حدث خطأ في قاعدة البيانات') {
  if (error) {
    const err = new Error(error.message || fallbackMsg);
    err.code = error.code;
    throw err;
  }
}

const USER_SELECT = [
  'id', 'username', 'display_name', 'email', 'role', 'bio', 'avatar_color',
  'avatar_updated_at', 'cover_updated_at',
  'gender', 'relationship_status', 'relationship_partner_id', 'relationship_since',
  'coins', 'xp', 'level', 'messages_count', 'is_banned', 'ban_reason', 'banned_until',
  'muted_until', 'active_theme_id', 'equipped_frame_id', 'equipped_badge_id',
  'equipped_bubble_id', 'equipped_name_color_id', 'last_daily_claim',
  'daily_streak', 'last_seen', 'created_at'
].join(', ');

const SETTINGS_CACHE_TTL_MS = 30 * 1000;
let settingsCache = { data: null, expiresAt: 0 };

const COSMETICS_CACHE_TTL_MS = 60 * 1000;
const cosmeticsCache = new Map(); // id -> { value, expiresAt }

function invalidateSettingsCache() {
  settingsCache = { data: null, expiresAt: 0 };
}

function invalidateCosmeticsCache(itemId = null) {
  if (itemId !== null && itemId !== undefined) {
    cosmeticsCache.delete(Number(itemId));
  } else {
    cosmeticsCache.clear();
  }
}

async function getSettings({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && settingsCache.data && now < settingsCache.expiresAt) {
    return settingsCache.data;
  }
  const sb = getSupabase();
  const { data, error } = await sb.from('site_settings').select('key, value');
  throwIfError(error);
  const map = { ...DEFAULT_SETTINGS };
  for (const r of data || []) {
    map[r.key] = r.value;
  }
  settingsCache = { data: map, expiresAt: now + SETTINGS_CACHE_TTL_MS };
  return map;
}

async function setSetting(key, value) {
  const sb = getSupabase();
  const { error } = await sb
    .from('site_settings')
    .upsert({ key, value: String(value), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  throwIfError(error);
  invalidateSettingsCache();
}

async function setSettingsBatch(entries) {
  const pairs = Object.entries(entries || {});
  if (pairs.length === 0) return;
  const nowIso = new Date().toISOString();
  const rows = pairs.map(([key, value]) => ({
    key,
    value: String(value),
    updated_at: nowIso
  }));
  const sb = getSupabase();
  const { error } = await sb
    .from('site_settings')
    .upsert(rows, { onConflict: 'key' });
  throwIfError(error);
  invalidateSettingsCache();
}

async function logAudit(actorId, action, targetType = '', targetId = '', details = {}) {
  try {
    const sb = getSupabase();
    await sb.from('audit_logs').insert({
      actor_id: actorId || null,
      action,
      target_type: targetType,
      target_id: String(targetId || ''),
      details: details || {}
    });
  } catch (err) {
    console.warn('[audit] log failed:', err?.message || err);
  }
}

async function getItemById(id) {
  if (!id) return null;
  const sb = getSupabase();
  const { data, error } = await sb.from('store_items').select('*').eq('id', Number(id)).maybeSingle();
  throwIfError(error);
  return hydrateItem(data);
}

async function getItemBySku(sku) {
  if (!sku) return null;
  const sb = getSupabase();
  const { data, error } = await sb.from('store_items').select('*').eq('sku', sku).maybeSingle();
  throwIfError(error);
  return hydrateItem(data);
}

async function getCosmeticsMap(itemIds) {
  const uniqueIds = Array.from(new Set(itemIds.filter(Boolean).map(Number)));
  const map = new Map();
  if (uniqueIds.length === 0) return map;

  const now = Date.now();
  const missingIds = [];
  for (const id of uniqueIds) {
    const cached = cosmeticsCache.get(id);
    if (cached && now < cached.expiresAt) {
      if (cached.value) map.set(id, cached.value);
    } else {
      missingIds.push(id);
    }
  }

  if (missingIds.length === 0) return map;

  const sb = getSupabase();
  const { data, error } = await sb
    .from('store_items')
    .select('id, sku, name, category, icon, rarity, preview_data')
    .in('id', missingIds);
  throwIfError(error);

  const foundIds = new Set();
  for (const row of data || []) {
    const id = Number(row.id);
    const brief = toCosmeticBrief(row);
    foundIds.add(id);
    cosmeticsCache.set(id, { value: brief, expiresAt: now + COSMETICS_CACHE_TTL_MS });
    map.set(id, brief);
  }
  for (const id of missingIds) {
    if (!foundIds.has(id)) {
      cosmeticsCache.set(id, { value: null, expiresAt: now + COSMETICS_CACHE_TTL_MS });
    }
  }
  return map;
}

function toPartnerBrief(row) {
  if (!row) return null;
  const uid = Number(row.id);
  const avatarTs = row.avatar_updated_at ? new Date(row.avatar_updated_at).getTime() : 0;
  return {
    id: uid,
    username: row.username,
    display_name: row.display_name,
    gender: row.gender || null,
    avatar_color: row.avatar_color || '#14b8a6',
    avatar_url: avatarTs && !Number.isNaN(avatarTs) ? `/api/users/${uid}/avatar?v=${avatarTs}` : null,
    role: row.role || 'member'
  };
}

async function getPartnersMap(partnerIds) {
  const uniqueIds = Array.from(new Set((partnerIds || []).filter(Boolean).map(Number)));
  const map = new Map();
  if (uniqueIds.length === 0) return map;
  const sb = getSupabase();
  const { data, error } = await sb
    .from('users')
    .select('id, username, display_name, gender, avatar_color, avatar_updated_at, role, relationship_status, relationship_partner_id')
    .in('id', uniqueIds);
  throwIfError(error);
  for (const row of data || []) {
    map.set(Number(row.id), row);
  }
  return map;
}

function shapeUser(row, cosmeticsMap, partnersMap = new Map(), includePrivate = false) {
  if (!row) return null;
  const uid = Number(row.id);
  const avatarTs = row.avatar_updated_at ? new Date(row.avatar_updated_at).getTime() : 0;
  const coverTs = row.cover_updated_at ? new Date(row.cover_updated_at).getTime() : 0;
  const relStatus = row.relationship_status || 'none';
  const rawPartnerId = row.relationship_partner_id ? Number(row.relationship_partner_id) : null;
  const partnerRow = rawPartnerId ? partnersMap.get(rawPartnerId) || null : null;
  const isMutual = Boolean(
    partnerRow &&
    (relStatus === 'in_relationship' || relStatus === 'engaged') &&
    Number(partnerRow.relationship_partner_id) === uid &&
    partnerRow.relationship_status === relStatus
  );
  const base = {
    id: uid,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    bio: row.bio || '',
    avatar_color: row.avatar_color || '#14b8a6',
    avatar_updated_at: row.avatar_updated_at || null,
    cover_updated_at: row.cover_updated_at || null,
    avatar_url: avatarTs && !Number.isNaN(avatarTs) ? `/api/users/${uid}/avatar?v=${avatarTs}` : null,
    cover_url: coverTs && !Number.isNaN(coverTs) ? `/api/users/${uid}/cover?v=${coverTs}` : null,
    gender: row.gender || null,
    relationship_status: relStatus,
    relationship_partner_id: isMutual ? rawPartnerId : null,
    relationship_since: isMutual ? (row.relationship_since || null) : null,
    relationship_partner: isMutual ? toPartnerBrief(partnerRow) : null,
    coins: Number(row.coins) || 0,
    xp: Number(row.xp) || 0,
    level: Number(row.level) || 1,
    messages_count: Number(row.messages_count) || 0,
    is_banned: Boolean(row.is_banned),
    ban_reason: row.ban_reason || '',
    banned_until: row.banned_until || null,
    muted_until: row.muted_until || null,
    last_seen: row.last_seen,
    created_at: row.created_at,
    active_theme_id: row.active_theme_id ? Number(row.active_theme_id) : null,
    equipped_frame_id: row.equipped_frame_id ? Number(row.equipped_frame_id) : null,
    equipped_badge_id: row.equipped_badge_id ? Number(row.equipped_badge_id) : null,
    equipped_bubble_id: row.equipped_bubble_id ? Number(row.equipped_bubble_id) : null,
    equipped_name_color_id: row.equipped_name_color_id ? Number(row.equipped_name_color_id) : null,
    cosmetics: {
      theme: row.active_theme_id ? cosmeticsMap.get(Number(row.active_theme_id)) || null : null,
      frame: row.equipped_frame_id ? cosmeticsMap.get(Number(row.equipped_frame_id)) || null : null,
      badge: row.equipped_badge_id ? cosmeticsMap.get(Number(row.equipped_badge_id)) || null : null,
      bubble: row.equipped_bubble_id ? cosmeticsMap.get(Number(row.equipped_bubble_id)) || null : null,
      name_color: row.equipped_name_color_id ? cosmeticsMap.get(Number(row.equipped_name_color_id)) || null : null
    }
  };
  if (includePrivate) {
    base.email = row.email;
    base.last_daily_claim = row.last_daily_claim || null;
    base.daily_streak = Number(row.daily_streak) || 0;
  }
  return base;
}

async function formatUsersBatch(rows, includePrivate = false) {
  if (!rows || rows.length === 0) return [];
  const itemIds = [];
  const partnerIds = [];
  for (const r of rows) {
    for (const f of EQUIP_FIELDS) {
      if (r[f]) itemIds.push(r[f]);
    }
    if (r.relationship_partner_id) {
      partnerIds.push(r.relationship_partner_id);
    }
  }
  const [cosmeticsMap, partnersMap] = await Promise.all([
    getCosmeticsMap(itemIds),
    getPartnersMap(partnerIds)
  ]);
  return rows.map(r => shapeUser(r, cosmeticsMap, partnersMap, includePrivate));
}

async function formatUser(row, includePrivate = false) {
  if (!row) return null;
  const list = await formatUsersBatch([row], includePrivate);
  return list[0] || null;
}

function toPublicAuthor(user) {
  if (!user) return null;
  const { email: _e, last_daily_claim: _d, daily_streak: _s, ...pub } = user;
  return pub;
}

async function getPublicUserById(id, includePrivate = false) {
  if (!id) return null;
  const sb = getSupabase();
  const { data, error } = await sb.from('users').select(USER_SELECT).eq('id', Number(id)).maybeSingle();
  throwIfError(error);
  return data ? formatUser(data, includePrivate) : null;
}

async function formatMessagesBatch(rows) {
  if (!rows || rows.length === 0) return [];
  const sb = getSupabase();
  const msgIds = rows.map(r => Number(r.id));
  const userIds = Array.from(new Set(rows.map(r => Number(r.user_id)).filter(Boolean)));
  const replyIds = Array.from(new Set(rows.map(r => r.reply_to_id).filter(Boolean).map(Number)));

  const [usersRes, reactsRes, repliesRes] = await Promise.all([
    userIds.length
      ? sb.from('users').select(USER_SELECT).in('id', userIds)
      : Promise.resolve({ data: [], error: null }),
    msgIds.length
      ? sb.from('message_reactions').select('message_id, user_id, emoji').in('message_id', msgIds)
      : Promise.resolve({ data: [], error: null }),
    replyIds.length
      ? sb.from('messages').select('id, user_id, content, type, is_deleted').in('id', replyIds)
      : Promise.resolve({ data: [], error: null })
  ]);

  throwIfError(usersRes.error);
  throwIfError(reactsRes.error);
  throwIfError(repliesRes.error);

  // Include reply authors if missing from main userIds
  const extraReplyUserIds = (repliesRes.data || [])
    .map(r => Number(r.user_id))
    .filter(id => id && !userIds.includes(id));

  let allUserRows = usersRes.data || [];
  if (extraReplyUserIds.length > 0) {
    const extraRes = await sb.from('users').select(USER_SELECT).in('id', Array.from(new Set(extraReplyUserIds)));
    throwIfError(extraRes.error);
    allUserRows = allUserRows.concat(extraRes.data || []);
  }

  const formattedUsers = await formatUsersBatch(allUserRows, false);
  const userMap = new Map(formattedUsers.map(u => [u.id, u]));

  const replyMap = new Map();
  for (const r of repliesRes.data || []) {
    const replyAuthor = userMap.get(Number(r.user_id));
    replyMap.set(Number(r.id), {
      id: Number(r.id),
      content: r.is_deleted ? 'تم حذف هذه الرسالة' : String(r.content || '').slice(0, 120),
      type: r.type,
      display_name: replyAuthor?.display_name || 'عضو',
      username: replyAuthor?.username || ''
    });
  }

  // Group reactions: message_id -> emoji -> Set<user_id>
  const reactionMap = new Map();
  for (const rx of reactsRes.data || []) {
    const mid = Number(rx.message_id);
    if (!reactionMap.has(mid)) reactionMap.set(mid, new Map());
    const emap = reactionMap.get(mid);
    if (!emap.has(rx.emoji)) emap.set(rx.emoji, []);
    emap.get(rx.emoji).push(Number(rx.user_id));
  }

  return rows.map(row => {
    const mid = Number(row.id);
    const emap = reactionMap.get(mid);
    const reactions = emap
      ? Array.from(emap.entries()).map(([emoji, user_ids]) => ({
          emoji,
          count: user_ids.length,
          user_ids
        }))
      : [];
    return {
      id: mid,
      room_id: row.room_id ? Number(row.room_id) : null,
      dm_thread_id: row.dm_thread_id ? Number(row.dm_thread_id) : null,
      user_id: Number(row.user_id),
      author: userMap.get(Number(row.user_id)) || null,
      content: row.is_deleted ? '' : row.content,
      type: row.type,
      metadata: safeParseJson(row.metadata, {}),
      reply_to_id: row.reply_to_id ? Number(row.reply_to_id) : null,
      reply_to: row.reply_to_id ? replyMap.get(Number(row.reply_to_id)) || null : null,
      is_deleted: Boolean(row.is_deleted),
      is_pinned: Boolean(row.is_pinned),
      created_at: row.created_at,
      edited_at: row.edited_at || null,
      reactions
    };
  });
}

async function formatMessage(row) {
  if (!row) return null;
  const list = await formatMessagesBatch([row]);
  return list[0] || null;
}

module.exports = {
  DEFAULT_SETTINGS,
  USER_SELECT,
  safeParseJson,
  hydrateItem,
  buildPublicSettings,
  formatRoom,
  throwIfError,
  getSettings,
  setSetting,
  setSettingsBatch,
  invalidateSettingsCache,
  invalidateCosmeticsCache,
  logAudit,
  getItemById,
  getItemBySku,
  toPublicAuthor,
  toPartnerBrief,
  formatUser,
  formatUsersBatch,
  getPublicUserById,
  formatMessage,
  formatMessagesBatch
};
