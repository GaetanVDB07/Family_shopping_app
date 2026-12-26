-- Match the padded barcode lookup used for both shelf prices and paid receipts.
-- The join to receipts still selects the current revision.
CREATE INDEX receipt_lines_by_barcode ON shopping_private.receipt_lines
  (family_id, lpad(barcode, 14, '0'))
  WHERE barcode IS NOT NULL AND NOT variable_weight;
