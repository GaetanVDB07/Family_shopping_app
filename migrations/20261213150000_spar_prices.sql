ALTER TABLE shopping_private.shopping_preferences ADD COLUMN spar_store text
  CHECK (spar_store IS NULL OR (spar_store ~ '^spar-[a-z0-9-]{1,90}$' AND 'SPAR' = ANY(favorite_stores)));

CREATE TABLE shopping_private.spar_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  store text NOT NULL CHECK (store ~ '^spar-[a-z0-9-]{1,90}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  barcode text CHECK (barcode ~ '^([0-9]{8}|[0-9]{12,14})$'),
  cents integer NOT NULL CHECK (cents BETWEEN 1 AND 999999),
  observed_on date NOT NULL,
  source text NOT NULL CHECK (source IN ('receipt', 'shelf')),
  discounted boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (family_id, store, observed_on, barcode, name, cents, source, discounted)
);
REVOKE ALL ON shopping_private.spar_prices FROM PUBLIC, anon, authenticated;
CREATE INDEX spar_price_history ON shopping_private.spar_prices(family_id, store, observed_on DESC, created_at DESC);
