-- v1.13 baseline for fresh databases and existing v1.11 / v1.12 installations.
CREATE TABLE IF NOT EXISTS public.families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  created_at timestamp NOT NULL DEFAULT now(),
  created_by uuid NOT NULL
);
CREATE TABLE IF NOT EXISTS public.family_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  user_id uuid NOT NULL, user_email text NOT NULL, user_name text,
  joined_at timestamp NOT NULL DEFAULT now(), role text NOT NULL DEFAULT 'member',
  CONSTRAINT family_members_family_user_unique UNIQUE (family_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.grocery_items (
  id serial PRIMARY KEY, name text NOT NULL, quantity text, unit text, notes text,
  completed boolean NOT NULL DEFAULT false, added_by uuid NOT NULL, added_by_name text,
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  added_at timestamp NOT NULL DEFAULT now(), sort_order integer NOT NULL DEFAULT 0,
  completed_at timestamp, archived_at timestamp, created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS family_members_user_family_idx ON public.family_members(user_id, family_id);
CREATE INDEX IF NOT EXISTS grocery_items_active_list_idx ON public.grocery_items(family_id, archived_at, sort_order, added_at);
CREATE INDEX IF NOT EXISTS grocery_items_history_idx ON public.grocery_items(family_id, completed_at, archived_at, added_at);

-- Apply once after the public application tables exist and before deploying the API.
-- Safe to reapply. Existing families have a 30-day transition to renewable codes.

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

-- Enable Row Level Security (defense-in-depth for Supabase anon/authenticated clients).
-- The Express API uses DATABASE_URL (postgres role) and bypasses RLS.
-- Realtime subscriptions respect these policies.

ALTER TABLE family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE families ENABLE ROW LEVEL SECURITY;
ALTER TABLE grocery_items ENABLE ROW LEVEL SECURITY;

-- Supabase defaults depend on the project creation date. Browser clients only
-- read through RLS. All writes go through the authenticated application API.
REVOKE ALL ON family_members, families, grocery_items FROM anon, authenticated;
GRANT SELECT ON family_members, grocery_items TO authenticated;
GRANT SELECT (id, name, created_at, created_by) ON families TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON family_members, families, grocery_items TO service_role;
GRANT USAGE, SELECT ON SEQUENCE grocery_items_id_seq TO service_role;

DROP POLICY IF EXISTS "family_members_select_own" ON family_members;
CREATE POLICY "family_members_select_own"
  ON family_members
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "families_select_member" ON families;
CREATE POLICY "families_select_member"
  ON families
  FOR SELECT
  TO authenticated
  USING (
    id IN (
      SELECT family_id
      FROM family_members
      WHERE user_id = auth.uid()
    )
  );


DROP POLICY IF EXISTS "grocery_items_select_member" ON grocery_items;
CREATE POLICY "grocery_items_select_member"
  ON grocery_items
  FOR SELECT
  TO authenticated
  USING (
    family_id IN (
      SELECT family_id
      FROM family_members
      WHERE user_id = auth.uid()
    )
  );

-- Only grocery rows are subscribed to by the app. Retain the existing family
-- publications for compatibility. Re-running release setup must be safe.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['grocery_items', 'families', 'family_members']
  LOOP
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', target);
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = target
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', target);
    END IF;
  END LOOP;
END $$;
