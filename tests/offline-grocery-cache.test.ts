import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroceryItem } from "@shared/schema";
import {
  getCachedGroceryItems,
  purgeAllOfflineData,
  purgeGrocerySnapshots,
  purgeOfflineGroceryFamily,
  setCachedGroceryItems,
} from "@/lib/offline-grocery-cache";
import { enqueueGroceryMutation, getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";

function groceryItem(overrides: Partial<GroceryItem> = {}): GroceryItem {
  return {
    id: 1,
    name: "Melk",
    quantity: null,
    unit: null,
    notes: null,
    completed: false,
    addedBy: "user-1",
    familyId: "family-1",
    addedAt: new Date("2026-06-18T10:00:00.000Z"),
    createdAt: new Date("2026-06-18T10:00:00.000Z"),
    ...overrides,
  };
}

describe("offline grocery cache", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("stores and reads grocery items per family", () => {
    setCachedGroceryItems("family-1", [groceryItem({ id: 1 })], "user-1");
    setCachedGroceryItems("family-2", [
      groceryItem({ id: 2, familyId: "family-2", name: "Brood" }),
    ], "user-1");

    expect(getCachedGroceryItems("family-1", "user-1")).toEqual([
      expect.objectContaining({
        id: 1,
        name: "Melk",
        addedAt: new Date("2026-06-18T10:00:00.000Z"),
      }),
    ]);
    expect(getCachedGroceryItems("family-2", "user-1")).toEqual([
      expect.objectContaining({ id: 2, name: "Brood" }),
    ]);
  });

  it("returns null for missing or corrupted cache data", () => {
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();

    localStorage.setItem("grocery-items-cache:v2:user-1:family-1", "{bad json");

    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();

    localStorage.setItem(
      "grocery-items-cache:v2:user-1:family-1",
      JSON.stringify([{ id: "wrong" }]),
    );

    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
  });

  it("isolates shared-device data and never assigns a legacy snapshot to a login", () => {
    localStorage.setItem("grocery-items-cache:v1:family-1", JSON.stringify([groceryItem()]));
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
    setCachedGroceryItems("family-1", [groceryItem()], "user-1");
    expect(getCachedGroceryItems("family-1", "user-2")).toBeNull();
    setCachedGroceryItems("family-2", [groceryItem()], "user-1");
    expect(getCachedGroceryItems("family-2", "user-1")).toBeNull();
  });

  it("preserves unsent work at logout but purges it after confirmed revocation", () => {
    for (const owner of ["user-1", "user-2"]) {
      setCachedGroceryItems("family-1", [groceryItem()], owner);
      enqueueGroceryMutation("family-1", { type: "delete", payload: { id: 1 } }, owner);
    }

    purgeGrocerySnapshots("user-1");
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
    expect(getQueuedGroceryMutations("family-1", "user-1")).toHaveLength(1);
    purgeOfflineGroceryFamily("family-1", "user-1");
    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([]);
    expect(getCachedGroceryItems("family-1", "user-2")).toHaveLength(1);
    expect(getQueuedGroceryMutations("family-1", "user-2")).toHaveLength(1);
  });

  it("deletes all of an account's data including queues for former families", () => {
    for (const owner of ["user-1", "user-10"]) {
      localStorage.setItem(`family-snapshot:v1:${owner}`, "{}");
      setCachedGroceryItems("family-1", [groceryItem()], owner);
      enqueueGroceryMutation("former", { type: "delete", payload: { id: 1 } }, owner);
    }

    purgeAllOfflineData("user-1");
    expect(localStorage.getItem("family-snapshot:v1:user-1")).toBeNull();
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
    expect(getQueuedGroceryMutations("former", "user-1")).toHaveLength(0);
    expect(localStorage.getItem("family-snapshot:v1:user-10")).toBe("{}");
    expect(getCachedGroceryItems("family-1", "user-10")).toHaveLength(1);
    expect(getQueuedGroceryMutations("former", "user-10")).toHaveLength(1);
  });

  it("allows sign-out and account deletion when the browser denies storage access", () => {
    vi.stubGlobal("localStorage", new Proxy({}, {
      get() { throw new DOMException("Storage blocked", "SecurityError"); },
    }));
    try {
      expect(() => purgeGrocerySnapshots("user-1")).not.toThrow();
      expect(() => purgeOfflineGroceryFamily("family-1", "user-1")).not.toThrow();
      expect(() => purgeAllOfflineData("user-1")).not.toThrow();
      expect(() => setCachedGroceryItems("family-1", [groceryItem()], "user-1")).not.toThrow();
      expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
