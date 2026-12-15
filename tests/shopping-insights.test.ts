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
      grocery("Choco", { barcode, quantity: "4" }), grocery("Choco")], rows, new Date(2026, 0, 7, 12)))
      .toMatchObject({ estimated: 2, total: 680, unknown: 2 });
    expect(budgetSummary([grocery("Pasta", { barcode })], rows, date).total).toBe(350);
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

  it("treats an empty amount as one piece but keeps other units and amounts apart", () => {
    const barcode = "3017620422003";
    const paid = (priceCents: number, quantity: string | null, unit: string | null, day: number) =>
      ({ ...purchase("Eieren", priceCents, new Date(2026, 0, day, 12)), barcode, quantity, unit });
    const rows = [paid(300, null, null, 1), paid(320, "1", null, 2), paid(330, "1", "Stuk", 3),
      paid(500, "2", "pakken", 3), paid(90, "2", "stuks", 3), paid(210, "0,5", "kg", 3), paid(400, null, "kg", 3)];
    const [one, ...rest] = familyPrices(rows, barcode);
    expect(one).toEqual({ latest: rows[2], difference: 10 });
    expect(rest.map(p => p.difference)).toEqual([null, null, null, null]);
    const total = (quantity: string | null, unit: string | null) =>
      budgetSummary([grocery("Eieren", { barcode, quantity, unit })], rows, date).total;
    expect([total(null, null), total("2", null), total("2", "pakken"), total("0.5", "KG"), total(null, "kg")])
      .toEqual([330, 90, 500, 210, 400]);
    expect(budgetSummary([grocery("Eieren", { barcode, quantity: "1", unit: "kg" })], rows, date).unknown).toBe(1);
  });

  it("estimates from purchases up to 30 days old but still counts older spending", () => {
    const boundary = new Date("2025-12-06T12:00:00Z");
    const expired = new Date("2025-12-05T12:00:00Z");
    const result = budgetSummary([grocery("Melk"), grocery("Boter")],
      [purchase("Melk", 150, boundary), purchase("Boter", 350, expired)], date);
    expect(result).toMatchObject({ total: 150, estimated: 1, unknown: 1 });
    expect(result.months.map(m => m.cents)).toEqual([0, 500, 0]);
  });

  it("prefers a manual line price, then a store estimate, then an earlier purchase", () => {
    const list = [grocery("Melk", { priceCents: 0 }), grocery("Melk"), grocery("Boter")];
    const rows = [purchase("Melk", 400), purchase("Boter", 350)];
    expect(budgetSummary(list, rows, date, [], item => item.name === "Melk" ? 165 : undefined))
      .toMatchObject({ total: 515, estimated: 2, unknown: 0 });
  });
});
