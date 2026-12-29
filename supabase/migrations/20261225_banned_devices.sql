-- =============================================================================
-- Migration: Device Fingerprint Banning (banned_devices + user_devices.fingerprint_hash)
-- Safe & idempotent for both fresh and existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

-- Ensure user_devices exists (in case this runs standalone) and add fingerprint_hash column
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

ALTER TABLE public.user_devices
  ADD COLUMN IF NOT EXISTS fingerprint_hash TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_user_devices_fp ON public.user_devices (fingerprint_hash) WHERE fingerprint_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_devices_key ON public.user_devices (device_key);

ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;

-- Table storing banned device IDs & hardware/browser fingerprints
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

ALTER TABLE public.banned_devices ENABLE ROW LEVEL SECURITY;

COMMIT;
