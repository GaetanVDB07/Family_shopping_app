import { describe, expect, it } from "vitest";
import {
  createFamilyRequestSchema,
  createGroceryItemRequestSchema,
  deleteGroceryItemRequestSchema,
  joinFamilyRequestSchema,
  reorderGroceryItemsRequestSchema,
  shoppingActionSchema,
  updateGroceryItemRequestSchema,
} from "../shared/api-validation.js";

describe("API request schemas", () => {
  it("accepts nullable shopping fields and validates prices in whole euro cents", () => {
    const item = { familyId: "one", name: "Kaas", barcode: "12345670", priceCents: 0, listId: null };
    expect(createGroceryItemRequestSchema.parse(item)).toEqual(item);
    for (const priceCents of [-1, 0.1, 1_000_000, "10"]) {
      expect(updateGroceryItemRequestSchema.safeParse({ familyId: "one", priceCents }).success).toBe(false);
    }
    expect(updateGroceryItemRequestSchema.parse({ familyId: "one", priceCents: null, expected: { priceCents: 199, archivedAt: null } }))
      .toEqual({ familyId: "one", priceCents: null, expected: { priceCents: 199, archivedAt: null } });
    expect(createGroceryItemRequestSchema.safeParse({ ...item, listId: "unknown" }).success).toBe(false);
    expect(createGroceryItemRequestSchema.safeParse({ ...item, barcode: "0123abcd" }).success).toBe(false);
  });

  it("validates the action-specific fields for family shopping settings", () => {
    expect(shoppingActionSchema.parse({ action: "favoriteStores", stores: [] })).toMatchObject({ stores: [] });
    expect(shoppingActionSchema.parse({ action: "createList", name: " Markt " })).toEqual({ action: "createList", name: "Markt" });
    for (const invalid of [
      { action: "favoriteStores", stores: ["ALDI", "ALDI"] },
      { action: "favoriteStores", stores: ["SPAR Gent"] },
      { action: "favoriteStores", stores: ["SPAR"], familyId: "other" },
      { action: "createList", name: "   " }, { action: "createList", name: "x".repeat(61) },
      { action: "preferences", color: "red", icon: "leaf", budgetCents: -1 },
      { action: "subscribe", itemId: -1 }, { action: "added", id: "abc" },
      { action: "subscribe", itemId: 1, familyId: "other" },
    ]) expect(shoppingActionSchema.safeParse(invalid).success).toBe(false);
  });

  it("requires a family and a bounded mutation ID for retried grocery writes", () => {
    expect(createGroceryItemRequestSchema.safeParse({ name: "Melk", clientMutationId: "id" }).success).toBe(false);
    for (const clientMutationId of ["", "x".repeat(129)]) {
      expect(createGroceryItemRequestSchema.safeParse({ name: "Melk", familyId: "one", clientMutationId }).success).toBe(false);
    }
  });

  it("only accepts explicit active-row preconditions with recognized fields", () => {
    for (const expected of [{}, { archivedAt: '2026-01-01' }, { archivedAt: null, addedBy: 'other' }]) {
      expect(deleteGroceryItemRequestSchema.safeParse({ expected }).success).toBe(false);
      expect(updateGroceryItemRequestSchema.safeParse({ familyId: "one", expected, completed: true }).success).toBe(false);
    }
    const expected = { archivedAt: null, name: " Oude naam ", notes: null };
    expect(deleteGroceryItemRequestSchema.parse({ expected }).expected).toEqual(expected);
  });

  it("accepts trimmed family names", () => {
    const result = createFamilyRequestSchema.safeParse({ name: "  Vandenberghe  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Vandenberghe");
    }
  });

  it("rejects family names over 100 characters", () => {
    const result = createFamilyRequestSchema.safeParse({ name: "a".repeat(101) });
    expect(result.success).toBe(false);
  });

  it("rejects invalid join codes", () => {
    for (const code of ["ABC123", "12345"]) {
      expect(joinFamilyRequestSchema.safeParse({ code }).success).toBe(false);
    }
  });

  it("trims join codes", () => {
    expect(joinFamilyRequestSchema.parse({ code: " 654321 " })).toEqual({ code: "654321" });
  });

  it("trims optional grocery fields and converts blanks to null", () => {
    const result = createGroceryItemRequestSchema.safeParse({
      familyId: "one",
      name: "Melk",
      quantity: " 2 ",
      unit: "   ",
      notes: "  Halfvolle melk  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.quantity).toBe("2");
      expect(result.data.unit).toBeNull();
      expect(result.data.notes).toBe("Halfvolle melk");
    }
  });

  it("rejects grocery reorder payloads without ids", () => {
    const result = reorderGroceryItemsRequestSchema.safeParse({
      familyId: "family-1",
      orderedIds: [],
    });

    expect(result.success).toBe(false);
  });
});
