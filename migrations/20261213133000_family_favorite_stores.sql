-- Families start with no ranking. Personal metadata is never shared.
ALTER TABLE shopping_private.shopping_preferences
  ADD COLUMN favorite_stores text[] NOT NULL DEFAULT '{}'::text[];
