-- =============================================================================
-- Migration: Facebook-style Friends & Friend Requests System
-- Safe & idempotent for existing Supabase databases
-- Run in Supabase Dashboard -> SQL Editor on an existing Majlis Chat database
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.friend_requests (
  id BIGSERIAL PRIMARY KEY,
  requester_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected', 'cancelled', 'removed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT friend_req_diff_users_chk CHECK (requester_id <> recipient_id)
);

-- Guarantee at most one active (pending or accepted) record per unordered user pair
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

ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;

COMMIT;
