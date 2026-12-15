-- Historical store prices lack basket totals and cannot be backfilled safely.
CREATE TABLE shopping_private.receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  store text NOT NULL,
  day date NOT NULL,
  total_cents integer NOT NULL CHECK (total_cents BETWEEN 1 AND 99999999),
  fingerprint text NOT NULL,
  UNIQUE (family_id, fingerprint),
  UNIQUE (family_id, id)
);
CREATE INDEX receipts_family_day ON shopping_private.receipts(family_id, day DESC);
ALTER TABLE shopping_private.purchases ADD COLUMN receipt_id uuid,
  ADD FOREIGN KEY (family_id, receipt_id) REFERENCES shopping_private.receipts(family_id, id);
CREATE TABLE shopping_private.receipt_aliases (
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  store text NOT NULL,
  label text NOT NULL,
  product text NOT NULL,
  barcode text,
  PRIMARY KEY (family_id, store, label)
);
ALTER TABLE shopping_private.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopping_private.receipt_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopping_private.receipts, shopping_private.receipt_aliases FROM PUBLIC, anon, authenticated;
