import { sql } from "drizzle-orm";
import { z } from "zod";
import { barcodePattern } from "../../shared/product.js";
import { storeSchema } from "../../shared/api-validation.js";
import { activeStoreKeys } from "./store-keys.js";
import { pricePageSize, type StorePrice } from "../../shared/store-prices.js";
import { authenticateUser } from "./auth.js";
import { getDatabase } from "./database.js";
import { HttpError, parseRequestBody, type ApiRequest, type ApiResponse } from "./http.js";

// Older receipts and price-only imports remain in store_prices. New paid
// receipts contribute only their current revision, with the original timestamp.
export const priceObservations = sql`(
  SELECT id, family_id, store, name, barcode, cents, observed_on, source, discounted, created_at
  FROM shopping_private.store_prices
  UNION ALL
  SELECT l.id, r.family_id, r.store, l.name, l.barcode, l.cents, r.day, 'receipt', l.discounted, r.recorded_at
  FROM shopping_private.receipts r JOIN shopping_private.receipt_lines l
    ON l.family_id = r.family_id AND l.receipt_id = r.id AND l.revision = r.revision
  WHERE NOT l.variable_weight
) observations`;

// Collapse identical observations for display, keeping every underlying ticket.
export const priceHistory = sql`(
  SELECT DISTINCT ON (family_id, store, observed_on, barcode, name, cents, source, discounted) *
  FROM ${priceObservations}
  ORDER BY family_id, store, observed_on, barcode, name, cents, source, discounted, created_at DESC, id DESC
) history`;

const query = z.union([
  z.strictObject({ barcode: z.string().regex(barcodePattern) }),
  z.strictObject({
    store: storeSchema,
    search: z.string().trim().max(120),
    before: z.strictObject({ day: z.iso.date(), createdAt: z.iso.datetime(), id: z.uuid() }).nullish(),
  }),
]);

export async function handlePriceHistory(req: ApiRequest, res: ApiResponse, id: string) {
  const user = await authenticateUser(req);
  const family = parseRequestBody(z.uuid(), id);
  const input = parseRequestBody(query, req.body);
  const before = "before" in input && input.before;
  // PostgreSQL can prune whole days before DISTINCT ON. Apply the exact cursor
  // after deduplication so an older copy cannot reappear on the next page.
  const cursor = before ? sql`
    AND observed_on <= ${before.day}::date
    AND (observed_on, created_at, id) < (${before.day}::date, ${before.createdAt}::timestamptz, ${before.id}::uuid)
  ` : sql``;
  const order = sql`observed_on DESC, created_at DESC, id DESC`;
  // Keep the latest ordinary price for each chain even after many promotions.
  // Rank receipts first so recent shelf entries cannot displace the last paid price.
  const entries = "barcode" in input ? sql`
    SELECT * FROM (
      SELECT *, row_number() OVER (PARTITION BY store, discounted
        ORDER BY (source = 'receipt') DESC, observed_on DESC, created_at DESC, id DESC) AS position
      FROM ${priceHistory}
      WHERE family_id = m.family_id AND store = ANY(${activeStoreKeys})
        AND barcode IS NOT NULL AND lpad(barcode, 14, '0') = ${input.barcode.padStart(14, "0")}
    ) ranked WHERE position <= 6
  ` : sql`
    SELECT * FROM ${priceHistory}
    WHERE family_id = m.family_id AND store = ${input.store}
      AND store = ANY(${activeStoreKeys})
      ${cursor}
      ${input.search ? sql`AND strpos(lower(name || ' ' || coalesce(barcode, '')), lower(${input.search})) > 0` : sql`
        -- store_prices is unique on the history keys, including null barcodes.
        -- Count a page plus lookahead on days strictly before the cursor day.
        -- Keep the entire boundary day, or all history if there are too few rows.
        AND observed_on >= coalesce((
          SELECT observed_on FROM shopping_private.store_prices
          WHERE family_id = m.family_id AND store = ${input.store}
            ${before ? sql`AND observed_on < ${before.day}::date` : sql``}
          ORDER BY observed_on DESC LIMIT 1 OFFSET ${pricePageSize}
        ), '-infinity'::date)`}
    ORDER BY ${order} LIMIT ${pricePageSize + 1}
  `;
  // Keep timestamp microseconds in the cursor; JS Date would round different writes together.
  const db = await getDatabase();
  const { rows } = await db.execute<{ prices: (StorePrice & { createdAt: string })[] }>(sql`
    SELECT coalesce((SELECT json_agg(json_build_object(
      'id', id, 'name', name, 'store', store, 'barcode', barcode, 'cents', cents,
      'day', observed_on, 'source', source, 'discounted', discounted,
      'createdAt', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      ORDER BY ${order}) FROM (${entries}) results), '[]') AS prices
    FROM public.family_members m
    JOIN shopping_private.shopping_preferences p ON p.family_id = m.family_id
    WHERE m.family_id = ${family} AND m.user_id = ${user.id}
  `);
  if (!rows.length) throw new HttpError(403, "Geen toegang tot deze winkelprijzen.");
  const prices = rows[0].prices;
  const last = "store" in input && prices.length > pricePageSize ? prices[pricePageSize - 1] : null;
  if (last) prices.pop();
  return res.status(200).json({
    prices: prices.map(({ createdAt, ...price }) => price),
    next: last ? { day: last.day, createdAt: last.createdAt, id: last.id } : null,
  });
}
