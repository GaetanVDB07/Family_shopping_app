import { webcrypto } from "node:crypto";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FamiliesOverview from "@/pages/families-overview";
import GroceryList from "@/pages/grocery-list";
import { setAuthTokenGetter } from "@/lib/queryClient";
import { getCachedGroceryItems, setCachedGroceryItems } from "@/lib/offline-grocery-cache";
import { enqueueGroceryMutation, getQueuedGroceryMutations, groceryValues } from "@/lib/offline-grocery-queue";
import type { GroceryItem } from "@shared/schema";
import type { useWebSocket } from "@/hooks/use-websocket";
import { defaultShopping } from "@/lib/shopping-lists";
import * as snapshot from "@shared/snapshot-etag";

const families = [
  { id: "a", name: "Familie A", familyId: "a", familyName: "Familie A", role: "admin" },
  { id: "b", name: "Familie B", familyId: "b", familyName: "Familie B", role: "member" },
];
vi.mock("@/lib/realtime", () => ({ default: {} }));
let socket: Parameters<typeof useWebSocket>[0];
let offlineMembership = false;
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "shopper" } }) }));
vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({ allFamilies: families, familiesLoading: false, isOfflineMembership: offlineMembership }),
}));
vi.mock("@/hooks/use-websocket", () => ({
  useWebSocket: (handlers: typeof socket) => { socket = handlers; },
}));

const item: GroceryItem = {
  id: 1, familyId: "a", name: "Melk", completed: true, addedBy: "Lisa", addedByName: "Lisa",
  sortOrder: 0, addedAt: new Date(), createdAt: new Date(), completedAt: new Date(),
  archivedAt: null, quantity: null, unit: null, notes: null,
};
const key = ["/api/grocery-items", "a"];
const authorId = "22222222-2222-2222-2222-222222222222";
const pending = { ...item, id: 2, name: "Appels", completed: false, completedAt: null, priceCents: 250 };
const historyUrl = "/api/grocery-items/a/history";
const shoppingUrl = "/api/shopping/a";
let client: QueryClient;

function mountList(path = "/grocery-list/a") {
  const route = memoryLocation({ path, record: true });
  const result = render(
    <QueryClientProvider client={client}>
      <Router hook={route.hook}>
        <Route path="/families"><FamiliesOverview /></Route>
        <Route path="/grocery-list/:familyId">{({ familyId }) => <GroceryList key={familyId} />}</Route>
      </Router>
    </QueryClientProvider>,
  );
  return { ...result, route };
}

function mockHistory() {
  const history = vi.fn(() => Response.json([{ ...item, id: 2, name: "Appels" }]));
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/grocery-items/a/history" ? history() : Response.json([]));
  return history;
}

function useRealtimeTimers() {
  // A real Web Crypto digest can outlast the fake clock. Test revalidation separately with real timers.
  vi.spyOn(snapshot, "snapshotETag").mockResolvedValue('W/"test"');
  vi.useFakeTimers();
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function observeListRequests(onPost?: () => void) {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url}`);
    if (init.method === "POST") {
      onPost?.();
      return Response.json({ ...pending, priceCents: JSON.parse(String(init.body)).priceCents ?? null });
    }
    return Response.json(url === shoppingUrl ? defaultShopping : [item]);
  });
  setCachedGroceryItems("a", [item], "shopper");
  client.setQueryData([...key, "history"], [item]);
  mountList();
  // Focus enables the real history query while both reads are still fresh.
  await userEvent.click(screen.getByPlaceholderText("Voeg een item toe..."));
  return requests;
}

describe("Grocery list with real React Query hooks", () => {
  beforeEach(() => {
    offlineMembership = false;
    localStorage.clear();
    localStorage.setItem("currentFamilyId:shopper", "a");
    setAuthTokenGetter(() => "local", "shopper");
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const { familyId } of families) {
      client.setQueryData(["/api/shopping", familyId], defaultShopping);
      client.setQueryData(["/api/grocery-items", familyId], [{ ...item, familyId }]);
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    setAuthTokenGetter(() => null);
    client.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("only prefetches groceries from the overview when items include author names", async () => {
    client.removeQueries({ queryKey: key });
    const fetch = vi.fn(async (url: string) => Response.json(url === "/api/grocery-items/a"
      ? [{ ...item, addedBy: authorId }]
      : { members: [] }));
    vi.stubGlobal("fetch", fetch);
    mountList("/families");
    const open = screen.getAllByRole("button", { name: "Boodschappenlijst" })[0];
    await userEvent.hover(open);
    await waitFor(() => expect(client.getQueryData(key)).toBeDefined());
    await userEvent.click(open);
    expect(await screen.findByText(/door Lisa/)).toBeVisible();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/grocery-items/a"]);
  });

  it("skips member names on direct open until a Realtime row has an unresolved UUID", async () => {
    client.setQueryData(key, [{ ...item, addedByName: null }]);
    const fetch = vi.fn(async () => Response.json({ members: [{ userId: authorId, userName: "Sam" }] }));
    vi.stubGlobal("fetch", fetch);
    mountList();
    expect(screen.getByText(/door Lisa/)).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();

    act(() => socket.onItemAdded({ ...item, id: 2, name: "Appels", addedBy: authorId, addedByName: "  " }));
    expect(await screen.findByText(/door Sam/)).toBeVisible();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/family/a/member-names", expect.objectContaining({ method: "GET" }));
  });

  it("resolves legacy UUIDs with one member names request", async () => {
    client.setQueryData(key, [{ ...item, addedBy: authorId, addedByName: null }]);
    const fetch = vi.fn(async () => Response.json({ members: [{ userId: authorId, userName: "Sam" }] }));
    vi.stubGlobal("fetch", fetch);
    mountList();
    expect(await screen.findByText(/door Sam/)).toBeVisible();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/family/a/member-names", expect.objectContaining({ method: "GET" }));
  });

  it("does not request member names for a UUID with offline membership", () => {
    offlineMembership = true;
    client.setQueryData(key, [{ ...item, addedBy: authorId, addedByName: null }]);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    mountList();
    expect(screen.getByText("Melk")).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not feed derived names back into the query while idle", async () => {
    client.setQueryData(key, [{ ...item, addedBy: authorId, addedByName: null }]);
    client.setQueryData(["/api/family", "a", "member-names"], {
      members: [{ userName: "Lisa", userId: authorId }],
    });
    const writes = vi.spyOn(client, "setQueryData");
    mountList();
    expect(screen.getByText(/door Lisa/)).toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    expect(writes).not.toHaveBeenCalled();
  });

  it.each(["Budget", "Prijzen"])("skips grocery history with an idle input when opening %s", async (tool) => {
    const user = userEvent.setup();
    const history = mockHistory();
    mountList();
    expect(screen.getByPlaceholderText("Voeg een item toe...")).not.toHaveFocus();
    expect(history).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Menu openen" }));
    await user.click(screen.getByRole("menuitem", { name: tool }));
    await screen.findByRole("dialog", {}, { timeout: 5000 });
    expect(history).not.toHaveBeenCalled();
  });

  it("defers a history refresh after closing Tips until Scan opens", async () => {
    const user = userEvent.setup();
    const history = mockHistory();
    mountList();
    await user.click(screen.getByRole("button", { name: "Menu openen" }));
    await user.click(screen.getByRole("menuitem", { name: "Tips" }));
    await screen.findByRole("dialog", { name: "Suggesties" }, { timeout: 5000 });
    expect(history).toHaveBeenCalledOnce();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => socket.onItemUpdated({ ...item, name: "Halfvolle melk" }));
    await screen.findByText("Halfvolle melk");
    expect(history).toHaveBeenCalledOnce();
    expect(client.getQueryState([...key, "history"])?.isInvalidated).toBe(true);

    await user.click(screen.getByRole("button", { name: "Scan" }));
    await screen.findByRole("dialog", { name: "Barcode scannen" });
    expect(history).toHaveBeenCalledTimes(2);
  });

  it("keeps history disabled when scanning offline", async () => {
    offlineMembership = true;
    const history = mockHistory();
    mountList();
    await userEvent.click(screen.getByRole("button", { name: "Scan" }));
    await screen.findByRole("dialog", { name: "Barcode scannen" }, { timeout: 5000 });
    expect(history).not.toHaveBeenCalled();
  });

  it("loads history suggestions on desktop autofocus and keeps them active for a blurred draft", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const user = userEvent.setup();
    const history = mockHistory();
    mountList();
    const input = screen.getByPlaceholderText("Voeg een item toe...");
    expect(input).toHaveFocus();
    await screen.findByRole("button", { name: "Appels" });
    expect(history).toHaveBeenCalledOnce();
    await user.type(input, "App");
    await user.tab();
    expect(input).not.toHaveFocus();
    await act(async () => { await client.invalidateQueries({ queryKey: [...key, "history"] }); });
    expect(history).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Appels" })).toBeVisible();
  });

  it("revalidates both live queries and stops using the old validator after a local change", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const tags = new Map<string, string>();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const tag = new Headers(init.headers).get("If-None-Match");
      if (!tag) throw new Error("Missing validator");
      if (tags.has(url) && tags.get(url) !== tag) return Response.json([pending]);
      tags.set(url, tag);
      return new Response(null, { status: 304, headers: { ETag: tag } });
    });
    mountList();
    const shoppingKey = ["/api/shopping", "a"];
    await act(async () => {
      await client.invalidateQueries({ queryKey: shoppingKey });
      await client.invalidateQueries({ queryKey: key });
    });
    expect(tags.has(shoppingUrl)).toBe(true);
    expect(tags.has("/api/grocery-items/a")).toBe(true);
    expect(client.getQueryState(shoppingKey)?.status).toBe("success");
    expect(getCachedGroceryItems("a", "shopper")).toEqual([item]);
    await act(async () => {
      client.setQueryData(key, [{ ...item, name: "Melk lokaal" }]);
      await client.invalidateQueries({ queryKey: key });
    });
    expect(await screen.findByText("Appels")).toBeInTheDocument();
  });

  it("requests a fresh list if a proxy strips the ETag from a 304", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const conditional: boolean[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      conditional.push(new Headers(init.headers).has("If-None-Match"));
      return conditional.length === 1 ? new Response(null, { status: 304 }) : Response.json([pending]);
    });
    mountList();
    await act(async () => { await client.invalidateQueries({ queryKey: key }); });
    expect(conditional).toEqual([true, false]);
    expect(await screen.findByText("Appels")).toBeInTheDocument();
  });

  it("drops cached list names and spending on a confirmed shopping access denial", async () => {
    const shoppingKey = ["/api/shopping", "a"];
    client.setQueryData(shoppingKey, { ...defaultShopping, lists: [{ id: "store", name: "Markt" }] });
    const denied = vi.fn().mockResolvedValue(new Response("", { status: 403 }));
    vi.stubGlobal("fetch", denied);
    mountList();
    await waitFor(() => expect(localStorage.getItem("shopping-lists:shopper:a")).toContain("Markt"));
    await act(async () => { await client.invalidateQueries({ queryKey: shoppingKey }); });
    expect(await screen.findByRole("alert")).toHaveTextContent("geen toegang");
    expect(localStorage.getItem("shopping-lists:shopper:a")).toBeNull();
    expect(screen.queryByText("Melk")).not.toBeInTheDocument();
  });

  it("removes archives, restores absent rows and ignores other families in memory and on disk", async () => {
    setCachedGroceryItems("a", [item], "shopper");
    mountList();
    act(() => {
      socket.onItemUpdated({ ...item, archivedAt: new Date() });
      socket.onItemUpdated({ ...item, id: 2, name: "Appels", completed: false });
      socket.onItemAdded({ ...item, id: 3, familyId: "b" });
    });
    expect(await screen.findByText("Appels")).toBeInTheDocument();
    expect(screen.queryByText("Melk")).not.toBeInTheDocument();
    expect(client.getQueryData<GroceryItem[]>(key)?.map(row => row.id)).toEqual([2]);
    expect(getCachedGroceryItems("a", "shopper")?.map(row => row.id)).toEqual([2]);
  });

  it("skips history and shopping reads for a priced add and its batched Realtime echo", async () => {
    const requests = await observeListRequests();
    await userEvent.keyboard("Appels");
    await userEvent.click(screen.getByText("Meer details"));
    await userEvent.type(screen.getByLabelText("Totaalprijs in euro"), "2,50{Enter}");
    await screen.findByText("Appels");
    expect(getCachedGroceryItems("a", "shopper")?.[1]).toMatchObject({ id: 2, priceCents: 250 });
    await userEvent.click(screen.getByPlaceholderText("Voeg een item toe..."));
    useRealtimeTimers();
    act(() => {
      socket.onItemAdded(pending);
      socket.onItemAdded({ ...pending, id: 3, name: "Peren", priceCents: null });
    });
    await advance(1_000);
    expect(screen.getByText("Peren")).toBeVisible();
    expect(client.getQueryData<GroceryItem[]>(key)?.map(row => row.id)).toEqual([1, 2, 3]);
    expect(getCachedGroceryItems("a", "shopper")?.map(row => row.id)).toEqual([1, 2, 3]);
    expect(requests).toEqual(["POST /api/grocery-items"]);
  });

  it.each([
    ["completed insert", () => socket.onItemAdded({ ...pending, completed: true })],
    ["archived insert", () => socket.onItemAdded({ ...pending, archivedAt: new Date() })],
    ["reactivation absent from the active cache", () => socket.onItemUpdated(pending)],
    ["mixed pending batch", () => {
      socket.onItemUpdated(pending);
      socket.onItemAdded({ ...pending, id: 3, name: "Peren" });
    }],
  ] as const)("refreshes history and shopping for a priced %s", async (_, deliver) => {
    const requests = await observeListRequests();
    useRealtimeTimers();
    act(deliver);
    await advance(1_000);
    expect(requests).toEqual([`GET ${historyUrl}`, `GET ${shoppingUrl}`]);
  });

  it("refreshes both queries when an add response flushes a buffered pending update", async () => {
    const requests = await observeListRequests(() => socket.onItemUpdated({ ...item, completed: false, priceCents: 150 }));
    await userEvent.keyboard("Appels{Enter}");
    await screen.findByText("Appels");
    expect(requests).toEqual(["POST /api/grocery-items", `GET ${historyUrl}`, `GET ${shoppingUrl}`]);
  });

  it("refreshes both views and keeps session cancellation without AbortSignal.any", async () => {
    const requests = await observeListRequests();
    const signals: AbortSignal[] = [];
    vi.stubGlobal("AbortSignal", { any: undefined });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push(url);
      signals.push(init.signal!);
      return Response.json(url === shoppingUrl ? defaultShopping : [item]);
    });
    useRealtimeTimers();
    act(() => socket.onItemUpdated({ ...item, priceCents: 250 }));
    await advance(1_000);
    expect(requests).toEqual([historyUrl, shoppingUrl]);
    expect(signals.every(signal => !signal.aborted)).toBe(true);
    setAuthTokenGetter(() => null);
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it("applies each Realtime batch but reads history and spending once per burst", async () => {
    const requests = await observeListRequests();
    useRealtimeTimers();
    for (let count = 1; count <= 15; count++) {
      act(() => socket.onItemUpdated({ ...item, priceCents: count === 1 ? 250 : null, quantity: String(count) }));
      await advance(27);
      expect(client.getQueryData<GroceryItem[]>(key)?.[0].quantity).toBe(String(count));
    }
    expect(requests).toEqual([]);
    await advance(1_000);
    expect(requests.sort()).toEqual([`GET ${historyUrl}`, `GET ${shoppingUrl}`]);
  });

  it("keeps reading during a continuous stream, including the last change", async () => {
    const requests = await observeListRequests();
    useRealtimeTimers();
    for (let i = 0; i < 65; i++) {
      act(() => socket.onItemUpdated({ ...item, quantity: String(i) }));
      await advance(100);
    }
    expect(requests).toEqual([`GET ${historyUrl}`, `GET ${historyUrl}`]);
    await advance(1_000);
    expect(requests).toHaveLength(3);
  });

  it("lets a slow read finish and then catches up with changes during that read", async () => {
    await observeListRequests();
    useRealtimeTimers();
    const historyKey = [...key, "history"];
    let answer!: (response: Response) => void;
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json([{ ...item, name: "Latest" }]))
      .mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    vi.stubGlobal("fetch", fetch);
    act(() => { void client.refetchQueries({ queryKey: historyKey }); });
    for (let i = 0; i < 5; i++) {
      act(() => socket.onItemUpdated({ ...item, quantity: String(i) }));
      await advance(1_000);
    }
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(false);
    answer(Response.json([item]));
    await advance(1_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(client.getQueryData<GroceryItem[]>(historyKey)?.[0].name).toBe("Latest");
  });

  it("retains a pending refresh when an older response arrives while offline", async () => {
    useRealtimeTimers();
    const shoppingKey = ["/api/shopping", "a"];
    let answer!: (response: Response) => void;
    const fetch = vi.fn(async () => Response.json(defaultShopping))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { answer = resolve; }));
    vi.stubGlobal("fetch", fetch);
    mountList();
    act(() => { void client.refetchQueries({ queryKey: shoppingKey }); });
    act(() => socket.onItemUpdated({ ...item, priceCents: 250 }));
    await advance(50);
    offlineMembership = true;
    client.setQueryData(key, [{ ...item, name: "Kaas" }]);
    await advance(50);
    expect(socket.familyId).toBeNull();
    answer(Response.json(defaultShopping));
    await advance(1_000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(client.getQueryState(shoppingKey)?.isInvalidated).toBe(true);
    offlineMembership = false;
    client.setQueryData(key, [item]);
    await advance(50);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("replaces a stuck first read when an update is waiting", async () => {
    useRealtimeTimers();
    client.removeQueries({ queryKey: ["/api/shopping", "a"] });
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(defaultShopping))
      .mockImplementationOnce(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetch);
    mountList();
    act(() => socket.onItemUpdated({ ...item, priceCents: 250 }));
    await advance(31_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(client.getQueryData(["/api/shopping", "a"])).toEqual(defaultShopping);
  });

  it("cancels work on leaving the family but keeps the old data stale", async () => {
    useRealtimeTimers();
    const shoppingKey = ["/api/shopping", "a"];
    const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetch);
    const { route } = mountList();
    act(() => { void client.refetchQueries({ queryKey: shoppingKey }); });
    act(() => socket.onItemUpdated({ ...item, priceCents: 250 }));
    await advance(50);
    act(() => route.navigate("/grocery-list/b"));
    await advance(5_000);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(client.getQueryState(shoppingKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(["/api/shopping", "b"])?.isInvalidated).toBe(false);
  });

  it("keeps pending changes across a socket resync and skips unrelated reads on later joins", async () => {
    const requests = await observeListRequests();
    useRealtimeTimers();
    act(() => socket.onItemUpdated({ ...item, priceCents: 250 }));
    await advance(50);
    act(() => { socket.onResync?.(); });
    await advance(500);
    expect(requests.sort()).toEqual(["GET /api/grocery-items/a", `GET ${historyUrl}`, `GET ${shoppingUrl}`]);
    requests.length = 0;
    act(() => { socket.onResync?.(); });
    await advance(500);
    expect(requests).toEqual(["GET /api/grocery-items/a"]);
  });

  it("keeps a second shopper's newer changes when a pending toggle fails", async () => {
    let fail!: (response: Response) => void;
    const request = new Promise<Response>((resolve) => { fail = resolve; });
    const fetch = vi.fn(() => request);
    vi.stubGlobal("fetch", fetch);
    mountList();
    await userEvent.click(screen.getByRole("button", { name: "Melk afvinken ongedaan maken" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    act(() => {
      socket.onItemAdded({ ...item, id: 2, name: "Appels" });
      socket.onItemUpdated({ ...item, name: "Halfvolle melk" });
    });
    await screen.findByText("Appels");
    await act(async () => { fail(new Response("", { status: 500 })); });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(screen.getByText("Appels")).toBeInTheDocument();
    expect(screen.getByText("Halfvolle melk")).toBeInTheDocument();
  });

  it("compares the shopper's draft against the values at edit start, even after Realtime", async () => {
    const updated = { ...item, notes: "Bio", quantity: "3" };
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(updated)));
    vi.stubGlobal("fetch", fetch);
    mountList();
    await userEvent.click(screen.getByRole("button", { name: "Melk bewerken" }));
    await userEvent.type(screen.getByLabelText("Hoeveelheid"), "3");
    act(() => { socket.onItemUpdated({ ...item, notes: "Bio", quantity: "2" }); });
    await waitFor(() => expect(client.getQueryData<GroceryItem[]>(key)?.[0].notes).toBe("Bio"));
    await userEvent.click(screen.getByRole("button", { name: "Opslaan" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      familyId: "a", quantity: "3", expected: { archivedAt: null, quantity: null },
    });
  });

  it("shows a real replay conflict and retries against the latest reviewed values", async () => {
    const server = { ...item, notes: "Bio", quantity: "2" };
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([server])))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...server, quantity: "3" })))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ ...server, quantity: "3" }])));
    vi.stubGlobal("fetch", fetch);
    enqueueGroceryMutation("a", {
      type: "edit", before: groceryValues(item), payload: { id: 1, updates: { quantity: "3" } },
    }, "shopper");
    mountList();
    const review = await screen.findByRole("region", { name: "Offline wijziging controleren" });
    expect(review).toHaveTextContent("Melk · 2 · Bio");
    expect(review).toHaveTextContent("Melk · 3 · Bio");
    expect(fetch).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByRole("button", { name: "Mijn wijziging gebruiken" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      familyId: "a", quantity: "3", expected: { quantity: "2", archivedAt: null },
    });
    expect(getQueuedGroceryMutations("a", "shopper")).toEqual([]);
    expect(screen.queryByRole("region", { name: "Offline wijziging controleren" })).toBeNull();
  });

  it("keeps changes made on a weak signal and sends the same add again", async () => {
    let reachable = false;
    const posts: { clientMutationId: string; name: string }[] = [];
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (init?.method === "POST" && body?.name) posts.push(body);
      if (init?.method === "PATCH") patches.push(body);
      if (!reachable) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(init?.method === "GET" ? [] : { ...item, ...body, id: 7 }));
    }));
    setCachedGroceryItems("a", [item], "shopper");
    mountList();
    await userEvent.click(screen.getByRole("button", { name: "Melk afvinken ongedaan maken" }));
    await waitFor(() => expect(getQueuedGroceryMutations("a", "shopper")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Melk afvinken" })).toBeVisible();
    await userEvent.type(screen.getByPlaceholderText("Voeg een item toe..."), "Appels{Enter}");
    expect(await screen.findByText("Appels")).toBeVisible();
    expect(screen.queryByText("Failed to fetch")).not.toBeInTheDocument();
    expect(getQueuedGroceryMutations("a", "shopper").map(entry => entry.type)).toEqual(["toggle", "add"]);
    reachable = true;
    act(() => { socket.onResync?.(); });
    await waitFor(() => expect(getQueuedGroceryMutations("a", "shopper")).toHaveLength(0));
    expect(patches.at(-1)).toMatchObject({ completed: false, expected: { completed: true, archivedAt: null } });
    expect(new Set(posts.map(post => post.clientMutationId)).size).toBe(1);
  });

  it("reuses the ID of an add whose answer got lost", async () => {
    const posts: { clientMutationId: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return new Response("[]");
      posts.push(JSON.parse(String(init.body)));
      if (posts.length === 1) throw new TypeError("Load failed");
      return new Response(JSON.stringify({ ...item, id: 7, name: "Appels" }));
    }));
    mountList();
    await userEvent.type(screen.getByPlaceholderText("Voeg een item toe..."), "Appels{Enter}");
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1].clientMutationId).toBe(posts[0].clientMutationId);
  });

  it("clears the confirmed list from the offline cache after switching lists", async () => {
    const market = { ...item, id: 2, name: "Appels", listId: "market" };
    client.setQueryData(["/api/shopping", "a"], { ...defaultShopping, lists: [{ id: "market", name: "Markt" }] });
    client.setQueryData(key, [item, market]);
    setCachedGroceryItems("a", [item, market], "shopper");
    let respond!: (response: Response) => void;
    const fetch = vi.fn((_url: string, init: RequestInit) => init.method === "DELETE"
      ? new Promise<Response>(resolve => { respond = resolve; })
      : Promise.resolve(new Response("", { status: 503 })));
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    mountList();
    await user.click(screen.getByRole("button", { name: "Acties" }));
    await user.click(screen.getByRole("menuitem", { name: "Wis alles" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: /wis|verwijder/i }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/grocery-items/delete-all/a", expect.anything()));
    await user.click(screen.getByRole("button", { name: "Boodschappen" }));
    await user.click(screen.getByRole("button", { name: "Markt" }));
    await act(async () => respond(Response.json({ deletedCount: 1 })));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(getCachedGroceryItems("a", "shopper")?.map(row => row.name)).toEqual(["Appels"]);
  });

  it("opens settings for the family shown after a cached switch", async () => {
    const user = userEvent.setup();
    const { route } = mountList();
    await user.click(screen.getByRole("button", { name: "Wissel van familie" }));
    await user.click(screen.getByRole("menuitem", { name: "Familie B" }));
    expect(screen.getByRole("heading", { name: "Familie B" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Menu openen" }));
    await user.click(screen.getByRole("menuitem", { name: "Instellingen" }));
    expect(route.history.at(-1)).toBe("/settings/b");
  });

  it.each([
    ["Menu openen", "Instellingen", "/settings/a"],
    ["Menu openen", "Alle families", "/families"],
    ["Wissel van familie", "Familie B", "/grocery-list/b"],
  ])("commits pending deletes for the original family before navigating via %s to %s", async (trigger, action, destination) => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    const { route } = mountList();
    await user.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    expect(fetch).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: trigger }));
    await user.click(screen.getByRole("menuitem", { name: action }));
    expect(route.history.at(-1)).toBe(destination);
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/grocery-items/1?familyId=a", expect.objectContaining({ method: "DELETE" }));
    expect(client.getQueryData(key)).toHaveLength(0);
    expect(client.getQueryData(["/api/grocery-items", "b"])).toHaveLength(1);
  });

  it("announces offline mode and does not claim a cached admin role", async () => {
    offlineMembership = true;
    mountList();
    expect(screen.getByRole("status")).toHaveTextContent("Je bent offline");
    await userEvent.click(screen.getByRole("button", { name: "Menu openen" }));
    expect(screen.getByText("Offline")).toBeVisible();
    expect(screen.queryByText(/^(Admin|Lid)$/)).not.toBeInTheDocument();
  });

  it("announces legacy edits requiring review without exposing their contents", () => {
    localStorage.setItem("grocery-mutation-queue:v1:a", JSON.stringify([
      { type: "edit", payload: { name: "Private item" } },
    ]));
    mountList();
    expect(screen.getByRole("status")).toHaveTextContent(/oudere wijzigingen/);
    expect(screen.queryByText(/Private item/)).not.toBeInTheDocument();
  });

  it("shows a retry instead of an empty-list prompt on a failed cold read", async () => {
    client.removeQueries({ queryKey: key });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    mountList();
    expect(await screen.findByRole("alert")).toHaveTextContent("kon niet worden geladen");
    expect(screen.queryByText("Geen boodschappen")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Voeg een item toe...")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Opnieuw proberen" })).toBeVisible();
  });
});
