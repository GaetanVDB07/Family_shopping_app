import { eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { groceryItems } from '../../shared/schema.js';
import type { ShoppingData } from '../../shared/shopping.js';
import { activeStoreKeys } from './store-keys.js';
import { familyStores, pricePageSize } from '../../shared/store-prices.js';
import { listIdSchema, shoppingActionSchema } from '../../shared/api-validation.js';
import { authenticateUser } from './auth.js';
import { receiptAiEnabled } from './receipt-scan.js';
import { recordSpending } from './receipt-spending.js';
import { correctReceipt } from './receipt-corrections.js';
import { priceHistory, priceObservations } from './price-history.js';
import { getDatabase, type Database, type Transaction } from './database.js';
import { withGroceryWrite } from './grocery-lock.js';
import { HttpError, parseRequestBody, sendSnapshot, type ApiRequest, type ApiResponse } from './http.js';

export function listFilter(listId: string | null | undefined) {
  return listId ? eq(groceryItems.listId, listId) : isNull(groceryItems.listId);
}

// A receipt-backed line total belongs to the previous trip. Reopening the item
// must not turn it into another manual expense on the next checkoff.
export const reopenedPrice = sql`CASE WHEN EXISTS (
  SELECT 1 FROM shopping_private.purchases p
  WHERE p.family_id = ${groceryItems.familyId} AND p.item_id = ${groceryItems.id} AND p.receipt_id IS NOT NULL
) THEN NULL ELSE ${groceryItems.priceCents} END`;

export function requestedList(req: ApiRequest, bodyList?: string | null) {
  const params = new URL(req.url, 'http://localhost').searchParams;
  if (!params.has('listId')) return bodyList ?? null;
  const id = parseRequestBody(listIdSchema, params.get('listId'));
  if (bodyList !== undefined && bodyList !== id) throw new HttpError(400, 'Tegenstrijdige lijsten');
  return id;
}

export async function assertShoppingList(tx: Database, familyId: string, listId?: string | null) {
  if (!listId) return;
  const result = await tx.execute(sql`
    SELECT id FROM shopping_private.shopping_lists WHERE family_id = ${familyId} AND id = ${listId}
  `);
  if (!result.rowCount) throw new HttpError(404, 'Lijst niet gevonden');
}

// Use the same transaction as the grocery write, including bulk checkoffs.
// A line represents the full item price, independent of free-form quantity.
export async function updatePurchases(tx: Database, familyId: string, ids: number[], action: 'record' | 'undo' | 'archive') {
  if (!ids.length) return;
  const scope = sql`family_id = ${familyId} AND item_id = ANY(${sql.param(ids)}::integer[])`;
  if (action === 'archive') {
    await tx.execute(sql`UPDATE shopping_private.purchases SET item_id = NULL WHERE ${scope}`);
  } else if (action === 'undo') {
    await tx.execute(sql`DELETE FROM shopping_private.purchases WHERE ${scope}`);
  } else {
    await tx.execute(sql`
      INSERT INTO shopping_private.purchases (family_id, item_id, list_id, name, barcode, quantity, unit, price_cents, purchased_at)
      SELECT family_id, id, list_id, name, barcode, quantity, unit, price_cents, coalesce(completed_at AT TIME ZONE 'UTC', now())
      FROM public.grocery_items
      WHERE family_id = ${familyId} AND id = ANY(${sql.param(ids)}::integer[])
        AND completed AND archived_at IS NULL AND price_cents IS NOT NULL
      ON CONFLICT (family_id, item_id) DO UPDATE SET
        name = excluded.name, barcode = excluded.barcode, quantity = excluded.quantity,
        unit = excluded.unit, price_cents = excluded.price_cents
    `);
  }
}

// Membership and private data are selected in the same statement so that a
// removal between requests cannot expose a second, unguarded query.
async function readShopping(db: Database, familyId: string, userId: string) {
  const { rows } = await db.execute<ShoppingData & Record<string, unknown>>(sql`
    SELECT coalesce(p.color, 'teal') AS color, coalesce(p.icon, 'home') AS icon, p.budget_cents AS "budgetCents",
      coalesce(p.favorite_stores, '{}'::text[]) AS "favoriteStores",
      p.spar_store AS "sparStore", p.store_keys AS "storeKeys",
      coalesce((SELECT json_agg(json_build_object('id', id, 'revision', revision, 'day', day, 'store', store,
        'totalCents', total_cents) ORDER BY day DESC, recorded_at DESC, id DESC)
        FROM shopping_private.receipts WHERE family_id = m.family_id
          AND day >= current_date - interval '13 months'), '[]') AS receipts,
      coalesce((SELECT json_agg(item_id) FROM shopping_private.purchases WHERE family_id = m.family_id
          AND item_id IS NOT NULL AND receipt_id IS NOT NULL), '[]') AS "linkedItems",
      coalesce((SELECT json_agg(json_build_object('store', store, 'label', label, 'product', product, 'barcode', barcode))
        FROM shopping_private.receipt_aliases WHERE family_id = m.family_id), '[]') AS aliases,
      coalesce((SELECT json_agg(json_build_object('id', id, 'name', name, 'store', store,
        'barcode', barcode, 'cents', cents, 'day', observed_on, 'source', source, 'discounted', discounted)
        ORDER BY observed_on DESC, created_at DESC)
        FROM (
          -- If the newest batch conflicts, an older spelling of the same barcode
          -- must not bring a stale price back into the list or barcode scanner.
          SELECT *, first_value(consistent) OVER (PARTITION BY store, product_key
            ORDER BY (source = 'receipt') DESC, observed_on DESC, created_at DESC) AS reliable
          FROM (
            SELECT DISTINCT ON (store, lower(name), product_key) *,
              min(cents) OVER batch = max(cents) OVER batch AS consistent
            FROM (
              SELECT *, coalesce(lpad(barcode, 14, '0'), 'name:' || lower(name)) AS product_key
              FROM ${priceObservations} WHERE family_id = m.family_id AND NOT discounted
                AND store = ANY(${activeStoreKeys})
                AND (source = 'receipt' OR observed_on >= current_date - 31)
            ) prices
            -- Sort each store's batches by date and timestamp before comparing product text.
            WINDOW batch AS (PARTITION BY store, observed_on, created_at, product_key, source)
            ORDER BY store, lower(name), product_key, (source = 'receipt') DESC, observed_on DESC, created_at DESC, id DESC
          ) latest
        ) hints WHERE consistent AND reliable), '[]') AS "priceHints",
      coalesce((SELECT json_agg(json_build_object('id', id, 'name', name, 'store', store,
        'barcode', barcode, 'cents', cents, 'day', observed_on, 'source', source, 'discounted', discounted)
        ORDER BY observed_on DESC, created_at DESC, id DESC)
        FROM unnest(${activeStoreKeys}) AS favorite(key)
        CROSS JOIN LATERAL (SELECT * FROM ${priceHistory}
          WHERE family_id = m.family_id AND store = favorite.key
            -- store_prices is unique on the history grouping keys, even for null barcodes.
            -- A full page there rules out earlier days. Keep all ties and newer receipt lines.
            AND observed_on >= coalesce((
              SELECT observed_on FROM shopping_private.store_prices
              WHERE family_id = m.family_id AND store = favorite.key
              ORDER BY observed_on DESC LIMIT 1 OFFSET ${pricePageSize - 1}
            ), '-infinity'::date)
          ORDER BY observed_on DESC, created_at DESC, id DESC LIMIT ${pricePageSize}) recent), '[]') AS "storePrices",
      coalesce((SELECT json_agg(json_build_object('id', id, 'name', name) ORDER BY created_at, id)
        FROM shopping_private.shopping_lists WHERE family_id = m.family_id), '[]') AS lists,
      coalesce((SELECT json_agg(json_build_object('id', id, 'name', name, 'listId', list_id, 'quantity', quantity,
        'unit', unit, 'barcode', barcode, 'priceCents', price_cents, 'lastAddedAt', last_added_at) ORDER BY last_added_at, name)
        FROM shopping_private.recurring_items WHERE family_id = m.family_id), '[]') AS recurring,
      coalesce((SELECT json_agg(json_build_object('name', name, 'listId', list_id, 'priceCents', price_cents,
        'barcode', barcode, 'quantity', quantity, 'unit', unit, 'purchasedAt', purchased_at) ORDER BY purchased_at DESC)
        FROM shopping_private.purchases WHERE family_id = m.family_id AND receipt_id IS NULL
          AND purchased_at >= date_trunc('month', now()) - interval '12 months'), '[]') AS purchases
    FROM public.family_members m
    LEFT JOIN shopping_private.shopping_preferences p ON p.family_id = m.family_id
    WHERE m.family_id = ${familyId} AND m.user_id = ${userId}
  `);
  if (!rows.length) throw new HttpError(403, 'Geen toegang tot deze familie');
  return rows[0];
}

export async function handleShopping(req: ApiRequest, res: ApiResponse, id: string) {
  const user = await authenticateUser(req);
  const familyId = parseRequestBody(z.uuid(), id);
  const respond = (data: ShoppingData) => {
    const body = receiptAiEnabled(familyId) ? { ...data, aiReceipts: true } : data;
    return req.method === 'GET' ? sendSnapshot(req, res, user.id, body) : res.status(200).json(body);
  };
  if (req.method === 'GET') return respond(await readShopping(await getDatabase(), familyId, user.id));

  const input = parseRequestBody(shoppingActionSchema, req.body);
  const data = await withGroceryWrite(user.id, familyId, async (tx: Transaction, membership) => {
    if ((input.action === 'preferences' || input.action === 'favoriteStores') && membership.role !== 'admin') {
      throw new HttpError(403, 'Alleen beheerders kunnen gezinsvoorkeuren aanpassen');
    }
    let conflict: ShoppingData["receiptConflict"];
    switch (input.action) {
      case 'createList': {
        const created = await tx.execute(sql`
          INSERT INTO shopping_private.shopping_lists(family_id, name)
          VALUES (${familyId}, ${input.name}) ON CONFLICT DO NOTHING
        `);
        if (!created.rowCount) throw new HttpError(409, 'Er bestaat al een lijst met deze naam');
        break;
      }
      case 'favoriteStores': {
        const { stores, branches } = input;
        // withGroceryWrite already holds the family lock, including the first save.
        if (input.expectedStoreKeys) {
          const current = await tx.execute<{ keys: string[] }>(sql`
            SELECT ${activeStoreKeys} AS keys FROM shopping_private.shopping_preferences p
            WHERE p.family_id = ${familyId}
          `);
          const keys = current.rows[0]?.keys ?? [];
          const expected = new Set(input.expectedStoreKeys);
          if (keys.length !== expected.size || keys.some(key => !expected.has(key))) {
            throw new HttpError(409, 'De gezinsfavorieten zijn gewijzigd. Controleer de nieuwe lijst.');
          }
        }
        const spar = branches?.filter(key => key.startsWith("spar-"));
        // Keep simple selections readable by older versions. A client that only
        // knows about one branch must never overwrite a multi-location setup.
        const extended = branches && branches.length > (spar?.length === 1 ? 1 : 0);
        const keys = extended ? familyStores({ favoriteStores: stores, storeKeys: branches }).map(s => s.id) : null;
        const legacySpar = spar ? (spar.length === 1 ? spar[0] : null) : input.sparStore;
        const saved = await tx.execute(sql`
          INSERT INTO shopping_private.shopping_preferences(family_id, color, icon, favorite_stores, spar_store, store_keys)
          VALUES (${familyId}, 'teal', 'home', ${sql.param(stores)}::text[], ${legacySpar ?? null}, ${sql.param(keys)}::text[])
          ON CONFLICT (family_id) DO UPDATE SET favorite_stores = excluded.favorite_stores,
            store_keys = excluded.store_keys,
            spar_store = ${stores.includes("SPAR") && legacySpar === undefined
              ? sql`shopping_preferences.spar_store` : sql`excluded.spar_store`}
          WHERE ${branches !== undefined} OR shopping_preferences.store_keys IS NULL
        `);
        if (!saved.rowCount) throw new HttpError(409, 'Vernieuw de app om meerdere vestigingen te beheren.');
        break;
      }
      case 'correctReceipt':
        await correctReceipt(tx, familyId, input);
        break;
      case 'recordReceipt':
      case 'recordStorePrice': {
        const current = await tx.execute(sql`
          SELECT 1 FROM shopping_private.shopping_preferences p
          WHERE family_id = ${familyId}
            AND ${input.store} = ANY(${activeStoreKeys}) FOR SHARE
        `);
        if (!current.rowCount) throw new HttpError(409, 'Controleer de gekozen winkel in de familie-instellingen.');
        // Without a confirmed total ("Alleen prijzen bewaren", or an older client), save only the prices.
        if (input.action === 'recordReceipt' && input.totalCents != null) {
          await assertShoppingList(tx, familyId, input.listId);
          conflict = await recordSpending(tx, familyId, input);
          break;
        }
        const lines = input.action === 'recordReceipt' ? input.lines : [input];
        const source = input.action === 'recordReceipt' ? 'receipt' : input.source;
        // The unique constraint stores a price only once per day. A later receipt
        // can confirm one of two previously conflicting amounts. Refresh its batch
        // timestamp and collapse repeated lines before the upsert, not before spending.
        const distinct = new Map(lines.map(line => [
          JSON.stringify([line.name, line.barcode, line.cents, line.discounted]), line,
        ]));
        const rows = [...distinct.values()].map(line => sql`(${familyId}, ${input.store}, ${line.name}, ${line.barcode},
          ${line.cents}, ${input.day}, ${source}, ${line.discounted}, statement_timestamp())`);
        await tx.execute(sql`
          INSERT INTO shopping_private.store_prices(family_id, store, name, barcode, cents, observed_on, source, discounted, created_at)
          VALUES ${sql.join(rows, sql`, `)}
          ON CONFLICT (family_id, store, observed_on, barcode, name, cents, source, discounted)
          DO UPDATE SET created_at = excluded.created_at WHERE excluded.source = 'receipt'
        `);
        break;
      }
      case 'removeStorePrice':
        await tx.execute(sql`DELETE FROM shopping_private.store_prices
          WHERE family_id = ${familyId} AND id = ${input.id} AND source = 'shelf'`);
        break;
      case 'preferences':
        await tx.execute(sql`
          INSERT INTO shopping_private.shopping_preferences(family_id, color, icon, budget_cents)
          VALUES (${familyId}, ${input.color}, ${input.icon}, ${input.budgetCents})
          ON CONFLICT (family_id) DO UPDATE SET
            color = excluded.color, icon = excluded.icon, budget_cents = excluded.budget_cents
        `);
        break;
      case 'subscribe': {
        const result = await tx.execute(sql`
          INSERT INTO shopping_private.recurring_items(family_id, list_id, name, quantity, unit, price_cents, barcode)
          SELECT family_id, list_id, name, quantity, unit, price_cents, barcode FROM public.grocery_items
          WHERE id = ${input.itemId} AND family_id = ${familyId}
          ON CONFLICT (family_id, list_id, lower(name)) DO UPDATE SET
            quantity = excluded.quantity, unit = excluded.unit, price_cents = excluded.price_cents,
            barcode = excluded.barcode, last_added_at = now()
        `);
        if (!result.rowCount) throw new HttpError(404, 'Artikel niet gevonden');
        break;
      }
      case 'unsubscribe':
      case 'added': {
        const scope = sql`family_id = ${familyId} AND id = ${input.id}`;
        const result = await tx.execute(input.action === 'unsubscribe'
          ? sql`DELETE FROM shopping_private.recurring_items WHERE ${scope}`
          : sql`UPDATE shopping_private.recurring_items SET last_added_at = now() WHERE ${scope}`);
        if (!result.rowCount) throw new HttpError(404, 'Terugkerend artikel niet gevonden');
        break;
      }
    }
    const updated = await readShopping(tx, familyId, user.id);
    return conflict ? { ...updated, duplicateReceipt: true, receiptConflict: conflict } : updated;
  });
  return respond(data);
}
