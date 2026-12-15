-- Preserve existing branch keys and references when adding chain-level prices.
ALTER TABLE shopping_private.spar_prices RENAME TO store_prices;
ALTER INDEX shopping_private.spar_price_history RENAME TO store_price_history;
ALTER TABLE shopping_private.store_prices
  DROP CONSTRAINT spar_prices_store_check,
  ADD CONSTRAINT store_prices_store_check CHECK (
    store ~ '^spar-[a-z0-9-]{1,90}$' OR store IN (
      'Albert Heijn', 'ALDI', 'Bio-Planet', 'Carrefour', 'Colruyt', 'Delhaize',
      'Intermarché', 'Jumbo', 'Lidl', 'Okay', 'SPAR'
    )
  );
CREATE INDEX family_price_history ON shopping_private.store_prices (family_id, observed_on DESC, created_at DESC);
