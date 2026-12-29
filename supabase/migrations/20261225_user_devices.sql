-- =============================================================================
-- Migration: Account Devices & Trusted Devices Tracking
-- Safe & idempotent for both fresh and existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.user_devices (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_key TEXT NOT NULL,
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

ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;

COMMIT;
