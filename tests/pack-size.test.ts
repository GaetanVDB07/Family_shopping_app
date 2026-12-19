import { expect, it } from "vitest";
import { packSize, unitPrice } from "../shared/pack-size";
import { suggestedProduct } from "../shared/receipt-matching";

it.each([
  ["Koffie 250g", 325, 1300, "kg"],
  ["Koffie 0,5 kg", 600, 1200, "kg"],
  ["Sap 750 ml", 210, 280, "l"],
  ["Water 6 x 1,5L", 450, 50, "l"],
  ["Cola 6×33cl", 594, 300, "l"],
  ["Eieren 12 stuks", 360, 30, "stuk"],
] as const)("calculates the unit price for %s", (name, cents, perUnit, unit) => {
  expect(unitPrice(name, cents)).toMatchObject({ perUnit, unit });
});

it.each(["Melk", "Pot 0g", "Appels per kg", "Sap 1l + 500ml", "Water 2 x 6 x 33cl",
  "Kaas 100g 200g", "Koffie 1+1 500g", "Appels ca. 2 kg", "12 stuks", "Eieren 0,5 stuks",
  "Pasta 1.000 g", "Boter 150 - 200 g", "Sap 2 500 ml"])(
  "avoids a comparison when the size is unclear for %s", name => expect(packSize(name)).toBeUndefined());

it("offers only unambiguous product suggestions without overriding sizes, variants or codes", () => {
  const line = { name: "KOFFIE CAFÉ 500G", barcode: "12345670" };
  const coffee = { name: "Cafe koffie 0,5 kg" };
  expect(suggestedProduct(line, [coffee])).toBe(coffee);
  expect(suggestedProduct(line, [coffee, { name: "Cafe koffie" }])).toBeUndefined();
  for (const other of [{ ...coffee, barcode: "12345671" }, { name: "Cafe koffie 1kg" },
    { name: "Cafe koffie 2x250g" }, { name: "Cafe koffie deca" }]) {
    expect(suggestedProduct(line, [other])).toBeUndefined();
  }
});
