-- =============================================================================
-- Migration: Mutual Relationship Status & Gender Support (Facebook-style)
-- Safe & idempotent for existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS gender TEXT DEFAULT NULL
    CHECK (gender IS NULL OR gender IN ('male', 'female')),
  ADD COLUMN IF NOT EXISTS relationship_status TEXT NOT NULL DEFAULT 'none'
    CHECK (relationship_status IN ('none', 'single', 'in_relationship', 'engaged')),
  ADD COLUMN IF NOT EXISTS relationship_partner_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS relationship_since TIMESTAMPTZ DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_users_relationship_partner
  ON public.users (relationship_partner_id)
  WHERE relationship_partner_id IS NOT NULL;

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

ALTER TABLE public.relationship_requests ENABLE ROW LEVEL SECURITY;

COMMIT;
