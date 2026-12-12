import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueGroceryMutation,
  getQueuedGroceryMutations,
  replayGroceryMutationQueue,
  removeQueuedAddMutation,
  updateQueuedAddMutation,
} from "@/lib/offline-grocery-queue";

const family = "family-1";
const owner = "user-1";
const add = {
  type: "add",
  payload: { tempId: -1, name: "Melk", addedBy: owner, completed: false },
} as const;
const toggle = { type: "toggle", payload: { id: 12, completed: true } } as const;
const remove = { type: "delete", payload: { id: 13 } } as const;
const pending = () => getQueuedGroceryMutations(family, owner);
const response = { json: async () => ({ id: 99 }) };

describe("offline grocery queue", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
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
    expect(apiRequest).toHaveBeenCalledWith("DELETE", "/api/grocery-items/13?familyId=family-1");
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
      completed: true, familyId: family,
    });
    expect(pending()).toEqual([]);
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
    expect(updateQueuedAddMutation(family, -1, { completed: true }, owner)).toBe(false);
    enqueueGroceryMutation(family, { type: "toggle", payload: { id: -1, completed: true } }, owner);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest.mock.calls[0]).toEqual(apiRequest.mock.calls[1]);
    expect(apiRequest.mock.calls[1][2].clientMutationId).toBe(first.clientMutationId);
    expect(apiRequest).toHaveBeenNthCalledWith(3, "PATCH", "/api/grocery-items/99", {
      completed: true, familyId: family,
    });
    expect(pending()).toHaveLength(0);
  });

  it("resolves delayed deletion of a temporary item after sync", async () => {
    enqueueGroceryMutation(family, add, owner);
    const apiRequest = vi.fn().mockResolvedValue(response);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    enqueueGroceryMutation(family, { type: "delete", payload: { id: -1 } }, owner);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest).toHaveBeenLastCalledWith("DELETE", "/api/grocery-items/99?familyId=family-1");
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

  it("edits a pending add and submits it completed in one request", async () => {
    enqueueGroceryMutation(family, add, owner);
    expect(updateQueuedAddMutation(family, -1, { name: "Halfvolle melk", completed: true }, owner)).toBe(true);
    const apiRequest = vi.fn().mockResolvedValue(response);
    await replayGroceryMutationQueue(family, apiRequest, owner);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith("POST", "/api/grocery-items", expect.objectContaining({
      name: "Halfvolle melk", completed: true,
    }));
  });

  it("removes a queued add when deleted before sync", () => {
    enqueueGroceryMutation(family, add, owner);
    expect(removeQueuedAddMutation(family, -1, "user-2")).toBe(false);
    expect(removeQueuedAddMutation(family, -1, owner)).toBe(true);
    expect(pending()).toEqual([]);
  });
});
