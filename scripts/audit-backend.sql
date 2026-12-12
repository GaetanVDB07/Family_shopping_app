-- Apply once after the public application tables exist and before deploying the API.
-- Safe to reapply. Existing families have a 30-day transition to renewable codes.
BEGIN;

ALTER TABLE public.families ADD COLUMN IF NOT EXISTS code_expires_at timestamptz
  NOT NULL DEFAULT (now() + interval '30 days');

-- Only the server's database connection needs access to operational records.
CREATE SCHEMA IF NOT EXISTS shopping_private;
REVOKE ALL ON SCHEMA shopping_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS shopping_private.join_attempts (
  user_id uuid PRIMARY KEY,
  attempts integer NOT NULL,
  resets_at timestamptz NOT NULL
);

-- Keep a receipt when an item is deleted, so that a late retry never recreates it.
-- Only the insert transaction can see a receipt without an item_id.
CREATE TABLE IF NOT EXISTS shopping_private.create_receipts (
  user_id uuid NOT NULL,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  mutation_id text NOT NULL,
  item_id integer,
  PRIMARY KEY (user_id, family_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS shopping_private.account_deletions (
  user_id uuid PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  last_attempt_at timestamptz
);

REVOKE ALL ON ALL TABLES IN SCHEMA shopping_private FROM PUBLIC, anon, authenticated;
COMMIT;
