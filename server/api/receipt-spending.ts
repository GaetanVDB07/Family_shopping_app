import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { brusselsDate, sameBarcode } from "../../shared/product.js";
import { productKey, productMatcher, packageCount, sameReceiptItem } from "../../shared/receipt-matching.js";
import type { ShoppingAction } from "../../shared/shopping.js";
import type { Transaction } from "./database.js";
import { HttpError } from "./http.js";

type Receipt = Extract<ShoppingAction, { action: "recordReceipt" }>;
type Candidate = {
  id: number | null; purchase: string | null; name: string; barcode: string | null;
  quantity: string | null; unit: string | null; completed: boolean;
};

export function receiptFingerprint(input: Receipt) {
  // Deliberately exclude list, barcode enrichment and row order. Re-uploading
  // a ticket via another family member should not create a second expense.
  const lines = input.lines.map(l => JSON.stringify([productKey(l.name), l.quantity ?? 1, l.cents])).sort();
  return createHash("sha256").update(JSON.stringify([input.store, input.day, input.totalCents, lines])).digest("hex");
}

export async function insertReceiptLines(tx: Transaction, familyId: string, receiptId: string, revision: number,
    lines: (Receipt["lines"][number] & { itemId: number | null })[]) {
  const values = lines.map((line, i) => sql`(${familyId}, ${receiptId}, ${revision}, ${i},
    ${line.name}, ${line.barcode}, ${line.quantity ?? 1}, ${line.cents}, ${line.discounted}, ${line.itemId},
    ${line.variableWeight ?? false})`);
  await tx.execute(sql`
    INSERT INTO shopping_private.receipt_lines
      (family_id, receipt_id, revision, position, name, barcode, quantity, cents, discounted, item_id, variable_weight)
    VALUES ${sql.join(values, sql`, `)}
  `);
}

// Called inside the same family-locked transaction as the store price insert.
export async function recordSpending(tx: Transaction, familyId: string, input: Receipt) {
  const canonical = receiptFingerprint(input);
  // The family write lock makes the observed count a one-use confirmation.
  // Two shoppers confirming the same second purchase (or a lost response)
  // cannot both advance the count. Keep the original fingerprint for retries.
  const { rows: [prior] } = await tx.execute<{ count: number; exact: boolean }>(sql`
    SELECT count(*)::int AS count, coalesce(bool_or(fingerprint = ${canonical} OR previous), false) AS exact
    FROM (
      SELECT r.fingerprint, r.total_cents, EXISTS (
        SELECT 1 FROM shopping_private.receipt_revisions v
        WHERE v.family_id = r.family_id AND v.receipt_id = r.id AND v.fingerprint = ${canonical}
      ) AS previous FROM shopping_private.receipts r
      WHERE r.family_id = ${familyId} AND r.day = ${input.day} AND r.store = ${input.store}
    ) candidates WHERE total_cents = ${input.totalCents} OR previous
  `);
  if (prior.count && prior.count !== input.confirmedReceiptCount) return prior;
  // The count can shrink after a correction, so it cannot make a repeat unique.
  const fingerprint = prior.exact ? canonical + "/" + randomUUID() : canonical;
  const { rows: [receipt] } = await tx.execute<{ id: string }>(sql`
    INSERT INTO shopping_private.receipts (family_id, store, day, total_cents, fingerprint)
    VALUES (${familyId}, ${input.store}, ${input.day}, ${input.totalCents}, ${fingerprint})
    ON CONFLICT (family_id, fingerprint) DO NOTHING RETURNING id
  `);
  if (!receipt) throw new HttpError(409, "Controleer of dit kasticket al bewaard is.");

  const list = input.listId ?? null;
  const { rows } = await tx.execute<Candidate>(sql`
    SELECT g.id, p.id AS purchase, g.name, g.barcode, g.quantity, g.unit, g.completed
    FROM public.grocery_items g
    LEFT JOIN shopping_private.purchases p ON p.family_id = g.family_id AND p.item_id = g.id
    WHERE g.family_id = ${familyId} AND g.list_id IS NOT DISTINCT FROM ${list}::text
      AND g.archived_at IS NULL AND p.receipt_id IS NULL
      AND ((g.completed AND (g.completed_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Brussels')::date = ${input.day})
        OR (NOT g.completed AND ${input.day === brusselsDate()}))
    UNION ALL
    SELECT NULL, id, name, barcode, quantity, unit, true
    FROM shopping_private.purchases
    WHERE family_id = ${familyId} AND list_id IS NOT DISTINCT FROM ${list}::text
      AND item_id IS NULL AND receipt_id IS NULL
      AND (purchased_at AT TIME ZONE 'Europe/Brussels')::date = ${input.day}
  `);
  const linked = new Map<Candidate, number>();
  const itemIds = new Map<Receipt["lines"][number], number>();
  const aliases = new Map<string, { name: string; barcode: string | null } | null>();
  let anyRow: ReturnType<typeof productMatcher<Candidate>> | undefined;
  let looseRow: typeof anyRow;
  for (const line of input.lines) {
    if (line.skipMatch) continue;
    const item = line.matchId ? rows.find(r => r.id === line.matchId)
      : (line.matchId === undefined ? anyRow ??= productMatcher(rows)
        : looseRow ??= productMatcher(rows.filter(r => r.id === null))).unique(line);
    const expected = line.expectedItem;
    if (line.matchId && (!item || (item.barcode && line.barcode && !sameBarcode(item.barcode, line.barcode)) ||
        (expected && !sameReceiptItem(expected, item)))) {
      throw new HttpError(409, "De lijst is gewijzigd. Controleer de gekoppelde producten.");
    }
    if (!item) continue;
    if (!line.matchId && !item.completed && packageCount(item) !== (line.quantity ?? 1)) continue;
    if (item.id) itemIds.set(line, item.id);
    linked.set(item, (linked.get(item) ?? 0) + line.cents * (line.quantity ?? 1));
    line.barcode ??= item.barcode;
    if (line.matchId && !line.variableWeight) {
      const label = productKey(line.name);
      const previous = aliases.get(label);
      const barcode = item.barcode ?? line.barcode;
      // One printed label may describe several different products on this trip.
      // A conflict must stay ambiguous regardless of the order of the rows.
      if (previous === null || (previous && (productKey(previous.name) !== productKey(item.name) ||
          (previous.barcode && barcode && !sameBarcode(previous.barcode, barcode))))) {
        aliases.set(label, null);
      } else {
        aliases.set(label, { name: item.name, barcode: barcode ?? previous?.barcode ?? null });
      }
    }
  }
  await insertReceiptLines(tx, familyId, receipt.id, 0,
    input.lines.map(line => ({ ...line, itemId: itemIds.get(line) ?? null })));
  const purchases = [...linked.keys()].flatMap(r => r.purchase ? [r.purchase] : []);
  if (purchases.length) await tx.execute(sql`
    UPDATE shopping_private.purchases SET receipt_id = ${receipt.id}
    WHERE family_id = ${familyId} AND id = ANY(${sql.param(purchases)}::uuid[])
  `);
  const values = [...linked].flatMap(([r, cents]) =>
    r.id ? [sql`(${r.id}::integer, ${cents <= 999999 ? cents : null}::integer)`] : []);
  if (values.length) await tx.execute(sql`
    WITH matched AS (
      UPDATE public.grocery_items g SET completed = true, completed_at = coalesce(g.completed_at, now() AT TIME ZONE 'UTC'),
        price_cents = coalesce(v.cents, g.price_cents)
      FROM (VALUES ${sql.join(values, sql`, `)}) v(id, cents)
      WHERE g.family_id = ${familyId} AND g.id = v.id
      RETURNING g.*
    )
    INSERT INTO shopping_private.purchases
      (family_id, item_id, list_id, name, barcode, quantity, unit, price_cents, purchased_at, receipt_id)
    SELECT family_id, id, list_id, name, barcode, quantity, unit, price_cents, completed_at AT TIME ZONE 'UTC', ${receipt.id}
    FROM matched WHERE price_cents IS NOT NULL
    ON CONFLICT (family_id, item_id) DO UPDATE SET receipt_id = excluded.receipt_id, price_cents = excluded.price_cents
  `);
  const forget: string[] = [];
  const learn = [...aliases].flatMap(([label, item]) => {
    if (!item || label === productKey(item.name)) {
      forget.push(label);
      return [];
    }
    return [sql`(${familyId}, ${input.store}, ${label}, ${item.name}, ${item.barcode})`];
  });
  if (forget.length) await tx.execute(sql`
    DELETE FROM shopping_private.receipt_aliases WHERE family_id = ${familyId}
      AND store = ${input.store} AND label = ANY(${sql.param(forget)}::text[])
  `);
  if (learn.length) await tx.execute(sql`
    INSERT INTO shopping_private.receipt_aliases (family_id, store, label, product, barcode)
    VALUES ${sql.join(learn, sql`, `)}
    ON CONFLICT (family_id, store, label) DO UPDATE SET product = excluded.product, barcode = excluded.barcode
  `);
}
