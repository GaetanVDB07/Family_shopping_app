-- Earlier hosted installs have these two invoker functions. Their table
-- references are schema-qualified. Leave their bodies, owners and grants alone.
DO $maintenance$
BEGIN
  IF to_regprocedure('public.is_family_member(uuid,uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.is_family_member(uuid, uuid) SET search_path = '';
  END IF;
  IF to_regprocedure('public.is_family_owner(uuid,uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.is_family_owner(uuid, uuid) SET search_path = '';
  END IF;
END
$maintenance$;

-- Evaluate the signed-in identity once per statement. ALTER POLICY retains
-- the existing SELECT scope and authenticated role on all three tables.
ALTER POLICY family_members_select_own ON public.family_members
  USING (user_id = (SELECT auth.uid()));

ALTER POLICY families_select_member ON public.families
  USING (id IN (
    SELECT m.family_id FROM public.family_members AS m
    WHERE m.user_id = (SELECT auth.uid())
  ));

ALTER POLICY grocery_items_select_member ON public.grocery_items
  USING (family_id IN (
    SELECT m.family_id FROM public.family_members AS m
    WHERE m.user_id = (SELECT auth.uid())
  ));
