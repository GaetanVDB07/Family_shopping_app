import { describe, expect, it } from "vitest";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";

describe("euro input", () => {
  it("retains integer cents, including free items and Dutch commas", () => {
    expect(parsePriceCents("0,00")).toBe(0);
    expect(parsePriceCents(" 0.29 ")).toBe(29);
    expect(parsePriceCents("2,5")).toBe(250);
    expect(parsePriceCents("9999,99")).toBe(999999);
    expect(parsePriceCents("10000", 99_999_999)).toBe(1000000);
    expect(priceInputValue(105)).toBe("1,05");
    expect(priceInputValue(0)).toBe("0,00");
    expect(formatEuro(210)).toMatch(/€\s*2,10/);
  });
  it("distinguishes clearing a price from invalid values", () => {
    expect(parsePriceCents("  ")).toBeNull();
    for (const invalid of ["1,004", "1.5.0", "1e3", "-0,99", "10000", "1,"]) {
      expect(parsePriceCents(invalid)).toBeUndefined();
    }
  });
});
