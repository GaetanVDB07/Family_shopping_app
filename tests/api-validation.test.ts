import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  createFamilyRequestSchema,
  createGroceryItemRequestSchema,
  deleteGroceryItemRequestSchema,
  joinFamilyRequestSchema,
  reorderGroceryItemsRequestSchema,
  updateGroceryItemRequestSchema,
} from "../shared/api-validation.js";

describe("API request schemas", () => {
  it("keeps the production JS schema synchronized with the Drizzle source", () => {
    execFileSync(process.execPath, ["scripts/generate-runtime-schema.mjs", "--check"]);
  });

  it("requires a family and a bounded mutation ID for retried grocery writes", () => {
    expect(createGroceryItemRequestSchema.safeParse({ name: "Melk", clientMutationId: "id" }).success).toBe(false);
    for (const clientMutationId of ["", "x".repeat(129)]) {
      expect(createGroceryItemRequestSchema.safeParse({ name: "Melk", familyId: "one", clientMutationId }).success).toBe(false);
    }
  });
  it("rejects whitespace-only family names", () => {
    const result = createFamilyRequestSchema.safeParse({ name: "   " });
    expect(result.success).toBe(false);
  });

  it("only accepts explicit active-row preconditions with recognized fields", () => {
    for (const expected of [{}, { archivedAt: '2026-01-01' }, { archivedAt: null, addedBy: 'other' }]) {
      expect(deleteGroceryItemRequestSchema.safeParse({ expected }).success).toBe(false);
      expect(updateGroceryItemRequestSchema.safeParse({ expected, completed: true }).success).toBe(false);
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
    const result = joinFamilyRequestSchema.safeParse({ code: "ABC123" });
    expect(result.success).toBe(false);
  });

  it("rejects whitespace-only grocery item names", () => {
    const result = createGroceryItemRequestSchema.safeParse({ name: "   " });
    expect(result.success).toBe(false);
  });

  it("trims optional grocery fields and converts blanks to null", () => {
    const result = createGroceryItemRequestSchema.safeParse({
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

  it("rejects grocery notes over 200 characters", () => {
    const result = createGroceryItemRequestSchema.safeParse({
      name: "Melk",
      notes: "n".repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it("rejects grocery updates with no mutable fields", () => {
    const result = updateGroceryItemRequestSchema.safeParse({ familyId: "family-1" });
    expect(result.success).toBe(false);
  });

  it("accepts grocery reorder payloads", () => {
    const result = reorderGroceryItemsRequestSchema.safeParse({
      familyId: "family-1",
      orderedIds: [3, 1, 2],
    });

    expect(result.success).toBe(true);
  });

  it("rejects grocery reorder payloads without ids", () => {
    const result = reorderGroceryItemsRequestSchema.safeParse({
      familyId: "family-1",
      orderedIds: [],
    });

    expect(result.success).toBe(false);
  });
});
