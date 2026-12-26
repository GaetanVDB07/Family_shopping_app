-- Realtime and list snapshots can arrive before an add response, or replace a lost one.
-- Existing items and creates without a client mutation ID need no reference.
ALTER TABLE public.grocery_items ADD COLUMN create_ref text;
