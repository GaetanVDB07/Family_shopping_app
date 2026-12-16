import { describe, expect, it } from "vitest";
import { shoppingActionSchema } from "../shared/api-validation";
import { familyStores, storeReference, type StorePrice } from "../shared/store-prices";
import { folderOffers, storeList } from "../server/api/stores";

const store = "spar-aalter";
const barcode = "123456789012";
const today = "2026-03-31";
const price: StorePrice = { id: "p", name: "Melk", source: "receipt", cents: 245, day: today,
  barcode, store, discounted: false };

it("keeps favorite locations distinct and rejects inconsistent selections", () => {
  const branches = ["spar-aalter", "spar-lichtervelde", "ALDI:gent-markt"];
  const action = { action: "favoriteStores", stores: ["ALDI", "SPAR"], branches };
  expect(shoppingActionSchema.safeParse(action).success).toBe(true);
  expect(familyStores({ favoriteStores: ["ALDI", "SPAR"], storeKeys: branches }).map(s => s.name))
    .toEqual(["ALDI Gent Markt", "SPAR Aalter", "SPAR Lichtervelde"]);
  for (const extra of ["ALDI:gent-markt", "ALDI:", "ALDI:../a", "ALDI:gent:markt", "SPAR:gent", "Lidl:gent"]) {
    expect(shoppingActionSchema.safeParse({ ...action, branches: [...branches, extra] }).success).toBe(false);
  }
  expect(shoppingActionSchema.safeParse({ ...action, sparStore: store }).success).toBe(false);
});

describe("SPAR Colruyt Group", () => {
  it("uses only the official directory", () => {
    expect(storeList(["https://www.mijnspar.be/winkels/spar-aalter", "https://www.mijnspar.be/winkels/spar-aalter/",
      "https://www.mijnspar.be/winkels/spar-aalter/folder", "https://example.com/winkels/spar-other",
    ].map(url => "<loc>" + url + "</loc>").join(""))).toEqual([store]);
  });

  it("isolates current Colruyt Group offers and keeps bundle totals separate", () => {
    const row = { retailer: "spar_be", name: "Koffie", product_url: "https://issuu.com/colruytgroup",
      currency: "EUR", is_promotional: true, promotion_status: "active", ean: null, price: 2.5,
      valid_from: today, valid_until: today, multi_buy_quantity: 2, multi_buy_price: 5 };
    const offers = folderOffers([row, row, { ...row, name: "Other", product_url: "https://issuu.com/other" },
      { ...row, name: "Soon", valid_from: "2026-04-01" }, { ...row, name: "Expired", valid_until: "2026-03-30" },
      { ...row, name: "Other currency", currency: "USD" }, { ...row, retailer: "aldi_be" }], today, "spar_be");
    const aldi = { ...row, retailer: "aldi_be", product_url: "https://www.aldi.be/product/koffie.html" };
    expect(folderOffers([row, aldi, { ...aldi, product_url: "https://www.aldi.be.fake/" }], today, "aldi_be"))
      .toEqual([expect.objectContaining({ store: "ALDI", name: "Koffie" })]);
    expect(offers).toEqual([expect.objectContaining({ name: "Koffie", cents: 500, conditions: ["voor 2 stuks"] })]);
  });

  it("keeps the newest receipt indefinitely and uses a recent shelf price only as fallback", () => {
    const first = { ...price, day: "2023-03-01" };
    const shelf = { ...price, source: "shelf" as const, cents: 310 };
    expect(storeReference([first], store, "0" + barcode, today)).toBe(first);
    expect(storeReference([first, shelf], store, barcode, today)).toBe(first);
    expect(storeReference([first, shelf, price], store, barcode, today)).toBe(price);
    expect(storeReference([shelf], store, barcode, today)).toBe(shelf);
    expect(storeReference([shelf, price], store, barcode, today)).toBe(price);
    expect(storeReference([{ ...price, discounted: true }, { ...shelf, day: "2026-02-28" },
      { ...price, day: "2026-04-01" }, { ...price, barcode: null }, { ...price, barcode: "12345678" },
      { ...price, store: "spar-other" }], store, barcode, today)).toBeUndefined();
  });

  it("rejects raw uploads, invalid references, future dates and unexpected fields", () => {
    const { id, ...fields } = price;
    const action = { ...fields, action: "recordStorePrice", day: "2024-01-01" };
    expect(shoppingActionSchema.safeParse(action).success).toBe(true);
    for (const invalid of [{ day: "2999-01-01" }, { barcode: "abcd" }, { cents: 0 }, { store: "../other" },
      { rawTicket: "secret" }, { familyId: id }]) {
      expect(shoppingActionSchema.safeParse({ ...action, ...invalid }).success).toBe(false);
    }
    expect(shoppingActionSchema.safeParse({ action: "favoriteStores", stores: ["ALDI"], sparStore: store }).success).toBe(false);
  });

  it("accepts only reviewed product fields and a bounded batch", () => {
    const line = { name: "Melk", cents: 150, barcode: null, discounted: false };
    const batch = { action: "recordReceipt", day: "2025-01-02", store: "ALDI", lines: [line] };
    expect(shoppingActionSchema.safeParse(batch).success).toBe(true);
    for (const changes of [{ lines: [] }, { lines: Array(101).fill(line) }, { store: "Another" },
      { day: "2999-10-10" }, { file: "photo" }, { lines: [{ ...line, raw: "receipt" }] },
      { lines: [line, { ...line, cents: 0 }] }]) {
      expect(shoppingActionSchema.safeParse({ ...batch, ...changes }).success).toBe(false);
    }
  });
});
