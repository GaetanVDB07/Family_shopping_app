import { expect, it } from "vitest";
import { matchReceiptBranch } from "../shared/receipt-branch";
import type { DirectoryStore } from "../shared/store-directory";

const proxy: DirectoryStore = {
  id: "proxy-a", chain: "Delhaize", format: "Proxy Delhaize", postcode: "4000", city: "Liège", street: "Rue de l’Église 11A",
};
const other = { ...proxy, id: "proxy-b", street: "Rue de l’Église 11" };
const printed = { format: "PROXY DELHAIZE", postcode: "4000", city: "LIEGE", street: "Rue de l'Eglise 11 A" };

it.each(["Proxy", "Delhaize", "Proxy Delhaize"])("accepts %s at the same unique Belgian address", format => {
  expect(matchReceiptBranch("Delhaize", { ...printed, format, postcode: "B-4000",
    street: "Rue de l'Eglise n° 11A" }, [proxy, other])).toEqual({ branchId: proxy.id });
});

it("does not use a generic brand to break a tie or override conflicting address information", () => {
  const supermarket = { ...proxy, id: "super", format: "Delhaize" };
  expect(matchReceiptBranch("Delhaize", { ...printed, format: "Delhaize" }, [proxy, supermarket]))
    .toEqual({ branchUnclear: true, branchHint: null });
  expect(matchReceiptBranch("Delhaize", { ...printed, format: "AD" }, [proxy]))
    .toEqual({ branchUnclear: true, branchHint: null });
  expect(matchReceiptBranch("Delhaize", { ...printed, format: "Proxy", street: "Rue de l'Eglise 11 B" }, [proxy]).branchId)
    .toBeUndefined();
});

it("recognises exact printed addresses despite Belgian typography and preserves number suffixes", () => {
  expect(matchReceiptBranch("Delhaize", printed, [other, proxy]).branchId).toBe(proxy.id);
  expect(matchReceiptBranch("Delhaize", { ...printed, city: null, format: null }, [other, proxy]).branchId).toBe(proxy.id);
  expect(matchReceiptBranch("Delhaize", { ...printed, street: other.street }, [other, proxy]).branchId).toBe(other.id);
});

it.each([
  { postcode: null }, { postcode: "4100" }, { street: null }, { street: "Rue de l'Eglise" },
  { street: "Rue de l'Eglise 11B" }, { city: "Namur" }, { format: "AD Delhaize" },
])("never guesses from an incomplete or conflicting shop address %o", patch => {
  expect(matchReceiptBranch("Delhaize", { ...printed, ...patch }, [proxy]).branchId).toBeUndefined();
});

it("rejects cross-chain matches and duplicate addresses across the directory", () => {
  expect(matchReceiptBranch("SPAR", printed, [proxy]).branchId).toBeUndefined();
  expect(matchReceiptBranch("Delhaize", printed, [proxy, { ...proxy, id: "proxy-b" }]).branchId).toBeUndefined();
  expect(matchReceiptBranch("Delhaize", { ...printed, street: "Rue de l'Eglise 1 1" }, [other]).branchId).toBeUndefined();
});
