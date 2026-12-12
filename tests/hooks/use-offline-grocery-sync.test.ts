import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroceryItem } from "@shared/schema";
import { useOfflineGrocerySync } from "@/hooks/use-offline-grocery-sync";
import { getQueuedGroceryMutations, enqueueGroceryMutation } from "@/lib/offline-grocery-queue";

const setQueryData = vi.fn();
const mockCacheItems: GroceryItem[] = [];

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query",
  );
  return {
    ...actual,
    useQueryClient: () => ({
      setQueryData,
    }),
  };
});

const apiRequest = vi.fn();
let activeUserId = "user-1";

vi.mock("@/lib/queryClient", () => ({
  getActiveUserId: () => activeUserId,
  apiRequest: (...args: unknown[]) => apiRequest(...args),
}));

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

describe("useOfflineGrocerySync", () => {
  beforeEach(() => {
    localStorage.clear();
    mockCacheItems.length = 0;
    setQueryData.mockImplementation((queryKey, updater) => {
      const next = typeof updater === "function" ? updater(mockCacheItems) : updater;
      mockCacheItems.splice(0, mockCacheItems.length, ...(next ?? []));
      (mockCacheItems as typeof mockCacheItems & { isOfflineData?: boolean }).isOfflineData = next?.isOfflineData;
    });
    activeUserId = "user-1";
    apiRequest.mockReset();
  });

  it("queues an offline add and updates the grocery cache", () => {
    const { result } = renderHook(() =>
      useOfflineGrocerySync({
        familyId: "family-1",
        isOnline: false,
        isOfflineData: false,
        refetch: vi.fn(),
        userId: "user-1",
        userLabel: "Tester",
      }),
    );

    act(() => {
      expect(result.current.queueAddItem("Offline melk", { quantity: "2" })).toBe(true);
    });

    expect(Array.from(mockCacheItems)).toEqual([
      expect.objectContaining({ name: "Offline melk", quantity: "2", addedBy: "Tester" }),
    ]);
    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([
      expect.objectContaining({ type: "add", payload: expect.objectContaining({ name: "Offline melk" }) }),
    ]);
  });

  it("updates a queued temporary add when toggled offline", () => {
    const { result } = renderHook(() =>
      useOfflineGrocerySync({
        familyId: "family-1",
        isOnline: false,
        isOfflineData: false,
        refetch: vi.fn(),
        userId: "user-1",
        userLabel: "Tester",
      }),
    );

    act(() => {
      result.current.queueAddItem("Offline melk");
    });
    const tempItem = mockCacheItems[0];

    act(() => {
      expect(result.current.queueToggleItem(tempItem)).toBe(true);
    });

    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([
      expect.objectContaining({
        type: "add",
        payload: expect.objectContaining({ tempId: tempItem.id, completed: true }),
      }),
    ]);
  });

  it("queues when cached data is visible even if navigator reports online", () => {
    Object.assign(mockCacheItems, { isOfflineData: true });
    const { result } = renderHook(() =>
      useOfflineGrocerySync({
        familyId: "family-1",
        isOnline: true,
        isOfflineData: true,
        refetch: vi.fn(),
        userId: "user-1",
        userLabel: "Tester",
      }),
    );

    act(() => {
      expect(result.current.queueAddItem("Cached mode melk")).toBe(true);
    });

    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([
      expect.objectContaining({
        type: "add",
        payload: expect.objectContaining({ name: "Cached mode melk" }),
      }),
    ]);
    expect((mockCacheItems as typeof mockCacheItems & { isOfflineData?: boolean }).isOfflineData).toBe(true);
  });

  it("clears syncing state and refetches after replay completes", async () => {
    apiRequest.mockResolvedValue({ json: vi.fn().mockResolvedValue({ id: 12 }) });
    const refetch = vi.fn();
    enqueueGroceryMutation("family-1", { type: "toggle", payload: { id: 7, completed: true } }, "user-1");

    const { result } = renderHook(() =>
      useOfflineGrocerySync({
        familyId: "family-1",
        isOnline: true,
        isOfflineData: false,
        refetch,
        userId: "user-1",
        userLabel: "Tester",
      }),
    );

    await waitFor(() => {
      expect(result.current.isSyncingQueuedChanges).toBe(false);
      expect(result.current.queuedMutationCount).toBe(0);
      expect(refetch).toHaveBeenCalled();
    });
  });

  it("waits for membership revalidation and stops replay when the session changes", async () => {
    const refetch = vi.fn();
    for (const id of [1, 2]) {
      enqueueGroceryMutation("family-1", { type: "toggle", payload: { id, completed: true } }, "user-1");
    }
    apiRequest.mockImplementationOnce(async () => { activeUserId = "user-2"; });
    const { rerender } = renderHook(({ canReplay }) => useOfflineGrocerySync({
      familyId: "family-1",
      isOnline: true,
      isOfflineData: false,
      refetch,
      canReplay,
      userId: "user-1",
      userLabel: "Tester",
    }), { initialProps: { canReplay: false } });

    expect(apiRequest).not.toHaveBeenCalled();
    rerender({ canReplay: true });
    await waitFor(() => expect(getQueuedGroceryMutations("family-1", "user-1")).toHaveLength(1));
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(refetch).not.toHaveBeenCalled();
    expect(getQueuedGroceryMutations("family-1", "user-2")).toEqual([]);
  });

  it("retries a transient failure only when explicitly requested", async () => {
    const refetch = vi.fn();
    enqueueGroceryMutation("family-1", { type: "toggle", payload: { id: 7, completed: true } }, "user-1");
    apiRequest.mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValueOnce({});
    const { result } = renderHook(() => useOfflineGrocerySync({
      familyId: "family-1",
      isOnline: true,
      isOfflineData: false,
      refetch,
      userId: "user-1",
      userLabel: "Tester",
    }));

    await waitFor(() => expect(result.current.syncFailed).toBe(true));
    expect(apiRequest).toHaveBeenCalledTimes(1);
    act(() => result.current.retrySync());
    await waitFor(() => expect(result.current.queuedMutationCount).toBe(0));
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(result.current.syncFailed).toBe(false);
  });
});
