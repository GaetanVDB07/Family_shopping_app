import type { GroceryItem } from "@shared/schema";

export function groceryItem(overrides: Partial<GroceryItem> = {}): GroceryItem {
  return {
    id: 1,
    name: "Melk",
    quantity: null,
    unit: null,
    notes: null,
    completed: false,
    addedBy: "user-1",
    addedByName: null,
    familyId: "family-1",
    addedAt: new Date("2026-06-18T10:00:00.000Z"),
    sortOrder: 0,
    completedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-18T10:00:00.000Z"),
    ...overrides,
  };
}
