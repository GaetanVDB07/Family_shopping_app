-- A weighed line records the amount paid for that portion. Existing entries
-- keep their interpretation, including all earlier receipt revisions.
ALTER TABLE shopping_private.receipt_lines
  ADD COLUMN variable_weight boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT receipt_weight_one_portion CHECK (NOT variable_weight OR quantity = 1);
