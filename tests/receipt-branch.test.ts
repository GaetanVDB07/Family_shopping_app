import { expect, it } from "vitest";
import { receiptBranchId } from "../shared/receipt-branch";
import type { DirectoryStore } from "../shared/store-directory";

const proxy: DirectoryStore = {
  id: "proxy-a", chain: "Delhaize", format: "Proxy Delhaize", postcode: "4000", city: "Liège", street: "Rue de l’Église 11A",
};
const other = { ...proxy, id: "proxy-b", street: "Rue de l’Église 11" };
const printed = { format: "PROXY DELHAIZE", postcode: "4000", city: "LIEGE", street: "Rue de l'Eglise 11 A" };

it("recognises exact printed addresses despite Belgian typography and preserves number suffixes", () => {
  expect(receiptBranchId("Delhaize", printed, [other, proxy])).toBe(proxy.id);
  expect(receiptBranchId("Delhaize", { ...printed, city: null, format: null }, [other, proxy])).toBe(proxy.id);
  expect(receiptBranchId("Delhaize", { ...printed, street: other.street }, [other, proxy])).toBe(other.id);
});

it.each([
  { postcode: null }, { postcode: "4100" }, { street: null }, { street: "Rue de l'Eglise" },
  { street: "Rue de l'Eglise 11B" }, { city: "Namur" }, { format: "AD Delhaize" },
])("never guesses from an incomplete or conflicting shop address %o", patch => {
  expect(receiptBranchId("Delhaize", { ...printed, ...patch }, [proxy])).toBeUndefined();
});

it("rejects cross-chain matches and duplicate addresses across the directory", () => {
  expect(receiptBranchId("SPAR", printed, [proxy])).toBeUndefined();
  expect(receiptBranchId("Delhaize", printed, [proxy, { ...proxy, id: "proxy-b" }])).toBeUndefined();
  expect(receiptBranchId("Delhaize", { ...printed, street: "Rue de l'Eglise 1 1" }, [other])).toBeUndefined();
});
