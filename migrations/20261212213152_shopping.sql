-- The original shared list is represented by NULL, including for old clients.
CREATE TABLE shopping_private.shopping_lists (
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  id text NOT NULL DEFAULT gen_random_uuid()::text,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, id)
);
CREATE UNIQUE INDEX shopping_list_names ON shopping_private.shopping_lists(family_id, lower(name));

ALTER TABLE public.grocery_items
  ADD COLUMN list_id text,
  ADD COLUMN price_cents integer CHECK (price_cents BETWEEN 0 AND 999999),
  ADD COLUMN barcode text CHECK (barcode ~ '^([0-9]{8}|[0-9]{12,14})$'),
  ADD CONSTRAINT grocery_item_family_list_fk FOREIGN KEY (family_id, list_id)
    REFERENCES shopping_private.shopping_lists(family_id, id);
CREATE INDEX grocery_items_family_list_idx ON public.grocery_items(family_id, list_id, archived_at, sort_order);

CREATE TABLE shopping_private.shopping_preferences (
  family_id uuid PRIMARY KEY REFERENCES public.families(id) ON DELETE CASCADE,
  color text NOT NULL CHECK (color IN ('teal','blue','violet','rose','amber')),
  icon text NOT NULL CHECK (icon IN ('home','basket','heart','leaf','star')),
  budget_cents integer CHECK (budget_cents BETWEEN 0 AND 99999999)
);

CREATE TABLE shopping_private.recurring_items (
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  list_id text,
  name text NOT NULL,
  quantity text,
  unit text,
  price_cents integer CHECK (price_cents BETWEEN 0 AND 999999),
  last_added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, id),
  FOREIGN KEY (family_id, list_id) REFERENCES shopping_private.shopping_lists(family_id, id)
);
CREATE UNIQUE INDEX recurring_item_names ON shopping_private.recurring_items
  (family_id, list_id, lower(name)) NULLS NOT DISTINCT;

-- A current checkoff is reversible. Archiving detaches the row from the
-- mutable grocery item so a later repeat purchase has its own snapshot.
CREATE TABLE shopping_private.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  list_id text,
  item_id integer,
  name text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents BETWEEN 0 AND 999999),
  purchased_at timestamptz NOT NULL,
  UNIQUE (family_id, item_id),
  FOREIGN KEY (family_id, list_id) REFERENCES shopping_private.shopping_lists(family_id, id)
);
CREATE INDEX purchases_family_date_idx ON shopping_private.purchases(family_id, purchased_at DESC);
CREATE INDEX purchases_family_list_idx ON shopping_private.purchases(family_id, list_id);
REVOKE ALL ON shopping_private.shopping_lists, shopping_private.shopping_preferences,
  shopping_private.recurring_items, shopping_private.purchases FROM PUBLIC, anon, authenticated;
