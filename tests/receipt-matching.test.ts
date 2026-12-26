import { describe, expect, it } from "vitest";
import { packageCount, receiptLookup, uniqueProduct } from "@shared/receipt-matching";
import { buildPriceHints } from "@/lib/price-hints";
import { defaultShopping } from "@/lib/shopping-lists";
import { budgetSummary } from "@/lib/shopping-insights";
import type { StorePrice } from "@shared/store-prices";

const day = "2026-03-01";
const price: StorePrice = { id: "p", name: "Melk", barcode: null, store: "ALDI", day,
  discounted: false, cents: 165, source: "shelf" };
const aliases = [{ store: "spar-aalter", label: "vol 1l", product: "Melk", barcode: "12345670" }];
function hints(...priceHints: StorePrice[]) {
  return buildPriceHints({ ...defaultShopping, favoriteStores: ["ALDI", "SPAR"], sparStore: "spar-aalter",
    aliases, priceHints }, day);
}

describe("receipt links and family estimates", () => {
  it("recognises equivalent pack labels within a store and refuses conflicting corrections", () => {
    const line = { name: "VOL 100 cl" };
    expect(receiptLookup(aliases)(line, "spar-aalter").name).toBe("Melk");
    expect(receiptLookup(aliases)(line, "ALDI")).toEqual(line);
    expect(receiptLookup([{ ...aliases[0], product: "Melk 2L" }])(line, "spar-aalter")).toEqual(line);
    expect(receiptLookup(aliases)({ name: "VOL 2x500 ml" }, "spar-aalter").name).toBe("VOL 2x500 ml");
    expect(receiptLookup([...aliases, { ...aliases[0], label: "vol 1000 ml", product: "Anders" }])(line, "spar-aalter")).toEqual(line);
  });
  it("uses only the selected store's learned names and never overrides a conflicting barcode", () => {
    const line = { name: " VOL   1L " };
    expect(receiptLookup(aliases)(line, "spar-aalter").name).toBe("Melk");
    expect(receiptLookup(aliases)(line, "ALDI")).toEqual(line);
    const other = { ...line, barcode: "98765432" };
    expect(receiptLookup(aliases)(other, "spar-aalter")).toEqual(other);
    expect(uniqueProduct(other, [{ ...line, barcode: "12345670" }])).toBeUndefined();
    expect(uniqueProduct(line, [line, line])).toBeUndefined();
    expect(uniqueProduct({ name: "Melk", barcode: "00000012345670" }, [line, { ...line, barcode: "12345670" }])?.barcode).toBe("12345670");
  });

  it("shows each recent regular price and prefers a receipt on the same day", () => {
    const index = hints(price, { ...price, name: "VOL 1L", store: "spar-aalter", source: "receipt", cents: 149 },
      { ...price, discounted: true, cents: 10 }, { ...price, store: "Lidl", cents: 50 });
    expect(index.label({ name: "Melk" })).toMatch(/SPAR Aalter.*1,49.*ALDI.*1,65/);
    expect(index.estimate({ name: "Melk", quantity: "2", unit: "stuks" })).toBe(298);
    expect(index.estimate({ name: "Melk", quantity: "2", unit: "liter" })).toBeUndefined();
    expect(packageCount({ quantity: "1,5" })).toBeUndefined();
  });

  it("does not silently choose between two barcodes or use expired prices", () => {
    const index = hints({ ...price, barcode: "12345670" }, { ...price, barcode: "98765432" });
    expect(index.suggest).toEqual([]);
    expect(index.estimate({ name: "Melk" })).toBeUndefined();
    expect(hints({ ...price, day: "2026-01-01" }).label(price)).toBe("");
  });

  it("uses Brussels calendar months for receipt totals and unrelated checkoffs", () => {
    const result = budgetSummary([], [{ name: "Appels", priceCents: 150, purchasedAt: "2026-02-28T23:15:00Z", listId: null }],
      new Date("2026-02-28T23:30:00Z"), [{ store: "ALDI", totalCents: 511, day }]);
    expect(result.months.map(m => m.cents)).toEqual([0, 0, 661]);
  });
});
