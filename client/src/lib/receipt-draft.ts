import { z } from "zod";
import { retailers } from "@shared/retailers";

// An allowlist for one unfinished review per account, family and list.
// No image, original address, credentials or confirmation of a duplicate.
const text = z.string().max(200);
const amount = z.number().int().min(0).max(99_999_999);
const line = z.object({
  name: text, amount: text, barcode: text, quantity: text, selected: z.boolean(),
  discounted: z.boolean(), warning: text.optional(), variableWeight: z.boolean().optional(),
});
const draft = z.object({
  ticket: z.object({
    chain: z.enum(retailers).optional(), branchId: text.optional(), branchUnclear: z.boolean().optional(),
    branchHint: text.nullish(), formatHint: text.optional(), day: text, total: amount.optional(),
    hasDiscount: z.boolean(), truncated: z.boolean(),
    adjustments: z.array(z.object({
      kind: z.enum(["discount", "deposit", "return"]), cents: amount.nullable(),
    })).max(50).optional(),
    lines: z.array(z.object({
      name: text, cents: amount, quantity: z.number().int().optional(), rechecked: z.boolean().optional(),
      warning: text.optional(), discounted: z.boolean().optional(), variableWeight: z.boolean().optional(),
    })).min(1).max(100),
  }),
  storeId: text, day: text, totalText: text.optional(), pricesOnly: z.boolean(),
  lines: z.array(line).min(1).max(100),
  links: z.record(z.string().regex(/^\d{1,2}$/), z.object({
    id: z.number().int().positive(), name: text, barcode: text.nullable(), quantity: text.nullable(), unit: text.nullable(),
  }).nullable()),
});
const entry = z.object({ expires: z.number(), data: draft });
export type ReceiptDraft = z.infer<typeof draft>;
export type DraftLine = z.infer<typeof line>;

export function readReceiptDraft(key?: string): ReceiptDraft | undefined {
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const value = entry.parse(JSON.parse(raw));
    if (value.expires > Date.now()) return value.data;
  } catch { /* Discard malformed drafts. */ }
  clearReceiptDraft(key);
}

export function writeReceiptDraft(key: string, data: ReceiptDraft) {
  try {
    const expires = Date.now() + 24 * 60 * 60 * 1000;
    localStorage.setItem(key, JSON.stringify({ expires, data: draft.parse(data) }));
    return true;
  } catch {
    return false;
  }
}

export function clearReceiptDraft(key?: string) {
  try { if (key) localStorage.removeItem(key); } catch { /* Best effort. */ }
}
