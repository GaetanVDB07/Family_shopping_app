import { createHash } from "node:crypto";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it, vi } from "vitest";
import type { Transaction } from "../server/api/database";
import { correctReceipt } from "../server/api/receipt-corrections";
import { receiptFingerprint, recordSpending } from "../server/api/receipt-spending";

const family = "11111111-1111-1111-1111-111111111111";
const id = "22222222-2222-2222-2222-222222222222";
const line = { name: "Melk", quantity: 1, cents: 250, discounted: false };
const receipt = { action: "recordReceipt" as const, store: "ALDI", day: "2026-12-20", totalCents: 250, lines: [line] };
const canonical = receiptFingerprint(receipt);
const salted = (count: number) => createHash("sha256").update(canonical + "/" + count).digest("hex");

function transaction(respond: (text: string, params: unknown[]) => unknown[]) {
  const execute = vi.fn(async (query: SQL) => {
    const { sql, params } = new PgDialect().sqlToQuery(query);
    const rows = respond(sql, params);
    return { rows, rowCount: rows.length };
  });
  return { execute } as unknown as Transaction;
}

function correction(totalCents: number, lines: typeof receipt.lines) {
  const saved: unknown[][] = [];
  const tx = transaction((text, params) => {
    if (text.includes("SELECT revision, store")) {
      return [{ revision: 0, store: "ALDI", day: receipt.day, total: 250, fingerprint: salted(1) }];
    }
    if (text.includes("SELECT name, barcode")) return [{ ...line, barcode: null, itemId: null, variableWeight: false }];
    // The first of the two identical receipts still holds the plain fingerprint.
    if (text.includes("SELECT 1 FROM shopping_private.receipts")) return params.includes(canonical) ? [{}] : [];
    if (text.includes("UPDATE shopping_private.receipts")) saved.push(params);
    return [];
  });
  return { saved, result: correctReceipt(tx, family, { action: "correctReceipt", id, revision: 0, totalCents, lines }) };
}

it("saves a discount-only correction on a confirmed identical receipt", async () => {
  const { saved, result } = correction(250, [{ ...line, discounted: true }]);
  await result;
  expect(saved).toEqual([expect.arrayContaining([salted(1)])]);
});

it("recomputes the fingerprint when an amount changes", async () => {
  const { saved, result } = correction(300, [{ ...line, cents: 300 }]);
  await result;
  expect(saved).toEqual([expect.arrayContaining([
    receiptFingerprint({ ...receipt, totalCents: 300, lines: [{ ...line, cents: 300 }] }),
  ])]);
});

it("records another identical receipt after an earlier copy was corrected", async () => {
  // Three copies were saved and the second was corrected, so two still match.
  const used = [canonical, salted(2)];
  const tx = transaction((text, params) => {
    if (text.includes("count(*)")) return [{ count: 2, exact: true }];
    if (text.includes("INSERT INTO shopping_private.receipts ")) {
      return params.some(value => used.includes(String(value))) ? [] : [{ id }];
    }
    return [];
  });
  await expect(recordSpending(tx, family, { ...receipt, confirmedReceiptCount: 2 })).resolves.toBeUndefined();
});
