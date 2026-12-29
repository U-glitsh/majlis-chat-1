-- =============================================================================
-- Migration: Account Profile Avatar & Cover Photo Support
-- Safe & idempotent for existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS avatar_data TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS avatar_mime TEXT DEFAULT NULL
    CHECK (avatar_mime IS NULL OR avatar_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cover_data TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cover_mime TEXT DEFAULT NULL
    CHECK (cover_mime IS NULL OR cover_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  ADD COLUMN IF NOT EXISTS cover_updated_at TIMESTAMPTZ DEFAULT NULL;

COMMIT;
