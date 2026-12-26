import { describe, expect, it } from "vitest";
import { mapRealtimeGroceryRow } from "../shared/realtime-grocery";

describe("mapRealtimeGroceryRow", () => {
  it("maps snake_case Supabase realtime payloads to GroceryItem", () => {
    const item = mapRealtimeGroceryRow({
      id: 12,
      create_ref: "user-abc:sent",
      list_id: "market",
      price_cents: 249,
      barcode: "12345670",
      name: "Melk",
      quantity: "2",
      unit: "L",
      notes: "halfvol",
      completed: false,
      sort_order: 4,
      added_by: "user-abc",
      added_by_name: "Lisa",
      family_id: "family-xyz",
      added_at: "2026-01-15T10:00:00.000Z",
      created_at: "2026-01-15T10:00:00.000Z",
    });

    expect(item).toEqual({
      id: 12,
      createRef: "user-abc:sent",
      listId: "market",
      priceCents: 249,
      barcode: "12345670",
      name: "Melk",
      quantity: "2",
      unit: "L",
      notes: "halfvol",
      completed: false,
      addedBy: "user-abc",
      addedByName: "Lisa",
      familyId: "family-xyz",
      addedAt: new Date("2026-01-15T10:00:00.000Z"),
      sortOrder: 4,
      completedAt: null,
      archivedAt: null,
      createdAt: new Date("2026-01-15T10:00:00.000Z"),
    });
  });

  it("accepts already camelCase payloads", () => {
    const item = mapRealtimeGroceryRow({
      id: 3,
      name: "Brood",
      completed: true,
      addedBy: "User One",
      familyId: "family-1",
      addedAt: "2026-02-01T08:30:00.000Z",
      createdAt: "2026-02-01T08:30:00.000Z",
    });

    expect(item.addedBy).toBe("User One");
    expect(item.familyId).toBe("family-1");
    expect(item.sortOrder).toBe(0);
    expect(item.addedByName).toBeNull();
  });
});
