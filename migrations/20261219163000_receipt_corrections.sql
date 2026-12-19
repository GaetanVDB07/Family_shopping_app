-- Version zero receipts from earlier releases have no recoverable line mapping.
ALTER TABLE shopping_private.receipts
  ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT statement_timestamp();

CREATE TABLE shopping_private.receipt_lines (
  family_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  revision integer NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  barcode text CHECK (barcode ~ '^([0-9]{8}|[0-9]{12,14})$'),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  cents integer NOT NULL CHECK (cents BETWEEN 1 AND 999999),
  discounted boolean NOT NULL,
  item_id integer,
  PRIMARY KEY (family_id, receipt_id, revision, position),
  FOREIGN KEY (family_id, receipt_id) REFERENCES shopping_private.receipts(family_id, id) ON DELETE CASCADE
);
-- Preserve the prior paid amount and duplicate check when correcting an import.
CREATE TABLE shopping_private.receipt_revisions (
  family_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  revision integer NOT NULL,
  total_cents integer NOT NULL,
  fingerprint text NOT NULL,
  corrected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (family_id, receipt_id, revision),
  FOREIGN KEY (family_id, receipt_id) REFERENCES shopping_private.receipts(family_id, id) ON DELETE CASCADE
);
CREATE INDEX receipt_previous_fingerprints ON shopping_private.receipt_revisions(family_id, fingerprint);
ALTER TABLE shopping_private.receipt_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopping_private.receipt_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopping_private.receipt_lines, shopping_private.receipt_revisions FROM PUBLIC, anon, authenticated;
