-- The local Realtime channel join checks read access to Broadcast before
-- subscribing to Presence. Limit both to the current family's private topic.
-- Only presence may be sent. There is no client Broadcast write policy.
ALTER POLICY shopping_presence_read ON realtime.messages
  USING (extension IN ('presence', 'broadcast') AND topic = (SELECT realtime.topic()) AND EXISTS (
    SELECT 1 FROM public.family_members AS m
    WHERE m.user_id = (SELECT auth.uid())
      AND (SELECT realtime.topic()) = 'shopping:' || m.family_id::text
  ));
