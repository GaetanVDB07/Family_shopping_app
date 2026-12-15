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
