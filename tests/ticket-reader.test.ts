import { describe, expect, it } from "vitest";
import type { Ticket } from "@shared/receipt";
import { betterRead, needsSecondRead, parseOcrRows } from "@/lib/ticket-reader";

const clean: Ticket = {
  day: "2025-01-19", chain: "ALDI", lines: [{ name: "Gouda", cents: 315, quantity: 2 }],
  total: 630, truncated: false, hasDiscount: false,
};

describe("choosing between local receipt reads", () => {
  it("stops at a separate card slip even when the checkout total was unreadable", () => {
    const read = (...texts: string[]) => parseOcrRows(texts.map(text => ({ text })));
    const slip = ["KLANTTICKET", "Terminal: 123", "Totaal 80,00 EUR"];
    expect(read("SPAR", "Brood 2,05", ...slip).total).toBeUndefined();
    expect(read("SPAR", "Brood 2,05", "Te betalen 113,77", ...slip).total).toBe(11377);
    expect(read("KLANTTICKET", "Brood 2,05", "Totaal 2,05").total).toBe(205);
  });

  it("uses package counts and skips the second OCR pass for complete reads", () => {
    expect(needsSecondRead(clean)).toBe(false);
    expect(needsSecondRead({ ...clean, total: 315 })).toBe(true);
    expect(needsSecondRead({ ...clean, chain: undefined })).toBe(true);
    expect(needsSecondRead({ ...clean, total: undefined })).toBe(true);
    expect(needsSecondRead({ ...clean, truncated: true })).toBe(true);
  });

  it("prefers a balanced receipt over extra rows picked up on the payment slip", () => {
    const noisy = { ...clean, lines: [...clean.lines, ...Array(8).fill({ name: "Betaling", cents: 100 })] };
    expect(betterRead(noisy, clean)).toEqual(clean);
    expect(betterRead(clean, noisy)).toEqual(clean);
    expect(betterRead(clean, { ...clean, lines: [] })).toEqual(clean);
  });

  it("requires review when independent reads disagree on purchase details", () => {
    for (const change of [{ day: "2025-01-18" }, { chain: "SPAR" as const }, { total: 631 }]) {
      const result = betterRead({ ...clean, ...change, lines: [] }, clean);
      expect(result).toEqual({ ...clean, conflictingReads: true });
    }
  });
});
