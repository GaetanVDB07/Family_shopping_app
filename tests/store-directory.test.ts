import { expect, it } from "vitest";
import { directoryStore, directoryStores, searchStores } from "../shared/store-directory";
import { branchChain, storeName } from "../shared/store-prices";
import { matchReceiptBranch } from "../shared/receipt-branch";

it("keeps every official ID unique, selectable and distinguishable in the store selector", () => {
  expect(new Set(directoryStores.map(s => s.id)).size).toBe(directoryStores.length);
  expect(directoryStores.filter(s => branchChain(s.id) !== s.chain)).toEqual([]);
  const names = directoryStores.map(s => storeName(s.id));
  expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  expect(storeName("ALDI:gent-markt")).toBe("ALDI Gent Markt");
  expect(storeName("spar-lichtervelde")).toBe("SPAR Lichtervelde");
});

it("puts local branches before nearby branches without expanding specific requests", () => {
  for (const query of ["8810", "Lichtervelde"]) {
    const ids = searchStores(query, 6).map(s => s.id);
    expect(ids.slice(0, 2).sort()).toEqual(["Delhaize:be-10044899", "spar-lichtervelde"]);
    expect(ids).toContain("Delhaize:be-10043547");
    expect(ids).toContain("ALDI:be-3486487");
  }
  expect(searchStores("8810 proxy").map(s => s.id)).toEqual(["Delhaize:be-10044899"]);
  expect(searchStores("liege bonnes-villes").map(s => s.id)).toContain("Delhaize:be-10040995");
  expect(searchStores("   ")).toEqual([]);
});

it("matches printed addresses to the same IDs used for prices", () => {
  for (const id of ["spar-lichtervelde", "Delhaize:be-10044899", "ALDI:be-3486487"]) {
    const store = directoryStore(id)!;
    expect(matchReceiptBranch(store.chain, store, directoryStores).branchId).toBe(id);
  }
});
