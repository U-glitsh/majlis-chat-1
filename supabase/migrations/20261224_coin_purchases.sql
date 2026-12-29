-- =============================================================================
-- Migration: Coin Purchase System (Vodafone Cash & Orange Cash)
-- Safe & idempotent for both fresh and existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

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

-- Compatibility fix: if an older coin_packages table already exists with a NOT NULL `sku` column
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'coin_packages'
      AND column_name = 'sku'
  ) THEN
    EXECUTE 'ALTER TABLE public.coin_packages ALTER COLUMN sku DROP NOT NULL';
  END IF;
END
$$;

ALTER TABLE public.coin_packages ADD COLUMN IF NOT EXISTS bonus_coins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.coin_packages ADD COLUMN IF NOT EXISTS badge TEXT NOT NULL DEFAULT '';
ALTER TABLE public.coin_packages ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.coin_packages ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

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

ALTER TABLE public.coin_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coin_purchase_requests ENABLE ROW LEVEL SECURITY;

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

REVOKE EXECUTE ON FUNCTION public.review_coin_purchase_request(BIGINT, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_coin_purchase_request(BIGINT, BIGINT, TEXT, TEXT) TO service_role;

-- Wallet settings defaults
INSERT INTO public.site_settings (key, value) VALUES ('vodafone_cash_number', '01033757279') ON CONFLICT (key) DO NOTHING;
INSERT INTO public.site_settings (key, value) VALUES ('orange_cash_number', '01210307569') ON CONFLICT (key) DO NOTHING;
INSERT INTO public.site_settings (key, value) VALUES ('coin_purchase_enabled', '1') ON CONFLICT (key) DO NOTHING;

-- Default coin packages (populates `sku` if that column exists on an older table)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'coin_packages'
      AND column_name = 'sku'
  ) THEN
    INSERT INTO public.coin_packages (id, sku, name, coins, bonus_coins, price_egp, badge, is_active, sort_order) VALUES
      (1, 'pkg_100', 'باقة البداية', 100, 0, 20, '', true, 1),
      (2, 'pkg_300', 'باقة التميز', 300, 0, 50, 'الأكثر طلباً', true, 2),
      (3, 'pkg_700', 'باقة النخبة', 700, 0, 100, 'توفير ممتاز', true, 3),
      (4, 'pkg_1600', 'باقة الملوك', 1600, 0, 200, 'أفضل قيمة', true, 4)
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.coin_packages (id, name, coins, bonus_coins, price_egp, badge, is_active, sort_order) VALUES
      (1, 'باقة البداية', 100, 0, 20, '', true, 1),
      (2, 'باقة التميز', 300, 0, 50, 'الأكثر طلباً', true, 2),
      (3, 'باقة النخبة', 700, 0, 100, 'توفير ممتاز', true, 3),
      (4, 'باقة الملوك', 1600, 0, 200, 'أفضل قيمة', true, 4)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END
$$;

SELECT setval(pg_get_serial_sequence('public.coin_packages', 'id'), COALESCE((SELECT MAX(id) FROM public.coin_packages), 1), true);

COMMIT;
