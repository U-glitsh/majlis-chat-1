-- =============================================================================
-- Migration: Temporary Ban Support (banned_until)
-- Safe & idempotent for existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ DEFAULT NULL;

COMMIT;
