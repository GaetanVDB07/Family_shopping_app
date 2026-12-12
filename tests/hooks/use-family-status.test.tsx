import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFamilyStatus } from "@/hooks/use-family-status";
import { readFamilySnapshot, saveFamilySnapshot } from "@/lib/family-snapshot";
import { enqueueGroceryMutation, getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";
import type { UserFamilyMembership } from "@shared/schema";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useQuery: vi.fn(),
  useQueryClient: vi.fn(),
  seedBootstrapGroceryItems: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: mocks.useAuth }));
vi.mock("@/lib/bootstrap-cache", () => ({
  seedBootstrapGroceryItems: mocks.seedBootstrapGroceryItems,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.useQuery,
  useQueryClient: mocks.useQueryClient,
}));

function queryResult(overrides: Record<string, unknown> = {}) {
  return {
    data: undefined,
    isLoading: false,
    isSuccess: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  };
}

describe("useFamilyStatus readiness", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.useAuth.mockReturnValue({
      user: { id: "user-1" },
      session: { access_token: "token" },
    });
    mocks.useQueryClient.mockReturnValue({ setQueryData: vi.fn(), getQueryData: vi.fn() });
    mocks.useQuery.mockReturnValue(queryResult());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const member: UserFamilyMembership = {
    familyId: "family-1", familyName: "Thuis", familyCode: "123456", role: "admin",
    joinedAt: "", memberCount: 2, id: "family-1", name: "Thuis", code: "123456",
    createdAt: "", createdBy: "user-1",
  };

  it("isolates offline membership by account, strips invitations and expires in a day", () => {
    vi.useFakeTimers();
    saveFamilySnapshot("user-1", [member]);
    expect(readFamilySnapshot("user-2")).toEqual([]);
    expect(readFamilySnapshot("user-1")[0]).toMatchObject({
      familyName: "Thuis", role: "member", code: "", familyCode: "",
    });
    expect(localStorage.getItem("family-snapshot:v1:user-1")).not.toContain("123456");
    vi.advanceTimersByTime(86_400_000);
    expect(readFamilySnapshot("user-1")).toEqual([]);
  });

  it("loads a saved picker without network, then revalidates membership without another list payload", async () => {
    saveFamilySnapshot("user-1", [member]);
    const request = vi.fn().mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ ok: true, json: async () => [] });
    vi.stubGlobal("fetch", request);
    const client = { getQueryData: vi.fn(), removeQueries: vi.fn() };
    mocks.useQueryClient.mockReturnValue(client);
    renderHook(() => useFamilyStatus());
    const { queryFn, networkMode } = mocks.useQuery.mock.calls[0][0];
    expect(networkMode).toBe("always");
    const signal = new AbortController().signal;
    const saved = await queryFn({ signal });
    expect(saved.offline).toBe(true);
    client.getQueryData.mockReturnValue(saved);
    expect((await queryFn({ signal })).families).toEqual([]);
    expect(request.mock.calls[1][0]).toBe("/api/user/families");
    expect(client.removeQueries).toHaveBeenCalledWith({ queryKey: ["/api/grocery-items", "family-1"] });
    expect(readFamilySnapshot("user-1")).toEqual([]);
    expect(mocks.seedBootstrapGroceryItems).not.toHaveBeenCalled();
  });

  it("keeps family data pending while an authenticated user is waiting for a session", () => {
    mocks.useAuth.mockReturnValue({ user: { id: "user-1" }, session: null });

    const { result } = renderHook(() => useFamilyStatus());

    expect(result.current.familiesLoading).toBe(true);
    expect(result.current.familyDataReady).toBe(false);
    expect(result.current.hasFamilies).toBe(false);
  });

  it("purges revoked queues after signout cleared membership, only after a valid membership response", async () => {
    const toggle = { type: "toggle", payload: { id: 1, completed: true } } as const;
    enqueueGroceryMutation("revoked", toggle, "user-1");
    enqueueGroceryMutation("revoked", toggle, "user-2");
    enqueueGroceryMutation("family-1", toggle, "user-1");
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ families: [{}] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ families: [member] }) }));
    mocks.useQueryClient.mockReturnValue({ getQueryData: vi.fn(), removeQueries: vi.fn() });
    renderHook(() => useFamilyStatus());
    const { queryFn } = mocks.useQuery.mock.calls[0][0];
    const signal = new AbortController().signal;
    await expect(queryFn({ signal })).rejects.toThrow("Ongeldige familiegegevens");
    expect(getQueuedGroceryMutations("revoked", "user-1")).toHaveLength(1);
    await queryFn({ signal });
    expect(getQueuedGroceryMutations("revoked", "user-1")).toEqual([]);
    expect(getQueuedGroceryMutations("revoked", "user-2")).toHaveLength(1);
    expect(getQueuedGroceryMutations("family-1", "user-1")).toHaveLength(1);
  });

  it("distinguishes a successful empty family list from data that is not ready", () => {
    mocks.useQuery.mockReturnValue(queryResult({
      data: { families: [], primaryFamilyId: null, groceryItems: [] },
      isSuccess: true,
    }));

    const { result } = renderHook(() => useFamilyStatus());

    expect(result.current.familiesLoading).toBe(false);
    expect(result.current.familyDataReady).toBe(true);
    expect(result.current.familyError).toBeNull();
    expect(result.current.hasFamilies).toBe(false);
  });

  it("does not treat a family request error as an empty family list", () => {
    mocks.useQuery.mockReturnValue(
      queryResult({ error: new Error("Families konden niet worden opgehaald") }),
    );

    const { result } = renderHook(() => useFamilyStatus());

    expect(result.current.familyDataReady).toBe(false);
    expect(result.current.familyError).toBe("Families konden niet worden opgehaald");
  });

  it("rejects an unauthorized family response instead of returning an empty list", async () => {
    let queryOptions: { queryFn: (context: { signal: AbortSignal }) => Promise<unknown> } | undefined;
    mocks.useQuery.mockImplementation((options) => {
      queryOptions = options;
      return queryResult();
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));

    renderHook(() => useFamilyStatus());

    await expect(queryOptions?.queryFn({ signal: new AbortController().signal })).rejects.toThrow(
      "Je sessie kon niet worden gecontroleerd",
    );
  });

  it("loads bootstrap data and seeds the primary grocery-list query", async () => {
    let queryOptions: { queryFn: (context: { signal: AbortSignal }) => Promise<unknown> } | undefined;
    mocks.useQuery.mockImplementation((options) => {
      queryOptions = options;
      return queryResult();
    });
    const bootstrapData = {
      families: [{ familyId: "family-1" }],
      primaryFamilyId: "family-1",
      groceryItems: [{ id: 1, name: "Melk" }],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue(bootstrapData),
    }));

    renderHook(() => useFamilyStatus());
    await expect(queryOptions?.queryFn({ signal: new AbortController().signal })).resolves.toMatchObject(bootstrapData);

    expect(fetch).toHaveBeenCalledWith(
      "/api/bootstrap",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer token" }),
      }),
    );
    expect(mocks.seedBootstrapGroceryItems).toHaveBeenCalledWith(
      expect.anything(),
      "family-1",
      bootstrapData.groceryItems,
      "user-1",
    );
  });
});
