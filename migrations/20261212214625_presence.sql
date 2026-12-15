-- Read and announce presence on a private family topic. No message bodies
-- are stored and no Broadcast permissions are required.
CREATE POLICY shopping_presence_read ON realtime.messages
  FOR SELECT TO authenticated
  USING (extension = 'presence' AND EXISTS (
    SELECT 1 FROM public.family_members AS m
    WHERE m.user_id = (SELECT auth.uid())
      AND (SELECT realtime.topic()) = 'shopping:' || m.family_id::text
  ));
CREATE POLICY shopping_presence_write ON realtime.messages
  FOR INSERT TO authenticated
  WITH CHECK (extension = 'presence' AND EXISTS (
    SELECT 1 FROM public.family_members AS m
    WHERE m.user_id = (SELECT auth.uid())
      AND (SELECT realtime.topic()) = 'shopping:' || m.family_id::text
  ));
