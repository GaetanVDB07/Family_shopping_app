import { describe, expect, it } from "vitest";
import { sortGroceryItems } from "../client/src/lib/grocery-item-sort";
import { groceryItem } from "./helpers/grocery-item";

describe("grocery item sort", () => {
  it("puts pending rows first, then orders by position and time added", () => {
    const sorted = sortGroceryItems([
      groceryItem({ id: 1, name: "Brood", completed: true }),
      groceryItem({ id: 2, name: "Melk", sortOrder: 2 }),
      groceryItem({ id: 3, name: "Kaas", sortOrder: 1, addedAt: new Date("2026-06-19") }),
      groceryItem({ id: 4, name: "Peren", sortOrder: 1 }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual([4, 3, 2, 1]);
  });
});
