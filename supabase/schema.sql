-- =============================================================================
-- مجلس (Majlis Chat) — Supabase PostgreSQL Schema, RLS Policies & Atomic RPCs
-- Run this file first in: Supabase Dashboard -> SQL Editor -> New Query
-- =============================================================================

-- 1. TABLES
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.store_items (
  id BIGSERIAL PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('theme', 'frame', 'badge', 'bubble', 'name_color', 'gift')),
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  rarity TEXT NOT NULL DEFAULT 'common' CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
  icon TEXT NOT NULL DEFAULT '✨',
  preview_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_free BOOLEAN NOT NULL DEFAULT FALSE,
  sales_count INTEGER NOT NULL DEFAULT 0 CHECK (sales_count >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'vip', 'moderator', 'admin', 'owner')),
  bio TEXT NOT NULL DEFAULT '',
  avatar_color TEXT NOT NULL DEFAULT '#14b8a6',
  avatar_data TEXT DEFAULT NULL,
  avatar_mime TEXT DEFAULT NULL CHECK (avatar_mime IS NULL OR avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  avatar_updated_at TIMESTAMPTZ DEFAULT NULL,
  cover_data TEXT DEFAULT NULL,
  cover_mime TEXT DEFAULT NULL CHECK (cover_mime IS NULL OR cover_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  cover_updated_at TIMESTAMPTZ DEFAULT NULL,
  gender TEXT DEFAULT NULL CHECK (gender IS NULL OR gender IN ('male', 'female')),
  relationship_status TEXT NOT NULL DEFAULT 'none' CHECK (relationship_status IN ('none', 'single', 'in_relationship', 'engaged')),
  relationship_partner_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL DEFAULT NULL,
  relationship_since TIMESTAMPTZ DEFAULT NULL,
  coins INTEGER NOT NULL DEFAULT 150 CHECK (coins >= 0),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
  messages_count INTEGER NOT NULL DEFAULT 0 CHECK (messages_count >= 0),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT NOT NULL DEFAULT '',
  banned_until TIMESTAMPTZ DEFAULT NULL,
  muted_until TIMESTAMPTZ DEFAULT NULL,
  active_theme_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  equipped_frame_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  equipped_badge_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  equipped_bubble_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  equipped_name_color_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  last_daily_claim TEXT DEFAULT NULL,
  daily_streak INTEGER NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
  last_message_reward_at BIGINT NOT NULL DEFAULT 0,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON public.users (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_coins_desc ON public.users (coins DESC);
CREATE INDEX IF NOT EXISTS idx_users_messages_desc ON public.users (messages_count DESC, xp DESC);
CREATE INDEX IF NOT EXISTS idx_users_relationship_partner ON public.users (relationship_partner_id) WHERE relationship_partner_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.rooms (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '💬',
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'tech', 'games', 'vip')),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  min_role TEXT NOT NULL DEFAULT 'member' CHECK (min_role IN ('member', 'vip', 'moderator', 'admin', 'owner')),
  slow_mode_seconds INTEGER NOT NULL DEFAULT 0 CHECK (slow_mode_seconds >= 0 AND slow_mode_seconds <= 300),
  coin_reward INTEGER DEFAULT NULL CHECK (coin_reward IS NULL OR coin_reward >= 0),
  created_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.dm_threads (
  id BIGSERIAL PRIMARY KEY,
  user_a BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  user_b BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT dm_threads_order_chk CHECK (user_a < user_b),
  UNIQUE (user_a, user_b)
);

CREATE INDEX IF NOT EXISTS idx_dm_threads_user_a ON public.dm_threads (user_a, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_dm_threads_user_b ON public.dm_threads (user_b, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.messages (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT REFERENCES public.rooms(id) ON DELETE CASCADE,
  dm_thread_id BIGINT REFERENCES public.dm_threads(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'gift', 'tip', 'system')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  reply_to_id BIGINT REFERENCES public.messages(id) ON DELETE SET NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  edited_at TIMESTAMPTZ DEFAULT NULL,
  CONSTRAINT messages_target_chk CHECK (
    (room_id IS NOT NULL AND dm_thread_id IS NULL) OR
    (room_id IS NULL AND dm_thread_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_messages_room ON public.messages (room_id, id DESC) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_room_pinned ON public.messages (room_id, id DESC) WHERE room_id IS NOT NULL AND is_pinned = TRUE AND is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_messages_dm ON public.messages (dm_thread_id, id DESC) WHERE dm_thread_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_room_user_recent ON public.messages (room_id, user_id, created_at DESC) WHERE room_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.message_reactions (
  id BIGSERIAL PRIMARY KEY,
  message_id BIGINT NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_reactions_message ON public.message_reactions (message_id);

CREATE TABLE IF NOT EXISTS public.user_inventory (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  item_id BIGINT NOT NULL REFERENCES public.store_items(id) ON DELETE CASCADE,
  price_paid INTEGER NOT NULL DEFAULT 0 CHECK (price_paid >= 0),
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_user ON public.user_inventory (user_id, purchased_at DESC);

CREATE TABLE IF NOT EXISTS public.transactions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  related_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  related_item_id BIGINT REFERENCES public.store_items(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user ON public.transactions (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON public.transactions (type);

CREATE TABLE IF NOT EXISTS public.site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reports (
  id BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reported_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  message_id BIGINT REFERENCES public.messages(id) ON DELETE SET NULL,
  room_id BIGINT REFERENCES public.rooms(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  resolved_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  resolution_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON public.reports (status, id DESC);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_id ON public.audit_logs (id DESC);

CREATE TABLE IF NOT EXISTS public.coin_packages (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  coins INTEGER NOT NULL CHECK (coins > 0),
  bonus_coins INTEGER NOT NULL DEFAULT 0 CHECK (bonus_coins >= 0),
  price_egp NUMERIC(10, 2) NOT NULL CHECK (price_egp > 0),
  badge TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.coin_purchase_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  package_id BIGINT REFERENCES public.coin_packages(id) ON DELETE SET NULL,
  package_name TEXT NOT NULL,
  coins_amount INTEGER NOT NULL CHECK (coins_amount > 0),
  price_egp NUMERIC(10, 2) NOT NULL CHECK (price_egp > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('vodafone_cash', 'orange_cash')),
  target_wallet_number TEXT NOT NULL,
  sender_phone TEXT NOT NULL CHECK (sender_phone ~ '^01[0125][0-9]{8}$'),
  screenshot_data TEXT NOT NULL CHECK (length(screenshot_data) > 0),
  screenshot_mime TEXT NOT NULL CHECK (screenshot_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  screenshot_size INTEGER NOT NULL CHECK (screenshot_size > 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coin_purchase_requests_user ON public.coin_purchase_requests (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_coin_purchase_requests_status ON public.coin_purchase_requests (status, id DESC);

CREATE TABLE IF NOT EXISTS public.relationship_requests (
  id BIGSERIAL PRIMARY KEY,
  requester_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status_type TEXT NOT NULL CHECK (status_type IN ('in_relationship', 'engaged')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT rel_req_diff_users_chk CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_rel_req_pending_pair
  ON public.relationship_requests (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id))
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rel_req_recipient_pending
  ON public.relationship_requests (recipient_id, state)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_rel_req_requester_pending
  ON public.relationship_requests (requester_id, state)
  WHERE state = 'pending';

CREATE TABLE IF NOT EXISTS public.friend_requests (
  id BIGSERIAL PRIMARY KEY,
  requester_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected', 'cancelled', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT friend_req_diff_users_chk CHECK (requester_id <> recipient_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_req_active_pair
  ON public.friend_requests (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id))
  WHERE state IN ('pending', 'accepted');
CREATE INDEX IF NOT EXISTS idx_friend_req_recipient_pending
  ON public.friend_requests (recipient_id, state)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_friend_req_requester_pending
  ON public.friend_requests (requester_id, state)
  WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_friend_req_accepted_requester
  ON public.friend_requests (requester_id)
  WHERE state = 'accepted';
CREATE INDEX IF NOT EXISTS idx_friend_req_accepted_recipient
  ON public.friend_requests (recipient_id)
  WHERE state = 'accepted';

CREATE TABLE IF NOT EXISTS public.user_devices (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_key TEXT NOT NULL,
  fingerprint_hash TEXT DEFAULT NULL,
  device_name TEXT NOT NULL DEFAULT 'جهاز غير معروف',
  device_type TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('desktop', 'mobile', 'tablet', 'unknown')),
  browser TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT 'غير معروف',
  country_code TEXT NOT NULL DEFAULT '',
  is_trusted BOOLEAN NOT NULL DEFAULT FALSE,
  trusted_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  trusted_at TIMESTAMPTZ DEFAULT NULL,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  login_count INTEGER NOT NULL DEFAULT 1 CHECK (login_count >= 1),
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_key)
);

CREATE INDEX IF NOT EXISTS idx_user_devices_user ON public.user_devices (user_id, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_user_devices_last_seen ON public.user_devices (last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_user_devices_fp ON public.user_devices (fingerprint_hash) WHERE fingerprint_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_devices_key ON public.user_devices (device_key);

CREATE TABLE IF NOT EXISTS public.banned_devices (
  id BIGSERIAL PRIMARY KEY,
  device_key TEXT DEFAULT NULL,
  fingerprint_hash TEXT DEFAULT NULL,
  ip_address TEXT DEFAULT NULL,
  device_name TEXT NOT NULL DEFAULT 'جهاز محظور',
  reason TEXT NOT NULL DEFAULT 'تم حظر هذا الجهاز من دخول الموقع',
  banned_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  banned_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  banned_until TIMESTAMPTZ DEFAULT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_banned_devices_active ON public.banned_devices (is_active, id DESC);
CREATE INDEX IF NOT EXISTS idx_banned_devices_key ON public.banned_devices (device_key) WHERE is_active = TRUE AND device_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_banned_devices_fp ON public.banned_devices (fingerprint_hash) WHERE is_active = TRUE AND fingerprint_hash IS NOT NULL;

-- 2. ROW LEVEL SECURITY (Strict Deny-By-Default for anon/authenticated)
-- All application reads/writes go through authenticated Vercel API routes
-- using SUPABASE_SERVICE_ROLE_KEY, which bypasses RLS safely on the server.
-- -----------------------------------------------------------------------------

ALTER TABLE public.store_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_purchase_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.relationship_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_devices ENABLE ROW LEVEL SECURITY;

-- 3. ATOMIC RPC FUNCTIONS (Row-level locked transactions, service_role only)
-- -----------------------------------------------------------------------------

-- 3.1 Adjust user coins atomically
CREATE OR REPLACE FUNCTION public.adjust_coins(
  p_user_id BIGINT,
  p_amount INTEGER,
  p_type TEXT,
  p_description TEXT DEFAULT '',
  p_related_user_id BIGINT DEFAULT NULL,
  p_related_item_id BIGINT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current INTEGER;
  v_next INTEGER;
BEGIN
  SELECT coins INTO v_current FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المستخدم غير موجود';
  END IF;

  IF p_amount = 0 THEN
    RETURN v_current;
  END IF;

  v_next := v_current + p_amount;
  IF v_next < 0 THEN
    RAISE EXCEPTION 'رصيد العملات غير كافٍ لإتمام العملية';
  END IF;

  UPDATE public.users SET coins = v_next WHERE id = p_user_id;

  INSERT INTO public.transactions (user_id, type, amount, balance_after, description, related_user_id, related_item_id)
  VALUES (p_user_id, p_type, p_amount, v_next, COALESCE(p_description, ''), p_related_user_id, p_related_item_id);

  RETURN v_next;
END;
$$;

-- 3.2 Atomic user registration with free items + signup bonus
CREATE OR REPLACE FUNCTION public.register_user_atomic(
  p_username TEXT,
  p_display_name TEXT,
  p_email TEXT,
  p_password_hash TEXT,
  p_avatar_color TEXT,
  p_default_theme_id BIGINT,
  p_signup_bonus INTEGER
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid BIGINT;
BEGIN
  INSERT INTO public.users (username, display_name, email, password_hash, role, avatar_color, coins, active_theme_id)
  VALUES (LOWER(p_username), p_display_name, LOWER(p_email), p_password_hash, 'member', p_avatar_color, 0, p_default_theme_id)
  RETURNING id INTO v_uid;

  INSERT INTO public.user_inventory (user_id, item_id, price_paid)
  SELECT v_uid, id, 0 FROM public.store_items WHERE is_free = TRUE
  ON CONFLICT (user_id, item_id) DO NOTHING;

  IF COALESCE(p_signup_bonus, 0) > 0 THEN
    PERFORM public.adjust_coins(v_uid, p_signup_bonus, 'signup_bonus', 'مكافأة الترحيب عند التسجيل', NULL, NULL);
  END IF;

  RETURN v_uid;
END;
$$;

-- 3.3 Atomic daily streak bonus claim
CREATE OR REPLACE FUNCTION public.claim_daily_bonus(
  p_user_id BIGINT,
  p_today TEXT,
  p_yesterday TEXT,
  p_base_bonus INTEGER,
  p_streak_bonus INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_last_claim TEXT;
  v_streak INTEGER;
  v_next_streak INTEGER;
  v_reward INTEGER;
  v_balance INTEGER;
BEGIN
  SELECT last_daily_claim, daily_streak INTO v_last_claim, v_streak
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'المستخدم غير موجود';
  END IF;

  IF v_last_claim = p_today THEN
    RAISE EXCEPTION 'لقد استلمت مكافأتك اليومية بالفعل — عُد غداً!';
  END IF;

  IF v_last_claim = p_yesterday THEN
    v_next_streak := COALESCE(v_streak, 0) + 1;
  ELSE
    v_next_streak := 1;
  END IF;

  v_reward := GREATEST(0, p_base_bonus) + LEAST(v_next_streak - 1, 6) * GREATEST(0, p_streak_bonus);

  UPDATE public.users
  SET last_daily_claim = p_today, daily_streak = v_next_streak
  WHERE id = p_user_id;

  v_balance := public.adjust_coins(
    p_user_id,
    v_reward,
    'daily_bonus',
    'المكافأة اليومية (سلسلة ' || v_next_streak || ' يوم)',
    NULL,
    NULL
  );

  RETURN jsonb_build_object('reward', v_reward, 'streak', v_next_streak, 'coins', v_balance);
END;
$$;

-- 3.4 Atomic coin transfer between two users (with deadlock-safe locking order)
CREATE OR REPLACE FUNCTION public.transfer_coins(
  p_sender_id BIGINT,
  p_recipient_id BIGINT,
  p_amount INTEGER,
  p_fee_pct INTEGER,
  p_note TEXT DEFAULT '',
  p_room_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_first BIGINT;
  v_second BIGINT;
  v_sender_name TEXT;
  v_recipient_name TEXT;
  v_fee INTEGER;
  v_net INTEGER;
  v_sender_bal INTEGER;
  v_recipient_bal INTEGER;
  v_msg_id BIGINT := NULL;
  v_clean_note TEXT := COALESCE(TRIM(p_note), '');
  v_desc_out TEXT;
  v_desc_in TEXT;
  v_room_exists BOOLEAN;
BEGIN
  IF p_sender_id = p_recipient_id THEN
    RAISE EXCEPTION 'لا يمكنك تحويل العملات لنفسك';
  END IF;

  -- Lock rows in ascending ID order to prevent deadlocks
  v_first := LEAST(p_sender_id, p_recipient_id);
  v_second := GREATEST(p_sender_id, p_recipient_id);
  PERFORM 1 FROM public.users WHERE id IN (v_first, v_second) ORDER BY id FOR UPDATE;

  SELECT display_name INTO v_sender_name FROM public.users WHERE id = p_sender_id;
  SELECT display_name INTO v_recipient_name FROM public.users WHERE id = p_recipient_id;
  IF v_sender_name IS NULL OR v_recipient_name IS NULL THEN
    RAISE EXCEPTION 'المستخدم المستلم غير موجود';
  END IF;

  v_fee := FLOOR((p_amount * GREATEST(0, LEAST(50, p_fee_pct))) / 100.0)::INTEGER;
  v_net := p_amount - v_fee;

  v_desc_out := 'تحويل إلى ' || v_recipient_name || CASE WHEN v_clean_note <> '' THEN ' — ' || v_clean_note ELSE '' END;
  v_desc_in := 'تحويل من ' || v_sender_name || CASE WHEN v_clean_note <> '' THEN ' — ' || v_clean_note ELSE '' END;

  v_sender_bal := public.adjust_coins(p_sender_id, -p_amount, 'transfer_out', v_desc_out, p_recipient_id, NULL);
  v_recipient_bal := public.adjust_coins(p_recipient_id, v_net, 'transfer_in', v_desc_in, p_sender_id, NULL);

  IF p_room_id IS NOT NULL THEN
    SELECT EXISTS(SELECT 1 FROM public.rooms WHERE id = p_room_id) INTO v_room_exists;
    IF v_room_exists THEN
      INSERT INTO public.messages (room_id, user_id, content, type, metadata)
      VALUES (
        p_room_id,
        p_sender_id,
        CASE WHEN v_clean_note <> '' THEN v_clean_note ELSE 'تحويل ' || v_net || ' عملة إلى ' || v_recipient_name END,
        'tip',
        jsonb_build_object(
          'amount', v_net,
          'recipient_id', p_recipient_id,
          'recipient_name', v_recipient_name
        )
      )
      RETURNING id INTO v_msg_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'sender_balance', v_sender_bal,
    'recipient_balance', v_recipient_bal,
    'fee', v_fee,
    'net_received', v_net,
    'message_id', v_msg_id
  );
END;
$$;

-- 3.5 Atomic store item purchase + inventory insert + optional auto-equip
CREATE OR REPLACE FUNCTION public.purchase_store_item(
  p_user_id BIGINT,
  p_item_id BIGINT,
  p_auto_equip BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.store_items%ROWTYPE;
  v_price INTEGER;
  v_next_coins INTEGER;
BEGIN
  SELECT * INTO v_item FROM public.store_items WHERE id = p_item_id AND is_active = TRUE FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'العنصر غير متاح في المتجر';
  END IF;

  IF v_item.category = 'gift' THEN
    RAISE EXCEPTION 'الهدايا تُرسل مباشرة داخل المحادثات عبر زر الهدية 🎁';
  END IF;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المستخدم غير موجود';
  END IF;

  IF EXISTS(SELECT 1 FROM public.user_inventory WHERE user_id = p_user_id AND item_id = p_item_id) THEN
    RAISE EXCEPTION 'أنت تمتلك هذا العنصر بالفعل!';
  END IF;

  v_price := CASE WHEN v_item.is_free THEN 0 ELSE GREATEST(0, v_item.price) END;

  IF v_price > 0 THEN
    v_next_coins := public.adjust_coins(
      p_user_id,
      -v_price,
      'purchase',
      'شراء «' || v_item.name || '» من المتجر',
      NULL,
      v_item.id
    );
  ELSE
    SELECT coins INTO v_next_coins FROM public.users WHERE id = p_user_id;
  END IF;

  INSERT INTO public.user_inventory (user_id, item_id, price_paid)
  VALUES (p_user_id, v_item.id, v_price);

  UPDATE public.store_items SET sales_count = sales_count + 1 WHERE id = v_item.id;

  IF p_auto_equip THEN
    IF v_item.category = 'theme' THEN
      UPDATE public.users SET active_theme_id = v_item.id WHERE id = p_user_id;
    ELSIF v_item.category = 'frame' THEN
      UPDATE public.users SET equipped_frame_id = v_item.id WHERE id = p_user_id;
    ELSIF v_item.category = 'badge' THEN
      UPDATE public.users SET equipped_badge_id = v_item.id WHERE id = p_user_id;
    ELSIF v_item.category = 'bubble' THEN
      UPDATE public.users SET equipped_bubble_id = v_item.id WHERE id = p_user_id;
    ELSIF v_item.category = 'name_color' THEN
      UPDATE public.users SET equipped_name_color_id = v_item.id WHERE id = p_user_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('coins', v_next_coins, 'price', v_price);
END;
$$;

-- 3.6 Atomic gift sending
CREATE OR REPLACE FUNCTION public.send_gift(
  p_sender_id BIGINT,
  p_recipient_id BIGINT,
  p_item_id BIGINT,
  p_room_id BIGINT DEFAULT NULL,
  p_dm_thread_id BIGINT DEFAULT NULL,
  p_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_gift public.store_items%ROWTYPE;
  v_first BIGINT;
  v_second BIGINT;
  v_sender_name TEXT;
  v_recipient_name TEXT;
  v_reward_pct INTEGER;
  v_reward_coins INTEGER;
  v_sender_bal INTEGER;
  v_recipient_bal INTEGER;
  v_msg_id BIGINT;
  v_clean_note TEXT := COALESCE(TRIM(p_note), '');
BEGIN
  IF p_sender_id = p_recipient_id THEN
    RAISE EXCEPTION 'لا يمكنك إرسال هدية لنفسك';
  END IF;

  IF (p_room_id IS NULL AND p_dm_thread_id IS NULL) OR (p_room_id IS NOT NULL AND p_dm_thread_id IS NOT NULL) THEN
    RAISE EXCEPTION 'وجهة الهدية غير صالحة';
  END IF;

  SELECT * INTO v_gift FROM public.store_items
  WHERE id = p_item_id AND category = 'gift' AND is_active = TRUE
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الهدية غير متوفرة';
  END IF;

  v_first := LEAST(p_sender_id, p_recipient_id);
  v_second := GREATEST(p_sender_id, p_recipient_id);
  PERFORM 1 FROM public.users WHERE id IN (v_first, v_second) ORDER BY id FOR UPDATE;

  SELECT display_name INTO v_sender_name FROM public.users WHERE id = p_sender_id;
  SELECT display_name INTO v_recipient_name FROM public.users WHERE id = p_recipient_id;
  IF v_sender_name IS NULL OR v_recipient_name IS NULL THEN
    RAISE EXCEPTION 'المستلم غير موجود';
  END IF;

  v_reward_pct := COALESCE((v_gift.preview_data->>'rewardPercent')::INTEGER, 75);
  v_reward_coins := GREATEST(1, FLOOR((v_gift.price * v_reward_pct) / 100.0)::INTEGER);

  v_sender_bal := public.adjust_coins(
    p_sender_id,
    -v_gift.price,
    'gift_sent',
    'إرسال هدية «' || v_gift.name || '» إلى ' || v_recipient_name,
    p_recipient_id,
    v_gift.id
  );
  v_recipient_bal := public.adjust_coins(
    p_recipient_id,
    v_reward_coins,
    'gift_received',
    'استلام هدية «' || v_gift.name || '» من ' || v_sender_name,
    p_sender_id,
    v_gift.id
  );

  UPDATE public.store_items SET sales_count = sales_count + 1 WHERE id = v_gift.id;

  INSERT INTO public.messages (room_id, dm_thread_id, user_id, content, type, metadata)
  VALUES (
    p_room_id,
    p_dm_thread_id,
    p_sender_id,
    CASE WHEN v_clean_note <> '' THEN v_clean_note ELSE v_gift.name END,
    'gift',
    jsonb_build_object(
      'gift_sku', v_gift.sku,
      'gift_name', v_gift.name,
      'gift_icon', v_gift.icon,
      'price', v_gift.price,
      'reward_coins', v_reward_coins,
      'recipient_id', p_recipient_id,
      'recipient_name', v_recipient_name,
      'note', v_clean_note
    )
  )
  RETURNING id INTO v_msg_id;

  IF p_dm_thread_id IS NOT NULL THEN
    UPDATE public.dm_threads SET updated_at = NOW() WHERE id = p_dm_thread_id;
  END IF;

  RETURN jsonb_build_object(
    'sender_balance', v_sender_bal,
    'recipient_balance', v_recipient_bal,
    'reward_coins', v_reward_coins,
    'message_id', v_msg_id
  );
END;
$$;

-- 3.7 Atomic message send + XP/level + coin cooldown reward
CREATE OR REPLACE FUNCTION public.send_message_atomic(
  p_user_id BIGINT,
  p_room_id BIGINT,
  p_dm_thread_id BIGINT,
  p_content TEXT,
  p_reply_to_id BIGINT,
  p_coin_reward INTEGER,
  p_cooldown_ms BIGINT,
  p_now_ms BIGINT,
  p_reward_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_msg_id BIGINT;
  v_new_xp INTEGER;
  v_new_level INTEGER;
  v_earned INTEGER := 0;
  v_new_coins INTEGER;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المستخدم غير موجود';
  END IF;

  INSERT INTO public.messages (room_id, dm_thread_id, user_id, content, type, reply_to_id)
  VALUES (p_room_id, p_dm_thread_id, p_user_id, p_content, 'text', p_reply_to_id)
  RETURNING id INTO v_msg_id;

  IF p_dm_thread_id IS NOT NULL THEN
    UPDATE public.dm_threads SET updated_at = NOW() WHERE id = p_dm_thread_id;
  END IF;

  v_new_xp := COALESCE(v_user.xp, 0) + 10;
  v_new_level := GREATEST(1, FLOOR(v_new_xp / 100.0)::INTEGER + 1);
  v_new_coins := v_user.coins;

  UPDATE public.users
  SET messages_count = messages_count + 1,
      xp = v_new_xp,
      level = v_new_level,
      last_seen = NOW()
  WHERE id = p_user_id;

  IF COALESCE(p_coin_reward, 0) > 0 AND (p_now_ms - COALESCE(v_user.last_message_reward_at, 0)) >= GREATEST(0, COALESCE(p_cooldown_ms, 0)) THEN
    v_earned := p_coin_reward;
    UPDATE public.users SET last_message_reward_at = p_now_ms WHERE id = p_user_id;
    v_new_coins := public.adjust_coins(p_user_id, v_earned, 'earn_message', p_reward_reason, NULL, NULL);
  END IF;

  RETURN jsonb_build_object(
    'message_id', v_msg_id,
    'earned_coins', v_earned,
    'coins', v_new_coins
  );
END;
$$;

-- 3.8 Atomic reaction toggle
CREATE OR REPLACE FUNCTION public.toggle_reaction_atomic(
  p_message_id BIGINT,
  p_user_id BIGINT,
  p_emoji TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing BIGINT;
BEGIN
  SELECT id INTO v_existing
  FROM public.message_reactions
  WHERE message_id = p_message_id AND user_id = p_user_id AND emoji = p_emoji;

  IF v_existing IS NOT NULL THEN
    DELETE FROM public.message_reactions WHERE id = v_existing;
    RETURN FALSE;
  ELSE
    INSERT INTO public.message_reactions (message_id, user_id, emoji)
    VALUES (p_message_id, p_user_id, p_emoji);
    RETURN TRUE;
  END IF;
END;
$$;

-- 3.9 Atomic coin purchase request review (approve credits coins safely once)
CREATE OR REPLACE FUNCTION public.review_coin_purchase_request(
  p_request_id BIGINT,
  p_reviewer_id BIGINT,
  p_action TEXT,
  p_review_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.coin_purchase_requests%ROWTYPE;
  v_next_status TEXT;
  v_coins INTEGER;
  v_clean_note TEXT := COALESCE(TRIM(p_review_note), '');
  v_method_label TEXT;
BEGIN
  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'إجراء المراجعة غير صالح';
  END IF;

  SELECT * INTO v_req
  FROM public.coin_purchase_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'طلب الشراء غير موجود';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'تمت مراجعة هذا الطلب مسبقاً';
  END IF;

  v_method_label := CASE
    WHEN v_req.payment_method = 'vodafone_cash' THEN 'فودافون كاش'
    WHEN v_req.payment_method = 'orange_cash' THEN 'أورنج كاش'
    ELSE v_req.payment_method
  END;

  IF p_action = 'approve' THEN
    v_next_status := 'approved';
    UPDATE public.coin_purchase_requests
    SET status = v_next_status,
        reviewed_by = p_reviewer_id,
        review_note = v_clean_note,
        reviewed_at = NOW()
    WHERE id = p_request_id;

    v_coins := public.adjust_coins(
      v_req.user_id,
      v_req.coins_amount,
      'coin_purchase',
      'شراء ' || v_req.package_name || ' (' || v_method_label || ' - ' || v_req.sender_phone || ')',
      p_reviewer_id,
      NULL
    );
  ELSE
    v_next_status := 'rejected';
    UPDATE public.coin_purchase_requests
    SET status = v_next_status,
        reviewed_by = p_reviewer_id,
        review_note = v_clean_note,
        reviewed_at = NOW()
    WHERE id = p_request_id;

    SELECT coins INTO v_coins FROM public.users WHERE id = v_req.user_id;
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'user_id', v_req.user_id,
    'status', v_next_status,
    'coins_amount', v_req.coins_amount,
    'package_name', v_req.package_name,
    'coins', v_coins
  );
END;
$$;

-- Lock down SECURITY DEFINER RPCs so only service_role (backend API) can call them
REVOKE EXECUTE ON FUNCTION public.adjust_coins(BIGINT, INTEGER, TEXT, TEXT, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.register_user_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_daily_bonus(BIGINT, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.transfer_coins(BIGINT, BIGINT, INTEGER, INTEGER, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.purchase_store_item(BIGINT, BIGINT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.send_gift(BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.send_message_atomic(BIGINT, BIGINT, BIGINT, TEXT, BIGINT, INTEGER, BIGINT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.toggle_reaction_atomic(BIGINT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.review_coin_purchase_request(BIGINT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.adjust_coins(BIGINT, INTEGER, TEXT, TEXT, BIGINT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.register_user_atomic(TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_daily_bonus(BIGINT, TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.transfer_coins(BIGINT, BIGINT, INTEGER, INTEGER, TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.purchase_store_item(BIGINT, BIGINT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.send_gift(BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.send_message_atomic(BIGINT, BIGINT, BIGINT, TEXT, BIGINT, INTEGER, BIGINT, BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.toggle_reaction_atomic(BIGINT, BIGINT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_coin_purchase_request(BIGINT, BIGINT, TEXT, TEXT) TO service_role;
