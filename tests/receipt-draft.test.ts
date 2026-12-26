import { afterEach, expect, it, vi } from "vitest";
import { expireReceiptDrafts, receiptKey } from "@/lib/receipt-draft-key";
import { readReceiptDraft, writeReceiptDraft, type ReceiptDraft } from "@/lib/receipt-draft";
import { purgeGrocerySnapshots, purgeOfflineGroceryFamily } from "@/lib/offline-grocery-cache";

const key = receiptKey("one", "family", null)!;
const draft: ReceiptDraft = {
  ticket: { day: "2026-01-01", truncated: false, hasDiscount: false, lines: [{ name: "Melk", cents: 110 }] },
  storeId: "ALDI", day: "2026-01-01", pricesOnly: false, totalText: "1,20", links: { 0: null },
  lines: [{ name: "Melk", amount: "1,20", selected: true, quantity: "1", barcode: "", discounted: false }],
};
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("only keeps review fields, expires the draft and discards invalid storage", () => {
  vi.useFakeTimers();
  const unexpected = { ...draft, photo: "image", ticket: { ...draft.ticket, address: "private" }, confirmedReceiptCount: 2 };
  expect(writeReceiptDraft(key, unexpected)).toBe(true);
  expect(readReceiptDraft(key)).toEqual(draft);
  expect(localStorage.getItem(key)).not.toMatch(/image|private|confirmedReceiptCount/);
  vi.advanceTimersByTime(86400000);
  expect(readReceiptDraft(key)).toBeUndefined();
  expect(localStorage.getItem(key)).toBeNull();
  localStorage.setItem(key, JSON.stringify({ expires: Date.now() - 1 }));
  expireReceiptDrafts();
  expect(localStorage.getItem(key)).toBeNull();
  localStorage.setItem(key, "not json");
  expect(readReceiptDraft(key)).toBeUndefined();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  expect(writeReceiptDraft(key, draft)).toBe(false);
});

it("isolates lists and accounts, and clears drafts on family removal and logout", () => {
  expect(receiptKey("", "family")).toBeUndefined();
  const list = receiptKey("one", "family", "list")!;
  const family = receiptKey("one", "another")!;
  const other = receiptKey("two", "family")!;
  writeReceiptDraft(key, draft);
  expect(readReceiptDraft(list)).toBeUndefined();
  for (const id of [list, family, other]) writeReceiptDraft(id, draft);
  purgeOfflineGroceryFamily("family", "one");
  expect(readReceiptDraft(key)).toBeUndefined();
  expect(readReceiptDraft(list)).toBeUndefined();
  expect(readReceiptDraft(family)).toEqual(draft);
  purgeGrocerySnapshots("one");
  expect(readReceiptDraft(family)).toBeUndefined();
  expect(readReceiptDraft(other)).toEqual(draft);
});
