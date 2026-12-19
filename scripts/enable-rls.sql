-- Enable Row Level Security (defense-in-depth for Supabase anon/authenticated clients).
-- The Express API uses DATABASE_URL (postgres role) and bypasses RLS.
-- Realtime subscriptions respect these policies.
BEGIN;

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
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "families_select_member" ON families;
CREATE POLICY "families_select_member"
  ON families
  FOR SELECT
  TO authenticated
  USING (
    id IN (
      SELECT family_id
      FROM public.family_members
      WHERE user_id = (SELECT auth.uid())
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
      FROM public.family_members
      WHERE user_id = (SELECT auth.uid())
    )
  );
COMMIT;
