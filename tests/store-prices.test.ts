import { describe, expect, it } from "vitest";
import { parseTicket, ticketLines } from "@/lib/ticket";
import { shoppingActionSchema } from "../shared/api-validation";
import { storeReference, type StorePrice } from "../shared/store-prices";
import { folderOffers, storeList } from "../server/api/stores";

const store = "spar-aalter";
const barcode = "123456789012";
const today = "2026-03-31";
const price: StorePrice = { id: "p", name: "Melk", source: "receipt", cents: 245, day: today,
  barcode, store, discounted: false };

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

  it("prefers recency, then receipts, with an inclusive 30 day cutoff", () => {
    const first = { ...price, day: "2026-03-01" };
    const shelf = { ...price, source: "shelf" as const, cents: 310 };
    expect(storeReference([first], store, "0" + barcode, today)).toBe(first);
    expect(storeReference([first, shelf], store, barcode, today)).toBe(shelf);
    expect(storeReference([shelf, price], store, barcode, today)).toBe(price);
    expect(storeReference([{ ...price, discounted: true }, { ...price, day: "2026-02-28" },
      { ...price, day: "2026-04-01" }, { ...price, barcode: null }, { ...price, barcode: "12345678" },
      { ...price, store: "spar-other" }], store, barcode, today)).toBeUndefined();
  });

  it("extracts suggestions, excluding payments, totals, negative prices and multi-packs", () => {
    expect(ticketLines("SPAR 25/01/2024\nMelk 1,70 A\nBrood 2.05\nTOTAAL 3,75\nBTW 0,15\nKaart 3,75\nKorting -0,20\n2 x Melk 3,40"))
      .toEqual({ day: "2024-01-25", lines: [{ name: "Melk", cents: 170 }, { name: "Brood", cents: 205 }] });
    expect(ticketLines("31/02/2025").day).toBe("");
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

  it("recognizes store, date and split decimal digits but flags weak readings and weights", () => {
    const result = parseTicket([
      { text: "ALDI 31.01.25" }, { text: "Boter  €  2, 45 B" },
      { text: "Peren 0,340 kg  1,70" }, { text: "Melk 3.10", confidence: 43 },
      { text: "Korting -0,20" }, { text: "TOTAAL 7,05" }, { text: "Maaltijdcheque 7,05" },
    ]);
    expect(result).toMatchObject({
      chain: "ALDI", day: "2025-01-31", total: 705, hasDiscount: true,
      lines: [
        { name: "Boter", cents: 245 },
        { cents: 170, warning: "Controleer de prijs per stuk" },
        { cents: 310, warning: "Moeilijk leesbaar" },
      ],
    });
    expect(result.lines[0].warning).toBeUndefined();
    expect(ticketLines("2 x Melk 3,40\nTotaal 3,40\nVISA Debit 3,40\nAndere regel 1,00").lines)
      .toEqual([{ name: "2 x Melk", cents: 340, warning: "Controleer de prijs per stuk" }]);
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
