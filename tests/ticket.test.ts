import { describe, expect, it } from "vitest";
import { parseTicket } from "@/lib/ticket";

// Synthetic layouts. No real receipts or personal data belong in this repository.
const parse = (text: string) => parseTicket(text.split("\n").map(text => ({ text })));
const check = "Controleer de prijs per stuk";
const unclear = "Moeilijk leesbaar";
const saving = "Mogelijke korting";
const milk = { name: "VOLLE MELK 1L", cents: 109, quantity: 2 };
const bread = { name: "GRIJS BROOD", cents: 205 };

describe("counts, unit prices and row totals", () => {
  it.each([
    ["on the row above", "2 x 1,09\nVOLLE MELK 1L 2,18 B"],
    ["on the row below", "VOLLE MELK 1L 2,18 B\n2 x 1,09"],
    ["below, with the row total repeated", "VOLLE MELK 1L 2,18 B\n2 x 1,09 2,18"],
    ["below a name without a price", "VOLLE MELK 1L\n2 x 1,09 2,18 B"],
    ["beside the name", "VOLLE MELK 1L 2 x 1,09 2,18"],
    ["with a currency", "VOLLE MELK 1L 2 st x € 1.09 EUR 2.18 EUR"],
    ["after the unit price", "VOLLE MELK 1L 1,09 x 2 2,18 A"],
    ["in separate columns", "2 VOLLE MELK 1L 1,09 2,18"],
    ["in separate columns after the name", "VOLLE MELK 1L 2 1, 09 2,18"],
  ])("reads the unit price when the count is %s", (_, rows) => {
    expect(parse("GRIJS BROOD 2,05\n" + rows + "\nTOTAAL 4,23")).toMatchObject({ lines: [bread, milk], total: 423 });
    expect(parse("GRIJS BROOD 2,05\n" + rows + "\nTOTAAL 4,23").lines[1]).toEqual(milk);
  });

  it("keeps the printed row total and asks for review when the count does not add up", () => {
    expect(parse("BOTER 2 x 1,09 2,81").lines).toEqual([{ name: "BOTER 2 x 1,09", cents: 281, warning: check }]);
    expect(parse("BROOD 2,05\nBOTER\n2 x 1,09 2,81").lines[1]).toEqual({ name: "BOTER", cents: 281, warning: check });
    expect(parse("BOTER 2,81\n2 x 1,09\nBROOD 2,05\nKAAS 4,50").lines).toEqual([
      { name: "BOTER", cents: 281, warning: check }, { name: "BROOD", cents: 205, warning: check }, { name: "KAAS", cents: 450 },
    ]);
  });

  it("does not guess between two products with the same row total", () => {
    expect(parse("MELK 2,18\n2 x 1,09\nBOTER 2,18").lines).toEqual([
      { name: "MELK", cents: 218, warning: check }, { name: "BOTER", cents: 218, warning: check },
    ]);
  });

  it("requires review when only a unit price or an unreadable count is printed", () => {
    expect(parse("MELK 2 x 1,09\nBOTER 1,09 x 3").lines).toEqual([
      { name: "MELK", cents: 109, quantity: 2, warning: check }, { name: "BOTER", cents: 109, quantity: 3, warning: check },
    ]);
    for (const count of ["Z x 1,09", "Z x 1,O9", "2 1,09", "1,09", "2 x l,09"]) {
      expect(parse("MELK 2,18\n" + count + "\nTOTAAL 2,18").lines).toEqual([{ name: "MELK", cents: 218, warning: check }]);
    }
    for (const name of ["JAM 2,4S x 6", "JAM 6 2,4S", "JAM 6 l,45"]) {
      expect(parse(name + " 14,70").lines).toEqual([{ name, cents: 1470, warning: check }]);
    }
  });

  it("does not mistake a pack size for a count", () => {
    expect(parse("COLA 6X1,5L 8,99\nWIJN 0,75 L 5,99\nKAAS 2X250G 5,49").lines.map(l => l.warning)).toEqual([undefined, undefined, undefined]);
    expect(parse("COLA 6X1,5L 8,99\n6X1,5L\nBROOD 2,05").lines.map(l => l.warning)).toEqual([undefined, undefined]);
    expect(parse("COLA 6X1,5L 2 x 8,99 17,98").lines).toEqual([{ name: "COLA 6X1,5L", cents: 899, quantity: 2 }]);
    // 6 x 0,50 equals the row total, but may just as well be six half litres.
    expect(parse("SPA 6 x 0,50 3,00").lines).toEqual([{ name: "SPA 6 x 0,50", cents: 300, warning: check }]);
    expect(parse("SPA 3,00\n6 x 0,50").lines).toEqual([{ name: "SPA", cents: 300, warning: check }]);
    expect(parse("2 x 1L MELK 2,18").lines).toEqual([{ name: "2 x 1L MELK", cents: 218, warning: check }]);
  });

  it("links a weight to the right product without offering a price per kilo", () => {
    const bananas = { name: "BANANEN", cents: 128, warning: check };
    for (const weight of ["0,645 kg x 1,99 €/kg", "0,645 kg x 1,99 EUR/kg", "1,99 EUR/kg x 0,645 kg"]) {
      expect(parse("BANANEN 1,28\n" + weight + "\nGRIJS BROOD 2,05").lines).toEqual([bananas, bread]);
      expect(parse("GRIJS BROOD 2,05\n" + weight + "\nBANANEN 1,28").lines).toEqual([bread, bananas]);
      expect(parse("GRIJS BROOD 2,05\nBANANEN\n" + weight + " 1,28").lines).toEqual([bread, bananas]);
    }
    expect(parse("GRIJS BROOD 2,05\nBANANEN\nPRIJS/KG 1,99").lines.some(l => l.cents === 199)).toBe(false);
  });

  it("does not trust a name that may belong to the header", () => {
    expect(parse("U bent geholpen door Kim\n2 x 1,09 2,18").lines).toEqual([
      { name: "U bent geholpen door Kim", cents: 109, quantity: 2, warning: unclear },
    ]);
    const weak = parseTicket([{ text: "BROOD 2,05" }, { text: "MELK", confidence: 40 }, { text: "2 x 1,09 2,18", confidence: 95 }]);
    expect(weak.lines[1]).toEqual({ name: "MELK", cents: 109, quantity: 2, warning: unclear });
  });
});

describe("discounts", () => {
  it.each(["KORTING -0,50", "Lidl Plus korting - 0,50", "REMISE 0,50-", "LIDL PLUS -0,50 B", "1+1 GRATIS", "K0RTING 0,50"])(
    "keeps the printed price of the product above %s and asks for review", row => {
      expect(parse("GRIJS BROOD 2,05\nMELK 1,70\n" + row + "\nBOTER 2,45\nTOTAAL 5,70")).toMatchObject({
        hasDiscount: true, total: 570,
        lines: [bread, { name: "MELK", cents: 170, discounted: true, warning: saving }, { name: "BOTER", cents: 245 }],
      });
    });

  it("does not link a receipt-wide discount to the last product", () => {
    const result = parse("MELK 1,70\nSUBTOTAAL 1,70\nKORTING -0,20\nTOTAAL 1,50");
    expect(result).toMatchObject({ hasDiscount: true, total: 150 });
    expect(result.lines).toEqual([{ name: "MELK", cents: 170 }]);
    expect(parse("MELK 1,70\nTOTAAL 1,50\nUW VOORDEEL 0,20")).toMatchObject({ hasDiscount: true, total: 150 });
  });

  it("marks a promotion in the product row, but not its contents", () => {
    expect(parse("KIPFILET -30% 3,50\nPROMO MELK 1,29")).toMatchObject({ hasDiscount: true, lines: [
      { cents: 350, discounted: true, warning: saving }, { cents: 129, discounted: true, warning: saving },
    ] });
    const contents = parse("YOGHURT 0% 1,29\nMELK 3,6% 1,09\nSAP 100% 2,49");
    expect(contents.lines.map(l => l.warning)).toEqual([undefined, undefined, undefined]);
    expect(contents.hasDiscount).toBe(false);
    expect(parse("KAAS 50% 2,49").lines[0].warning).toBe(saving);
  });

  it.each(["Tel 051-72.10.33\nMELK 1,70\nTOTAAL 1,70", "OPEN 8.30 - 19.00\nMELK 1,70\nTOTAAL 1,70",
    "MELK 1,70\nTOTAAL 1,70\nCONTANT 5,00\nTERUG -3,30", "MELK 1,70\nUW VOORDEEL 0,00\nTOTAAL 1,70",
    "MELK 1,70\nTOTAAL 1,70\nSpaar voor korting bij uw volgend bezoek"])("sees no discount in %j", text => {
    expect(parse(text)).toMatchObject({ hasDiscount: false, total: 170, lines: [{ name: "MELK", cents: 170 }] });
  });
});

describe("totals and payments", () => {
  it.each([
    ["a VAT total", "TOTAAL 3,75\nTOTAAL BTW 0,21\nTOTAAL EXCL. BTW 3,54"],
    ["a VAT table", "TOTAAL 3,75\nBTW 6% 3,54 0,21 3,75\nTOTAAL 3,54 0,21 3,75\nTOTAAL 3,54"],
    ["savings", "TOTAAL KORTING 0,20\nTE BETALEN 3,75\nTOTAAL VOORDEEL 0,20"],
    ["a discount after the first total", "TOTAAL 3,95\nKORTINGSBON -0,20\nTE BETALEN 3,75\nBANCONTACT 3,75"],
    ["meal vouchers", "TOTAAL 3,75\nMAALTIJDCHEQUES 2,00\nTE BETALEN 1,75\nBANCONTACT 1,75\nTOTAAL 1,75"],
    ["several payments above the total", "EDENRED 2,00\nBANCONTACT 1,75\nTOTAAL 3,75"],
    ["cash and change", "TOTAAL EUR 3,75\nCONTANT 5,00\nTERUG 1,25"],
    ["a label on its own row", "TOTAAL\n3,75 EUR"],
    ["a misread label", "* T0TAAL : 3,75"],
    ["another label", "SUBTOTAAL 3,95\nEINDTOTAAL 3,75"],
    ["VAT included", "TOTAAL (INCL. BTW) 3,75"],
    ["French labels", "SOUS-TOTAL 3,95\nNET A PAYER 3,75\nTOTAL TVA 0,21"],
  ])("finds the purchase total beside %s", (_, rows) => {
    expect(parse("MELK 1,70\nGRIJS BROOD 2,05\n" + rows)).toMatchObject({ total: 375, lines: [{ name: "MELK" }, bread] });
    expect(parse("MELK 1,70\nGRIJS BROOD 2,05\n" + rows).lines).toHaveLength(2);
  });

  it("leaves the total open when only the remainder after a voucher is printed", () => {
    expect(parse("MELK 1,70\nBROOD 2,05\nMAALTIJDCHEQUE -2,00\nTE BETALEN 1,75").total).toBeUndefined();
    expect(parse("MELK 1,70\nTOTAAL 1,60 0,10 1,70").total).toBeUndefined();
    // Names and prices read as separate columns do not reveal which amount is the total.
    expect(parse("MELK\nBROOD\nTOTAAL\n1,70\n2,05\n3,75")).toMatchObject({ total: undefined, lines: [] });
  });

  it("never lists payments, deposits or a date as a product", () => {
    expect(parse(["MELK 1,70", "EDENRED 1,70", "PLUXEE 1,70", "VISA DEBIT 1,70", "NOG TE BETALEN 1,70", "BEDRAG 1,70",
      "LEEGGOED 0,20", "2 x 0,10", "WISSELGELD 1,70", "LICHTERVELDE 12/12/2025 14.35", "BROOD 2,05"].join("\n")).lines)
      .toEqual([{ name: "MELK", cents: 170 }, { name: "BROOD", cents: 205 }]);
  });

  it("keeps products whose names merely contain a payment word", () => {
    const names = ["CASHEWNOTEN", "OLIJFOLIE EXTRA VIERGE", "VOORDEELPAK WC PAPIER", "COLGATE TOTAL", "WENSKAART"];
    expect(parse(names.map(name => name + " 2,99").join("\n"))).toMatchObject({
      hasDiscount: false, total: undefined, lines: names.map(name => ({ name, cents: 299 })),
    });
  });

  it("still reads the total of a receipt with more than 100 products", () => {
    const result = parse(Array(101).fill("MELK 1,00").join("\n") + "\nTOTAAL 101,00");
    expect(result).toMatchObject({ truncated: true, total: 10100 });
    expect(result.lines).toHaveLength(100);
  });
});
