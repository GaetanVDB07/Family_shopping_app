import { sql } from "drizzle-orm";

// Use the same family scope for reads, barcode history and receipt writes.
// Existing rows have one key per chain, with an optional SPAR directory ID.
export const activeStoreKeys = sql`coalesce(p.store_keys,
  array_replace(p.favorite_stores, 'SPAR', coalesce(p.spar_store, 'SPAR')))`;
