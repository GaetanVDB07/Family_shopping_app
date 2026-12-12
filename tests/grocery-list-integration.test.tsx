import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GroceryList from "@/pages/grocery-list";
import { setAuthTokenGetter } from "@/lib/queryClient";
import { getCachedGroceryItems, setCachedGroceryItems } from "@/lib/offline-grocery-cache";
import type { GroceryItem } from "@shared/schema";
import type { useWebSocket } from "@/hooks/use-websocket";

const families = [
  { familyId: "a", familyName: "Familie A", role: "admin" },
  { familyId: "b", familyName: "Familie B", role: "member" },
];
let socket: Parameters<typeof useWebSocket>[0];
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "shopper" } }) }));
vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({ allFamilies: families, familiesLoading: false }),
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
let client: QueryClient;

function mountList() {
  const route = memoryLocation({ path: "/grocery-list/a", record: true });
  const result = render(
    <QueryClientProvider client={client}>
      <Router hook={route.hook}>
        <Route path="/grocery-list/:familyId"><GroceryList /></Route>
      </Router>
    </QueryClientProvider>,
  );
  return { ...result, route };
}

describe("Grocery list with real React Query hooks", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("currentFamilyId:shopper", "a");
    setAuthTokenGetter(() => "local", "shopper");
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const { familyId } of families) {
      client.setQueryData(["/api/grocery-items", familyId], [{ ...item, familyId }]);
      client.setQueryData(["/api/family", familyId, "member-names"], {
        members: [{ userName: "Lisa", userId: "shopper" }],
      });
    }
  });

  afterEach(() => {
    setAuthTokenGetter(() => null);
    client.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not feed derived names back into the query while idle", async () => {
    const writes = vi.spyOn(client, "setQueryData");
    mountList();
    expect(screen.getByText(/door Lisa/)).toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    expect(writes).not.toHaveBeenCalled();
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

  it("keeps a second shopper's newer changes when a pending toggle fails", async () => {
    let fail!: (response: Response) => void;
    const request = new Promise<Response>((resolve) => { fail = resolve; });
    const fetch = vi.fn(() => request);
    vi.stubGlobal("fetch", fetch);
    mountList();
    await userEvent.click(screen.getByRole("button", { name: "Melk opnieuw kopen" }));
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
