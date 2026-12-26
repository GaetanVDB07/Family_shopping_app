import { describe, expect, it, vi } from "vitest";
import { buildPriceHints } from "@/lib/price-hints";
import { defaultShopping } from "@/lib/shopping-lists";
import * as packs from "@shared/pack-size";
import type { ShoppingData } from "@shared/shopping";
import type { StorePrice } from "@shared/store-prices";

const today = "2026-03-31";
const milk = "12345670";
const other = "98765432";
const price: StorePrice = { id: "p", name: "Melk", barcode: null, store: "ALDI", day: today,
  discounted: false, cents: 165, source: "receipt" };
const row = (extra: Partial<StorePrice>): StorePrice => ({ ...price, ...extra });
function hints(priceHints: StorePrice[], extra: Partial<ShoppingData> = {}) {
  return buildPriceHints({ ...defaultShopping, favoriteStores: ["ALDI", "Colruyt"], priceHints, ...extra }, today);
}

describe("price hint products", () => {
  it("parses a repeated pack label once while indexing prices from different stores", () => {
    const parse = vi.spyOn(packs, "packSize");
    try {
      const product = row({ name: "Melk 1 l", barcode: milk });
      const index = hints([product, { ...product, store: "Colruyt", cents: 168 }]);
      expect(parse).toHaveBeenCalledTimes(1);
      expect(index.label({ name: "Melk 100 cl" })).toMatch(/ALDI.*1,65.*Colruyt.*1,68/);
    } finally {
      parse.mockRestore();
    }
  });

  it("uses recent history for prices only when the server omitted priceHints", () => {
    const storePrices = [row({ name: "IJSTHÉ 100 cl" })];
    const data = { storePrices, aliases: [{ store: "ALDI", label: "ijsthé 1 l", product: "IJsthee 1 l", barcode: milk }] };
    const legacy = hints([], { ...data, priceHints: undefined });
    const current = hints([], data);
    expect(current.suggest).toEqual([]);
    expect(legacy.alternatives({ name: "ijs" }, true)).toMatchObject([
      { name: "IJsthee 1 l", price: { cents: 165, barcode: milk } },
    ]);
    expect(current.alternatives({ name: "ijs" })).toEqual([]);
  });

  it("suggests family products without pricing a partial name or crossing pack sizes", () => {
    const index = hints([row({ name: "Koffie donker 250 g", cents: 260 }),
      row({ name: "Koffie donker 500 g", cents: 480 }), row({ name: "Koffie licht 250 g", discounted: true }),
      row({ name: "Koffie licht 1 kg", store: "Lidl" })]);
    expect(index.estimate({ name: "Koffie" })).toBeUndefined();
    expect(index.alternatives({ name: "koffie" }).map(p => p.price.cents)).toEqual([260, 480]);
    expect(index.alternatives({ name: "Dónker koffie 0,25 kg" }).map(p => p.name)).toEqual(["Koffie donker 250 g"]);
    expect(index.alternatives({ name: "Koffie 2x250 g" })).toEqual([]);
    expect(index.alternatives({ name: "Koffie", barcode: milk })).toEqual([]);
  });

  it("previews what a rename will actually cost, excluding ambiguous products", () => {
    const index = hints([row({ name: "Volle melk", barcode: milk, day: "2025-01-01" }),
      row({ name: "Huismerk vol", barcode: milk, cents: 179 }),
      row({ name: "Magere melk", barcode: milk }), row({ name: "Magere melk", barcode: other })]);
    expect(index.alternatives({ name: "melk" })).toMatchObject([
      { name: "Volle melk", price: { cents: 179, storeName: "ALDI" } },
    ]);
    expect(index.line({ name: "Volle melk", quantity: "2" })?.cents).toBe(358);
  });

  it("uses a recent purchase only on its own list and gives receipts priority", () => {
    const data = { purchases: [{ name: "Melk", listId: "a", purchasedAt: today, priceCents: 205 }] };
    const item = { name: "Melk", listId: "a" };
    expect(hints([], data).line(item)?.cents).toBe(205);
    expect(hints([], data).line({ ...item, listId: "b" })).toBeUndefined();
    expect(hints([row({ day: "2025-01-01" })], data).line(item)?.cents).toBe(165);
  });

  it("includes the first Brussels minute of the 30-day window across the daylight saving change", () => {
    const paid = (name: string, purchasedAt: string) => ({ name, purchasedAt, listId: null, priceCents: 205 });
    const index = hints([], { purchases: [
      paid("Oud", "2025-12-01T12:00:00Z"),
      paid("Brood", "2026-02-28T22:59:59Z"),
      paid("Melk", "2026-02-28T23:00:00Z"),
    ] });
    expect(index.estimate({ name: "Brood" })).toBeUndefined();
    expect(index.estimate({ name: "MELK" })).toBe(205);
  });

  it("uses the last paid price for equivalent sizes without merging different packages", () => {
    const index = hints([row({ name: "Koffie 250 g", day: "2025-01-01" }),
      row({ name: "Koffie 0,25 kg", cents: 220 }), row({ name: "Koffie 2x125g", cents: 340 })]);
    expect(index.suggest).toHaveLength(2);
    expect(index.estimate({ name: "Koffie 250g" })).toBe(220);
    expect(index.estimate({ name: "Koffie 2 x 125 g" })).toBe(340);
    expect(index.estimate({ name: "Koffie" })).toBeUndefined();
    expect(hints([row({ source: "shelf" })]).label(price)).toContain("rekprijs");
  });
  it("never lets a newer price with only the same name replace an exact barcode", () => {
    const index = hints([row({ cents: 999 }), row({ name: "Halfvolle melk", barcode: milk, day: "2026-03-20" }),
      row({ store: "Colruyt", cents: 888 })]);
    const item = { name: "Melk", barcode: "000000" + milk };
    expect(index.estimate(item)).toBe(165);
    expect(index.label(item)).toMatch(/^ALDI\D+1,65$/);
  });

  it("uses a name-only price for a barcode only when that name has no other known barcode", () => {
    const item = { name: "Melk", barcode: milk };
    expect(hints([price]).estimate(item)).toBe(165);
    expect(hints([price, row({ store: "Colruyt", barcode: other })]).label(item)).toBe("");
    const promotion = row({ store: "Colruyt", barcode: other, discounted: true });
    expect(hints([price], { storePrices: [promotion] }).label(item)).toBe("");
  });

  it("keeps a name ambiguous when its second barcode is only known from a promotion", () => {
    const regular = row({ barcode: milk });
    const promotion = row({ barcode: other, discounted: true, cents: 50 });
    for (const index of [hints([regular, promotion]), hints([regular], { storePrices: [promotion, regular] })]) {
      expect(index.estimate({ name: "Melk" })).toBeUndefined();
      expect(index.suggest).toEqual([]);
      expect(index.estimate({ name: "Melk", barcode: milk })).toBe(165);
      expect(index.label({ name: "Melk", barcode: other })).toBe("");
    }
    // An expired observation or a store the family left is no longer evidence.
    for (const old of [{ day: "2026-02-28" }, { store: "Lidl" }]) {
      expect(hints([regular], { storePrices: [{ ...promotion, ...old }] }).estimate({ name: "Melk" })).toBe(165);
    }
  });

  it("ignores a promotion of the same product and keeps the last regular price", () => {
    const index = hints([row({ barcode: milk, day: "2026-03-10" })],
      { storePrices: [row({ barcode: milk, discounted: true, cents: 99 })] });
    expect(index.estimate({ name: "Melk", quantity: "3" })).toBe(495);
  });

  it("finds the newest price of the same barcode after its name changed", () => {
    const index = hints([row({ name: "Melk halfvol 1 l", barcode: "000000" + milk, cents: 179 }),
      row({ barcode: milk, day: "2026-03-05" })]);
    expect(index.estimate({ name: "Melk" })).toBe(179);
  });

  it("preserves old receipt prices for unrelated products, independent of upload order", () => {
    const bread = row({ day: "2024-01-01", name: "Brood", cents: 245 });
    const previous = row({ day: bread.day, cents: 130 });
    const latest = row({ day: "2024-01-08", cents: 172 });
    const shelf = row({ source: "shelf", cents: 225 });
    for (const rows of [[latest, previous, bread, shelf], [shelf, bread, previous, latest]]) {
      const index = hints(rows);
      expect(index.estimate(price)).toBe(172);
      expect(index.estimate(bread)).toBe(245);
      expect(index.label(bread)).toContain("01/01/2024");
    }
  });

  it("only expires shelf prices and rejects invalid or future dates", () => {
    expect(hints([row({ source: "shelf", day: "2026-03-01" })]).estimate(price)).toBe(165);
    expect(hints([row({ source: "shelf", day: "2026-02-28" })]).estimate(price)).toBeUndefined();
    for (const day of ["2026-04-01", "2026-02-30", ""]) expect(hints([row({ day })]).estimate(price)).toBeUndefined();
  });
});

describe("remembered receipt names", () => {
  const aliases = [
    { store: "ALDI", label: "melk", product: "Karnemelk", barcode: null },
    { store: "ALDI", label: "vol 1l", product: "Volle melk", barcode: null },
    { store: "ALDI", label: "vol 6x1l", product: "Volle melk", barcode: null },
  ];

  it("renames receipt lines but not a shelf price typed by the family", () => {
    const receipt = hints([row({ name: "MELK" })], { aliases });
    expect(receipt.estimate({ name: "Karnemelk" })).toBe(165);
    const shelf = hints([row({ source: "shelf" })], { aliases });
    expect(shelf.estimate({ name: "Karnemelk" })).toBeUndefined();
    expect(shelf.estimate({ name: "Melk" })).toBe(165);
  });

  it("does not guess between receipt names for one product with different prices on the same day", () => {
    const single = row({ name: "VOL 1L" });
    const pack = row({ name: "VOL 6X1L", cents: 890 });
    const item = { name: "Volle melk" };
    for (const rows of [[single, pack], [pack, single]]) {
      expect(hints(rows, { aliases }).estimate(item)).toBeUndefined();
      // Another store stays usable.
      expect(hints([...rows, row({ ...item, store: "Colruyt", day: "2026-03-15", cents: 172 })], { aliases })
        .label(item)).toMatch(/^Colruyt\D+1,72$/);
    }
    expect(hints([single, { ...pack, cents: 165 }], { aliases }).estimate(item)).toBe(165);
    expect(hints([single, { ...pack, day: "2026-03-30" }], { aliases }).estimate(item)).toBe(165);
  });

  it("keeps the last entered price when the same name was corrected", () => {
    expect(hints([row({ cents: 156 }), row({ cents: 1560 })]).estimate({ name: "Melk" })).toBe(156);
  });
});

it.each([
  [{}, 165], [{ quantity: "2" }, 330], [{ quantity: "2", unit: "stuks" }, 330], [{ unit: "pak" }, 165],
  [{ quantity: "500", unit: "g" }, undefined], [{ quantity: "1,5" }, undefined], [{ quantity: "0" }, undefined],
  [{ quantity: "2", unit: "kg" }, undefined], [{ quantity: "2x6" }, undefined],
])("multiplies whole packages only: %o", (amount, cents) => {
  expect(hints([price]).estimate({ name: "Melk", ...amount })).toBe(cents);
});
