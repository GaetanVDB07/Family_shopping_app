-- Leave existing families and historical prices untouched. A NULL selection
-- continues to use favorite_stores and spar_store from the previous release.
ALTER TABLE shopping_private.shopping_preferences
  ADD COLUMN store_keys text[] CHECK (cardinality(store_keys) BETWEEN 1 AND 35);

ALTER TABLE shopping_private.store_prices
  DROP CONSTRAINT store_prices_store_check,
  ADD CONSTRAINT store_prices_store_check CHECK (
    store ~ '^spar-[a-z0-9-]{1,90}$' OR store = 'SPAR' OR (
      split_part(store, ':', 1) IN (
        'Albert Heijn', 'ALDI', 'Bio-Planet', 'Carrefour', 'Colruyt', 'Delhaize',
        'Intermarché', 'Jumbo', 'Lidl', 'Okay'
      ) AND (strpos(store, ':') = 0 OR
        (store ~ '^[^:]+:[a-z0-9]+(-[a-z0-9]+)*$' AND length(split_part(store, ':', 2)) <= 60))
    )
  );
