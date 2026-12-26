import { groceryCreateRef } from "@shared/grocery-create-ref";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueGroceryMutation,
  getQueuedGroceryMutations,
  replayGroceryMutationQueue,
  recoverLegacyGroceryQueue,
  purgeQueuedGroceryMutations,
  inspectGroceryQueue,
  resolveGroceryConflict,
} from "@/lib/offline-grocery-queue";
import { applyQueuedGroceryMutations } from "@/lib/offline-grocery-pending";
import type { GroceryItem } from "@shared/schema";

const family = "family-1";
const owner = "user-1";
const add = {
  type: "add",
  payload: { tempId: -1, name: "Melk", addedBy: owner, completed: false },
} as const;
const toggle = { type: "toggle", payload: { id: 12, completed: true } } as const;
const before = { name: "Melk", quantity: "1", unit: "L", notes: null, completed: false };
const remove = { type: "delete", payload: { id: 13 }, before } as const;
const pending = () => getQueuedGroceryMutations(family, owner);
const response = { json: async () => ({ id: 99 }) };
const legacyKey = "grocery-mutation-queue:v1:family-1";
const legacyAdd = {
  ...add, familyId: family, clientMutationId: "old-add", createdAt: "2026-03-20T13:00:00Z", attempts: 0,
};

describe("offline grocery queue", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("recovers only never-attempted v1 adds belonging to this user and family", () => {
    const anotherOwner = { ...legacyAdd, clientMutationId: "foreign", payload: { ...add.payload, addedBy: "user-2" } };
    const retained = [
      anotherOwner,
      { ...legacyAdd, attempts: 1, clientMutationId: "attempted" },
      { ...legacyAdd, ...toggle, clientMutationId: "unowned" },
      { ...legacyAdd, familyId: "other-family" },
      { ...legacyAdd, clientMutationId: "malformed", payload: { ...add.payload, name: null } },
    ];
    localStorage.setItem(legacyKey, JSON.stringify([legacyAdd, ...retained]));
    expect(recoverLegacyGroceryQueue(family, owner)).toEqual({ recovered: true, needsReview: true });
    expect(pending()).toEqual([{ ...legacyAdd, userId: owner }]);
    expect(JSON.parse(localStorage.getItem(legacyKey)!)).toEqual(retained);
    expect(recoverLegacyGroceryQueue(family, owner).recovered).toBe(false);
    expect(pending()).toHaveLength(1);
    purgeQueuedGroceryMutations(null, owner);
    expect(JSON.parse(localStorage.getItem(legacyKey)!)).toEqual([anotherOwner, retained[2]]);
    expect(pending()).toEqual([]);
  });

  it("retains v1 data if the destination write fails", () => {
    localStorage.setItem(legacyKey, JSON.stringify([legacyAdd]));
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("storage full"); });
    expect(recoverLegacyGroceryQueue(family, owner)).toEqual({ recovered: false, needsReview: true });
    expect(pending()).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(legacyKey)!)).toEqual([legacyAdd]);
  });

  it("isolates users, families and legacy operations without a known owner", async () => {
    const first = enqueueGroceryMutation(family, add, owner);
    enqueueGroceryMutation(family, toggle, owner);
    enqueueGroceryMutation("family-2", remove, owner);
    enqueueGroceryMutation(family, remove, "user-2");
    localStorage.setItem("grocery-mutation-queue:v1:family-1", JSON.stringify([first]));
    expect(pending().map((entry) => entry.type)).toEqual(["add", "toggle"]);
    expect(getQueuedGroceryMutations("family-2", owner).map((entry) => entry.type)).toEqual(["delete"]);

    const apiRequest = vi.fn();
    await replayGroceryMutationQueue(family, apiRequest, "user-2");
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith("DELETE", "/api/grocery-items/13?familyId=family-1", {
      expected: { ...before, archivedAt: null },
    });
    expect(pending()).toHaveLength(2);
  });

  it("replays operations in order and acknowledges each before starting the next", async () => {
    const first = enqueueGroceryMutation(family, add, owner);
    enqueueGroceryMutation(family, toggle, owner);
    const apiRequest = vi.fn()
      .mockResolvedValueOnce(response)
      .mockImplementationOnce(async () => expect(pending().map((entry) => entry.type)).toEqual(["toggle"]));

    expect(await replayGroceryMutationQueue(family, apiRequest, owner))
      .toEqual({ replayed: 2, remaining: 0, failed: false });
    expect(apiRequest).toHaveBeenNthCalledWith(1, "POST", "/api/grocery-items", {
      name: "Melk", addedBy: owner, completed: false, familyId: family, clientMutationId: first.clientMutationId,
    });
    expect(apiRequest).toHaveBeenNthCalledWith(2, "PATCH", "/api/grocery-items/12", {
      completed: true, familyId: family, expected: { completed: false, archivedAt: null },
    });
    expect(pending()).toEqual([]);
  });

  it("isolates one conflicting row and rebases only reviewed fields onto the shared item", async () => {
    const api = vi.fn().mockRejectedValueOnce({ status: 409 }).mockResolvedValue({});
    enqueueGroceryMutation(family, { type: "edit", before, payload: { id: 12, updates: { quantity: "3" } } }, owner);
    enqueueGroceryMutation(family, { ...toggle, before: { ...before, quantity: "3" } }, owner);
    enqueueGroceryMutation(family, remove, owner);
    expect(await replayGroceryMutationQueue(family, api, owner)).toEqual({ replayed: 1, remaining: 0, failed: false });
    expect(api).toHaveBeenNthCalledWith(1, "PATCH", "/api/grocery-items/12", {
      familyId: family, quantity: "3", expected: { quantity: "1", archivedAt: null },
    });
    expect(api).toHaveBeenCalledTimes(2);
    const server = { ...before, familyId: family, id: 12, quantity: "2", notes: "Bio" } as GroceryItem;
    expect(applyQueuedGroceryMutations(family, [server], owner)).toEqual([server]);
    await replayGroceryMutationQueue(family, api, owner);
    expect(api).toHaveBeenCalledTimes(2);
    const { conflicts: [conflict] } = inspectGroceryQueue(family, owner);
    expect(conflict.entries).toHaveLength(2);
    expect(await resolveGroceryConflict(conflict, "retry", server)).toBe(true);
    await replayGroceryMutationQueue(family, api, owner);
    expect(api).toHaveBeenLastCalledWith("PATCH", "/api/grocery-items/12", {
      familyId: family, quantity: "3", completed: true, expected: { quantity: "2", completed: false, archivedAt: null },
    });
    expect(pending()).toEqual([]);
  });

  it("never revives a removed row and only makes a new copy after an explicit choice", async () => {
    enqueueGroceryMutation(family, { ...toggle, before }, owner);
    const api = vi.fn().mockRejectedValueOnce({ status: 404 }).mockResolvedValue(response);
    await replayGroceryMutationQueue(family, api, owner);
    const { conflicts: [conflict] } = inspectGroceryQueue(family, owner);
    expect(await resolveGroceryConflict(conflict, "retry")).toBe(false);
    expect(await resolveGroceryConflict(conflict, "retry", { id: 12, familyId: family, archivedAt: new Date() } as GroceryItem)).toBe(false);
    expect(api).toHaveBeenCalledTimes(1);
    expect(await resolveGroceryConflict(conflict, "copy")).toBe(true);
    expect(await resolveGroceryConflict(conflict, "copy")).toBe(false);
    await replayGroceryMutationQueue(family, api, owner);
    expect(api).toHaveBeenLastCalledWith("POST", "/api/grocery-items", expect.objectContaining({
      familyId: family, name: "Melk", completed: true, clientMutationId: expect.any(String),
    }));
    expect(pending()).toEqual([]);
  });

  it("requires review for old unguarded deletes and protects against stale decisions in another tab", async () => {
    const api = vi.fn();
    enqueueGroceryMutation(family, { type: "delete", payload: { id: 12 } }, owner);
    await replayGroceryMutationQueue(family, api, owner);
    const { conflicts: [conflict] } = inspectGroceryQueue(family, owner);
    expect(conflict.entries[0].conflict).toBe("legacy");
    enqueueGroceryMutation(family, toggle, owner);
    expect(await resolveGroceryConflict(conflict, "discard")).toBe(false);
    expect(api).not.toHaveBeenCalled();
    const { conflicts: [latest] } = inspectGroceryQueue(family, owner);
    expect(await resolveGroceryConflict(latest, "discard")).toBe(true);
    expect(pending()).toEqual([]);
  });

  it.each([401, 403, 429, 500])("retains the queue on %i and does not mislabel it as a conflict", async status => {
    const api = vi.fn().mockRejectedValue({ status });
    enqueueGroceryMutation(family, toggle, owner);
    enqueueGroceryMutation(family, remove, owner);
    expect(await replayGroceryMutationQueue(family, api, owner)).toEqual({ replayed: 0, remaining: 2, failed: true });
    expect(api).toHaveBeenCalledTimes(1);
    expect(inspectGroceryQueue(family, owner).conflicts).toEqual([]);
  });

  it("keeps new operations arriving during both successful and failed requests", async () => {
    enqueueGroceryMutation(family, toggle, owner);
    const apiRequest = vi.fn().mockImplementationOnce(async () => {
      enqueueGroceryMutation(family, remove, owner);
    }).mockImplementationOnce(async () => {
      enqueueGroceryMutation(family, add, owner);
      throw new Error("Offline");
    });
    expect(await replayGroceryMutationQueue(family, apiRequest, owner))
      .toEqual({ replayed: 1, remaining: 1, failed: false });
    expect(await replayGroceryMutationQueue(family, apiRequest, owner))
      .toEqual({ replayed: 0, remaining: 2, failed: true });
    expect(pending().map((entry) => entry.type)).toEqual(["delete", "add"]);
  });

  it("uses the same idempotency key and payload after a lost response", async () => {
    const first = enqueueGroceryMutation(family, add, owner);
    const apiRequest = vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValue(response);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(pending()[0].attempts).toEqual(1);
    enqueueGroceryMutation(family, { type: "toggle", payload: { id: -1, completed: true } }, owner);
    // A refresh or Realtime echo may beat the retry. Preserve a different
    // shopper's identical add, and apply the pending toggle to our server row.
    const ours = { ...before, familyId: family, id: 99, createRef: groceryCreateRef(owner, family, first.clientMutationId) } as GroceryItem;
    const theirs = { ...ours, id: 100, createRef: groceryCreateRef("user-2", family, first.clientMutationId) };
    const temporary = applyQueuedGroceryMutations(family, [], owner);
    for (const snapshot of [[theirs, ours], [...temporary, theirs, ours]]) {
      expect(applyQueuedGroceryMutations(family, snapshot, owner)).toEqual([theirs, { ...ours, id: -1, completed: true }]);
    }
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(applyQueuedGroceryMutations(family, [...temporary, theirs, ours], owner)).toEqual([theirs, ours]);
    expect(apiRequest.mock.calls[0]).toEqual(apiRequest.mock.calls[1]);
    expect(apiRequest.mock.calls[1][2].clientMutationId).toBe(first.clientMutationId);
    expect(apiRequest).toHaveBeenNthCalledWith(3, "PATCH", "/api/grocery-items/99", {
      completed: true, familyId: family, expected: { completed: false, archivedAt: null },
    });
    expect(pending()).toHaveLength(0);
  });

  it("resolves delayed deletion of a temporary item after sync", async () => {
    enqueueGroceryMutation(family, add, owner);
    const apiRequest = vi.fn().mockResolvedValue(response);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    enqueueGroceryMutation(family, { type: "delete", payload: { id: -1 }, before }, owner);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest).toHaveBeenLastCalledWith("DELETE", "/api/grocery-items/99?familyId=family-1", {
      expected: { ...before, archivedAt: null },
    });
  });

  it("serializes concurrent replays and sends the add only once", async () => {
    enqueueGroceryMutation(family, add, owner);
    const apiRequest = vi.fn().mockResolvedValue(response);
    await Promise.all([
      replayGroceryMutationQueue(family, apiRequest, owner),
      replayGroceryMutationQueue(family, apiRequest, owner),
    ]);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(pending()).toEqual([]);
  });

  it("uses a user-and-family scoped Web Lock when available", async () => {
    const request = vi.fn(async (_key: string, run: () => Promise<unknown>) => run());
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      await replayGroceryMutationQueue(family, vi.fn(), owner);
      expect(request).toHaveBeenCalledWith(expect.stringContaining("user-1:family-1:"), expect.any(Function));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("folds independent pending edits into a single POST while holding the replay lock", async () => {
    vi.stubGlobal("navigator", { locks: { request: (_key: string, run: () => Promise<unknown>) => run() } });
    enqueueGroceryMutation(family, add, owner);
    enqueueGroceryMutation(family, { type: "edit", payload: {
      id: -1, updates: { name: "Halfvolle melk", quantity: null, unit: null, notes: null },
    } }, owner);
    enqueueGroceryMutation(family, { type: "toggle", payload: { id: -1, completed: true } }, owner);
    expect(pending()[0].payload).toEqual(add.payload);
    const apiRequest = vi.fn().mockResolvedValue(response);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith("POST", "/api/grocery-items", expect.objectContaining({
      name: "Halfvolle melk", completed: true,
    }));
  });

  it("cancels a queued add deleted before sync under the replay lock", async () => {
    vi.stubGlobal("navigator", { locks: { request: (_key: string, run: () => Promise<unknown>) => run() } });
    enqueueGroceryMutation(family, add, owner);
    enqueueGroceryMutation(family, { type: "delete", payload: { id: -1 } }, owner);
    const apiRequest = vi.fn();
    await replayGroceryMutationQueue(family, apiRequest, owner);
    enqueueGroceryMutation(family, { type: "toggle", payload: { id: -1, completed: true } }, owner);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest).not.toHaveBeenCalled();
    expect(pending()).toEqual([]);
  });

  it("overlays dependent changes made in another tab during POST on the confirmed ID", async () => {
    enqueueGroceryMutation(family, add, owner);
    const apiRequest = vi.fn(async () => {
      enqueueGroceryMutation(family, { type: "toggle", payload: { id: -1, completed: true } }, owner);
      enqueueGroceryMutation(family, { type: "edit", before, payload: {
        id: -1, updates: { name: "Halfvolle melk", quantity: null, unit: null, notes: null },
      } }, owner);
      return response;
    });
    await replayGroceryMutationQueue(family, apiRequest, owner);
    const confirmed = [{ id: 99, completed: false, name: "Melk" }] as GroceryItem[];
    expect(applyQueuedGroceryMutations(family, confirmed, owner)).toMatchObject([
      { id: 99, completed: true, name: "Halfvolle melk" },
    ]);
    expect(applyQueuedGroceryMutations(family, confirmed, "user-2")).toEqual(confirmed);
    await replayGroceryMutationQueue(family, vi.fn(), owner);
    expect(pending()).toEqual([]);
  });
});
