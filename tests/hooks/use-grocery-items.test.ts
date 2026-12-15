import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useGroceryItems } from "@/hooks/use-grocery-items";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { getCachedGroceryItems, setCachedGroceryItems } from "@/lib/offline-grocery-cache";
import { enqueueGroceryMutation, getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";
import type { GroceryItem } from "@shared/schema";

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query",
  );
  return {
    ...actual,
    useQuery: vi.fn(),
  };
});

vi.mock("@/lib/queryClient", () => ({
  getActiveUserId: () => "user-1",
  apiRequest: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));

const mockedUseQuery = vi.mocked(useQuery);
const mockedApiRequest = vi.mocked(apiRequest);

function groceryItem(overrides: Partial<GroceryItem> = {}): GroceryItem {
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

describe("useGroceryItems", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    mockedUseQuery.mockReturnValue({
      data: { items: [], isOfflineData: false },
      isLoading: false,
      refetch: vi.fn(),
    } as any);
  });

  it("calls useQuery with the grocery items endpoint and family id", () => {
    renderHook(() => useGroceryItems("family-1"));

    expect(mockedUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["/api/grocery-items", "family-1"],
        enabled: true,
      }),
    );
  });

  it("disables the query when no family id is provided", () => {
    renderHook(() => useGroceryItems(null));

    expect(mockedUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["/api/grocery-items", null],
        enabled: false,
      }),
    );
  });

  it("uses the global query client refetch defaults", () => {
    renderHook(() => useGroceryItems("family-1"));

    expect(mockedUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["/api/grocery-items", "family-1"],
        enabled: true,
      }),
    );
    expect(mockedUseQuery.mock.calls[0][0]).not.toHaveProperty(
      "refetchOnWindowFocus",
      "always",
    );
  });

  it("returns an empty array when the family id is missing", async () => {
    renderHook(() => useGroceryItems(null));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;
    const result = await queryFn();

    expect(Array.from(result as unknown[])).toEqual([]);
  });

  it("returns the grocery items array from query data", () => {
    mockedUseQuery.mockReturnValue({
      data: [groceryItem()],
      isLoading: false,
      refetch: vi.fn(),
    } as any);

    const { result } = renderHook(() => useGroceryItems("family-1"));

    expect(result.current.data).toEqual([groceryItem()]);
    expect(result.current.isOfflineData).toBe(false);
  });

  it("renders persisted items immediately and revalidates them in the background", () => {
    const cached = [groceryItem({ name: "Snelle melk" })];
    setCachedGroceryItems("family-1", cached, "user-1");

    renderHook(() => useGroceryItems("family-1"));

    const options = mockedUseQuery.mock.calls[0][0];
    const initialData = options.initialData as () => GroceryItem[];

    expect(Array.from(initialData())).toEqual(cached);
    expect(options.initialDataUpdatedAt).toBe(0);
    expect(options.staleTime).toBe(60_000);
  });

  it("caches successful network responses per family", async () => {
    const items = [groceryItem({ name: "Brood" })];
    mockedApiRequest.mockResolvedValue({
      json: vi.fn().mockResolvedValue(items),
    } as any);

    renderHook(() => useGroceryItems("family-1"));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;
    const result = await queryFn();

    expect(Array.from(result as unknown[])).toEqual(items);
    expect(getCachedGroceryItems("family-1", "user-1")).toEqual(items);
  });

  it("keeps queued offline changes visible after a successful fetch", async () => {
    const items = [groceryItem({ id: 1, name: "Melk", completed: false })];
    mockedApiRequest.mockResolvedValue({
      json: vi.fn().mockResolvedValue(items),
    } as any);
    enqueueGroceryMutation("family-1", {
      type: "toggle",
      payload: { id: 1, completed: true },
    }, "user-1");

    renderHook(() => useGroceryItems("family-1"));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;
    const result = await queryFn();

    expect(Array.from(result as unknown[])).toEqual([
      groceryItem({ id: 1, name: "Melk", completed: true }),
    ]);
    expect(getCachedGroceryItems("family-1", "user-1")).toEqual(items);
  });

  it("returns cached items when the network request fails", async () => {
    const cached = [groceryItem({ name: "Appels" })];
    setCachedGroceryItems("family-1", cached, "user-1");
    mockedApiRequest.mockRejectedValue(new Error("offline"));

    renderHook(() => useGroceryItems("family-1"));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;
    const result = await queryFn();

    expect(Array.from(result as unknown[])).toEqual(cached);
  });

  it("does not expose cached items after an authorization failure", async () => {
    const cached = [groceryItem({ name: "Privé melk" })];
    setCachedGroceryItems("family-1", cached, "user-1");
    mockedApiRequest.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    renderHook(() => useGroceryItems("family-1"));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;

    await expect(queryFn()).rejects.toThrow("Unauthorized");
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
  });

  it("discards a denied family's queue and masks the query's stale in-memory data", async () => {
    const error = Object.assign(new Error("Forbidden"), { status: 403 });
    const cached = [groceryItem()];
    setCachedGroceryItems("family-1", cached, "user-1");
    enqueueGroceryMutation("family-1", { type: "delete", payload: { id: 1 } }, "user-1");
    mockedApiRequest.mockRejectedValue(error);
    mockedUseQuery.mockReturnValue({ data: cached, isError: true, error } as any);

    const { result } = renderHook(() => useGroceryItems("family-1"));
    expect(result.current).toMatchObject({ isAccessDenied: true, hasData: false, data: [] });
    const read = mockedUseQuery.mock.calls[0][0].queryFn as () => Promise<unknown>;
    await expect(read()).rejects.toThrow("Forbidden");
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([]);
  });

  it("ignores late responses after the owning query was cancelled", async () => {
    const controller = new AbortController();
    mockedApiRequest.mockResolvedValue({
      json: async () => {
        controller.abort();
        return [groceryItem()];
      },
    } as any);
    renderHook(() => useGroceryItems("family-1"));
    const read = mockedUseQuery.mock.calls[0][0].queryFn as (arg: { signal: AbortSignal }) => Promise<unknown>;
    await expect(read({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(getCachedGroceryItems("family-1", "user-1")).toBeNull();
  });

  it("applies queued offline changes to cached items after an offline reload", async () => {
    const cached = [groceryItem({ id: 1, name: "Melk", completed: false })];
    setCachedGroceryItems("family-1", cached, "user-1");
    enqueueGroceryMutation("family-1", {
      type: "add",
      payload: {
        tempId: -123,
        name: "Offline brood",
        quantity: null,
        unit: null,
        notes: null,
        addedBy: "user-1",
        completed: false,
      },
    }, "user-1");
    enqueueGroceryMutation("family-1", {
      type: "toggle",
      payload: { id: 1, completed: true },
    }, "user-1");
    mockedApiRequest.mockRejectedValue(new Error("offline"));

    renderHook(() => useGroceryItems("family-1"));

    const queryFn = mockedUseQuery.mock.calls[0][0]
      .queryFn as () => Promise<unknown>;
    const result = await queryFn();

    expect(Array.from(result as unknown[])).toEqual([
      groceryItem({ id: 1, name: "Melk", completed: true }),
      expect.objectContaining({
        id: -123,
        name: "Offline brood",
        completed: false,
      }),
    ]);
  });
});
