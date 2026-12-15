import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PublicPrices } from "@/components/product-prices";
import { chainName, favoriteStores } from "@shared/retailers";

afterEach(cleanup);

it("uses the active family's favorites without changing public results for other families", () => {
  const stores = ["Lidl", "ALDI", "SPAR"];
  const result = {
    product: null, unavailable: [],
    observations: stores.map(store => ({ store, cents: 100, date: "2026-12-10", discounted: false })),
    promotions: stores.map(store => ({ store, cents: 90, until: "2026-12-15", conditions: [] })),
  };
  const display = (favorites: string[]) =>
    <PublicPrices code="3428271160068" result={result} favorites={favorites} />;
  const { rerender } = render(display(["SPAR"]));
  const order = () => screen.getAllByText(/^(SPAR|Lidl|ALDI)$/).map(node => node.textContent?.split("·")[0].trim());
  expect(order()).toEqual(["SPAR", "Lidl", "ALDI", "SPAR", "Lidl", "ALDI"]);
  rerender(display(["ALDI"]));
  expect(order()).toEqual(["ALDI", "Lidl", "SPAR", "ALDI", "Lidl", "SPAR"]);
  rerender(display([]));
  expect(order()).toEqual([...stores, ...stores]);
  expect(screen.queryByText(/Favoriet/)).toBeNull();
});

it("keeps only known chains and never forwards arbitrary location labels", () => {
  expect(favoriteStores(["SPAR", "ALDI", "SPAR", "Gent", false])).toEqual(["ALDI", "SPAR"]);
  expect(favoriteStores("ALDI")).toEqual([]);
  expect(chainName("spar_be")).toBe("SPAR");
  expect(chainName("Carrefour Market Brussel")).toBe("Carrefour");
  expect(chainName("Intermarché · Gent")).toBe("Intermarché");
  expect(chainName("Onbekende winkel in Gent")).toBeUndefined();
});
