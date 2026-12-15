-- Aggregate only. No account IDs, receipt contents or image data.
CREATE TABLE shopping_private.receipt_ai_budget (
  month_start date PRIMARY KEY,
  used_micro_usd bigint NOT NULL CHECK (used_micro_usd >= 0)
);
REVOKE ALL ON shopping_private.receipt_ai_budget FROM PUBLIC, anon, authenticated;

-- Multiple prices from one receipt share their timestamps. The UUID breaks ties when paging.
CREATE INDEX store_prices_history_cursor ON shopping_private.store_prices
  (family_id, store, observed_on DESC, created_at DESC, id DESC);
CREATE INDEX store_prices_by_barcode ON shopping_private.store_prices
  (family_id, lpad(barcode, 14, '0'), store, observed_on DESC)
  WHERE barcode IS NOT NULL;
