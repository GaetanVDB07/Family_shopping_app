import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useGroceryItems } from "@/hooks/use-grocery-items";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { getCachedGroceryItems, setCachedGroceryItems } from "@/lib/offline-grocery-cache";
import { enqueueGroceryMutation, getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";
import type { GroceryItem } from "@shared/schema";
import { groceryItem } from "../helpers/grocery-item";

vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn() }));

vi.mock("@/lib/queryClient", () => ({
  getActiveUserId: () => "user-1",
  apiRequest: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));

const mockedUseQuery = vi.mocked(useQuery);
const mockedApiRequest = vi.mocked(apiRequest);

const runQuery = () => (mockedUseQuery.mock.calls[0][0].queryFn as () => Promise<unknown[]>)();

describe("useGroceryItems", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
    mockedUseQuery.mockReturnValue({} as any);
  });

  it("disables the query and returns no rows without a family id", async () => {
    renderHook(() => useGroceryItems(null));

    expect(mockedUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["/api/grocery-items", null],
        enabled: false,
      }),
    );
    expect(Array.from(await runQuery())).toEqual([]);
  });

  it("renders persisted items immediately and revalidates them in the background", () => {
    const cached = [groceryItem({ name: "Snelle melk", createRef: "user-1:sent" })];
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

    expect(Array.from(await runQuery())).toEqual(items);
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

    expect(Array.from(await runQuery())).toEqual([
      groceryItem({ id: 1, name: "Melk", completed: true }),
    ]);
    expect(getCachedGroceryItems("family-1", "user-1")).toEqual(items);
  });

  it("does not expose cached items after an authorization failure", async () => {
    const cached = [groceryItem({ name: "Privé melk" })];
    setCachedGroceryItems("family-1", cached, "user-1");
    mockedApiRequest.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));

    renderHook(() => useGroceryItems("family-1"));

    await expect(runQuery()).rejects.toThrow("Unauthorized");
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
    await expect(runQuery()).rejects.toThrow("Forbidden");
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

    const result = await runQuery();

    expect(result).toHaveProperty("isOfflineData", true);
    expect(Array.from(result)).toEqual([
      groceryItem({ id: 1, name: "Melk", completed: true }),
      expect.objectContaining({
        id: -123,
        name: "Offline brood",
        completed: false,
      }),
    ]);
  });
});
