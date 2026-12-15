import { sql } from "drizzle-orm";
import { z } from "zod";
import { barcodePattern } from "../../shared/product.js";
import { retailers } from "../../shared/retailers.js";
import { pricePageSize, storePattern, type StorePrice } from "../../shared/store-prices.js";
import { authenticateUser } from "./auth.js";
import { getDatabase } from "./database.js";
import { HttpError, parseRequestBody, type ApiRequest, type ApiResponse } from "./http.js";

const query = z.union([
  z.strictObject({ barcode: z.string().regex(barcodePattern) }),
  z.strictObject({
    store: z.union([z.enum(retailers), z.string().regex(storePattern)]),
    search: z.string().trim().max(120),
    before: z.strictObject({ day: z.iso.date(), createdAt: z.iso.datetime(), id: z.uuid() }).nullish(),
  }),
]);

export async function handlePriceHistory(req: ApiRequest, res: ApiResponse, id: string) {
  const user = await authenticateUser(req);
  const family = parseRequestBody(z.uuid(), id);
  const input = parseRequestBody(query, req.body);
  const before = "before" in input && input.before;
  const cursor = before ? sql`AND (observed_on, created_at, id) <
    (${before.day}::date, ${before.createdAt}::timestamptz, ${before.id}::uuid)` : sql``;
  const order = sql`observed_on DESC, created_at DESC, id DESC`;
  // Keep the latest ordinary price for each chain even after many promotions.
  // Rank receipts first so recent shelf entries cannot displace the last paid price.
  const entries = "barcode" in input ? sql`
    SELECT * FROM (
      SELECT *, row_number() OVER (PARTITION BY store, discounted
        ORDER BY (source = 'receipt') DESC, observed_on DESC, created_at DESC, id DESC) AS position
      FROM shopping_private.store_prices
      WHERE family_id = m.family_id AND store = ANY(array_replace(p.favorite_stores, 'SPAR', coalesce(p.spar_store, 'SPAR')))
        AND barcode IS NOT NULL AND lpad(barcode, 14, '0') = ${input.barcode.padStart(14, "0")}
    ) ranked WHERE position <= 6
  ` : sql`
    SELECT * FROM shopping_private.store_prices
    WHERE family_id = m.family_id AND store = ${input.store}
      AND store = ANY(array_replace(p.favorite_stores, 'SPAR', coalesce(p.spar_store, 'SPAR')))
      ${cursor}
      ${input.search ? sql`AND strpos(lower(name || ' ' || coalesce(barcode, '')), lower(${input.search})) > 0` : sql``}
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
