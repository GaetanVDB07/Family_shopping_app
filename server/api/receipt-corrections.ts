import { sql } from "drizzle-orm";
import { z } from "zod";
import type { ReceiptDetail, SavedLine, ShoppingAction } from "../../shared/shopping.js";
import { authenticateUser } from "./auth.js";
import { getDatabase, type Transaction } from "./database.js";
import { HttpError, parseRequestBody, type ApiRequest, type ApiResponse } from "./http.js";
import { receiptFingerprint } from "./receipt-spending.js";

type Correction = Extract<ShoppingAction, { action: "correctReceipt" }>;
type StoredLine = SavedLine & { barcode: string | null; itemId: number | null };

// Keep the full basket out of the regular shopping response. Check membership in
// the same statement as the detail lookup and never accept a line ID from a client.
export async function handleReceiptDetail(req: ApiRequest, res: ApiResponse, id: string) {
  const user = await authenticateUser(req);
  const familyId = parseRequestBody(z.uuid(), id);
  const input = parseRequestBody(z.strictObject({ id: z.uuid() }), req.body);
  const db = await getDatabase();
  const { rows } = await db.execute<ReceiptDetail>(sql`
    SELECT r.id, r.revision, r.store, r.day::text, r.total_cents AS "totalCents",
      coalesce((SELECT json_agg(json_build_object('name', name, 'quantity', quantity,
        'cents', cents, 'discounted', discounted, 'variableWeight', variable_weight) ORDER BY position)
        FROM shopping_private.receipt_lines
        WHERE family_id = r.family_id AND receipt_id = r.id AND revision = r.revision), '[]') AS lines
    FROM shopping_private.receipts r
    JOIN public.family_members m ON m.family_id = r.family_id AND m.user_id = ${user.id}
    WHERE r.family_id = ${familyId} AND r.id = ${input.id}
  `);
  if (!rows.length) throw new HttpError(404, "Kasticket niet gevonden.");
  return res.status(200).json(rows[0]);
}

// All shopping writes are serialised by family. A corrected price keeps its
// original purchase date and import time so it cannot replace a newer trip.
export async function correctReceipt(tx: Transaction, familyId: string, input: Correction) {
  const { rows: [receipt] } = await tx.execute<{ revision: number; store: string; day: string;
      total: number; fingerprint: string }>(sql`
    SELECT revision, store, day::text, total_cents AS total, fingerprint
    FROM shopping_private.receipts WHERE family_id = ${familyId} AND id = ${input.id}
  `);
  if (!receipt) throw new HttpError(404, "Kasticket niet gevonden.");
  if (receipt.revision !== input.revision) throw new HttpError(409, "Het kasticket is intussen gewijzigd.");
  const { rows } = await tx.execute<StoredLine>(sql`
    SELECT name, barcode, quantity, cents, discounted, item_id AS "itemId", variable_weight AS "variableWeight"
    FROM shopping_private.receipt_lines
    WHERE family_id = ${familyId} AND receipt_id = ${input.id} AND revision = ${input.revision}
    ORDER BY position
  `);
  if (rows.length !== input.lines.length) throw new HttpError(400, "Controleer het aantal regels.");
  const lines = rows.map((row, i) => ({ ...row, ...input.lines[i] }));
  if (lines.some(line => line.variableWeight && line.quantity !== 1)) {
    throw new HttpError(400, "Vul voor een gewogen product het volledige regelbedrag in.");
  }
  const repriced = input.totalCents !== receipt.total ||
    rows.some((r, i) => r.quantity !== lines[i].quantity || r.cents !== lines[i].cents);
  if (!repriced && rows.every((r, i) => r.discounted === lines[i].discounted)) return;
  // A confirmed repeat has its own fingerprint. Keep it unless an amount changed.
  const fingerprint = repriced && lines.length ? receiptFingerprint({
    action: "recordReceipt", store: receipt.store, day: receipt.day, totalCents: input.totalCents, lines,
  }) : receipt.fingerprint;
  // Don't combine two purchases or silently turn an edit into a duplicate.
  if (fingerprint !== receipt.fingerprint) {
    const duplicate = await tx.execute(sql`
      SELECT 1 FROM shopping_private.receipts WHERE family_id = ${familyId}
        AND fingerprint = ${fingerprint} AND id <> ${input.id}
    `);
    if (duplicate.rowCount) throw new HttpError(409, "Er bestaat al een kasticket met deze bedragen.");
  }
  await tx.execute(sql`
    INSERT INTO shopping_private.receipt_revisions (family_id, receipt_id, revision, total_cents, fingerprint)
    SELECT family_id, id, revision, total_cents, fingerprint FROM shopping_private.receipts
    WHERE family_id = ${familyId} AND id = ${input.id}
  `);
  const revision = input.revision + 1;
  if (lines.length) {
    const values = lines.map((line, i) => sql`(${familyId}, ${input.id}, ${revision}, ${i},
      ${line.name}, ${line.barcode}, ${line.quantity}, ${line.cents}, ${line.discounted}, ${line.itemId},
      ${line.variableWeight ?? false})`);
    await tx.execute(sql`
      INSERT INTO shopping_private.receipt_lines
        (family_id, receipt_id, revision, position, name, barcode, quantity, cents, discounted, item_id, variable_weight)
      VALUES ${sql.join(values, sql`, `)}
    `);
    // Only update still-linked items. A reopened product may belong to a newer trip.
    const totals = new Map<number, { before: number; after: number }>();
    lines.forEach((line, i) => {
      if (!line.itemId) return;
      const amounts = totals.get(line.itemId) ?? { before: 0, after: 0 };
      amounts.before += rows[i].quantity * rows[i].cents;
      amounts.after += line.quantity * line.cents;
      totals.set(line.itemId, amounts);
    });
    const changes = [...totals].flatMap(([itemId, { before, after }]) => {
      if (before === after) return [];
      if (after > 999999) throw new HttpError(400, "Controleer het bedrag van het gekoppelde product.");
      return [sql`(${itemId}::int, ${before}::int, ${after}::int)`];
    });
    if (changes.length) await tx.execute(sql`
      WITH linked AS (
        UPDATE shopping_private.purchases p SET price_cents = v.new_price
        FROM (VALUES ${sql.join(changes, sql`, `)}) v(item_id, old_price, new_price)
        WHERE p.family_id = ${familyId} AND p.receipt_id = ${input.id}
          AND p.item_id = v.item_id AND p.price_cents = v.old_price
        RETURNING p.item_id, v.old_price, v.new_price
      )
      UPDATE public.grocery_items g SET price_cents = linked.new_price
      FROM linked WHERE g.family_id = ${familyId} AND g.id = linked.item_id AND g.completed
        AND g.price_cents = linked.old_price
    `);
  }
  await tx.execute(sql`
    UPDATE shopping_private.receipts SET total_cents = ${input.totalCents}, revision = ${revision},
      fingerprint = ${fingerprint} WHERE family_id = ${familyId} AND id = ${input.id}
  `);
}
