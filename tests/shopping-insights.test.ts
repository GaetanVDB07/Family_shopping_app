import { describe, expect, it } from "vitest";
import { budgetSummary, categoryFor, familyPrices, isDue, suggestions } from "@/lib/shopping-insights";
import type { GroceryItem } from "@shared/schema";

const date = new Date(2026, 0, 5, 12);
function grocery(name: string, extra: Partial<GroceryItem> = {}): GroceryItem {
  return {
    id: 1, name, quantity: null, unit: null, notes: null, completed: false,
    addedBy: "sam", addedByName: null, familyId: "one", addedAt: date,
    sortOrder: 1, completedAt: null, archivedAt: null, createdAt: date, ...extra,
  };
}

function purchase(name: string, priceCents: number, when = date) {
  return { name, priceCents, listId: null, purchasedAt: when.toISOString() };
}

describe("Dutch shopping insights", () => {
  it("only compares the same barcode, list and amount even after a rename", () => {
    const barcode = "3017620422003";
    const old = { ...purchase("Choco", 350), barcode };
    const latest = { ...purchase("Nutella", 375, new Date(2026, 0, 7)), barcode: "0" + barcode };
    const rows = [old, latest, { ...old, quantity: "2", priceCents: 650 },
      { ...old, listId: "other", priceCents: 305 }, { ...old, barcode: "11111111" }];
    const prices = familyPrices(rows, barcode);
    expect(prices).toHaveLength(3);
    expect(prices[0]).toEqual({ latest, difference: 25 });
    expect(prices[1].difference).toBeNull();
    expect(budgetSummary([grocery("Pasta", { barcode }), grocery("Choco", { barcode, listId: "other" }),
      grocery("Choco", { barcode, quantity: "4" }), grocery("Choco")], rows, date))
      .toMatchObject({ estimated: 2, total: 680, unknown: 2 });
  });
  it.each([
    ["Verse tomaten", "Groente en fruit"],
    ["  halfvolle MELK  ", "Zuivel en eieren"],
    ["Volkorenmeergranenbrood", "Brood en gebak"],
    ["Pindakaas", "Voorraadkast"],
    ["Appelsap", "Dranken"],
    ["Kipfilet", "Vlees, vis en vega"],
    ["Diepvries spinazie", "Diepvries"],
    ["Muesli", "Voorraadkast"],
    ["IJsthee", "Dranken"],
    ["WC-papier", "Huishouden"],
    ["Sleutels", "Overig"],
  ])("recognises %s", (item, expected) => expect(categoryFor(item)).toBe(expected));

  it("uses calendar days for weekly reminders across the year boundary", () => {
    expect(isDue(null, date)).toBe(true);
    expect(isDue(new Date(2025, 11, 29, 23).toISOString(), date)).toBe(true);
    expect(isDue(new Date(2025, 11, 30, 0).toISOString(), date)).toBe(false);
  });

  it("ranks recurring purchases first, deduplicates by name, and keeps the most recent details", () => {
    const earlier = new Date(2025, 11, 18);
    const history = [
      grocery("Tomaten", { listId: "other" }),
      grocery("Melk", { quantity: "3" }),
      grocery(" MELK ", { quantity: "1", completedAt: earlier }),
      grocery("BROOD"),
      grocery("Boter"),
    ];
    const purchases = [purchase("Boter", 123), purchase("Boter", 123), purchase("Boter", 150)];
    const list = suggestions([grocery("brood")], history, purchases, null);
    expect(list.map(({ item, frequency }) => [item.name, item.quantity, frequency])).toEqual([
      ["Boter", null, 3], ["Melk", "3", 2],
    ]);
  });

  it("counts line prices once and excludes unpriced rows from the amount", () => {
    const list = [
      grocery("Melk", { quantity: "4", priceCents: 400, completed: true }),
      grocery("Melk", { priceCents: 0 }),
      grocery("Boter"), grocery("Brood"),
    ];
    const purchases = [
      purchase("Melk", 400),
      purchase("Boter", 350, new Date(2026, 0, 1, 12)),
      purchase("Boter", 315, new Date(2025, 11, 20, 12)),
      purchase("Boter", 300, new Date(2025, 0, 1, 12)),
    ];
    const result = budgetSummary(list, purchases, date);
    expect(result).toMatchObject({ total: 750, estimated: 1, remaining: 350, unknown: 1 });
    expect(result.months.map(m => m.cents)).toEqual([0, 315, 750]);
  });
});
