import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import App from "@/App";
import * as queries from "@/lib/queryClient";
import { defaultShopping } from "@/lib/shopping-lists";

vi.mock("@/hooks/use-auth", () => ({
  AuthProvider: ({ children }: React.PropsWithChildren) => children,
  useAuth: () => ({ user: { id: "shopper" }, session: { access_token: "token" } }),
}));
vi.mock("@/components/theme-provider", () => ({ ThemeProvider: ({ children }: React.PropsWithChildren) => children }));
vi.mock("@/components/deferred-app-enhancements", () => ({ DeferredAppEnhancements: () => null }));
vi.mock("@/hooks/use-presence", () => ({ usePresence: () => 0 }));
vi.mock("@/hooks/use-websocket", () => ({ useWebSocket: () => {} }));
vi.mock("@/pages/families-overview", () => ({ default: () => "Family picker" }));

const saved = "11111111-1111-4111-8111-111111111111";
const linked = "22222222-2222-4222-8222-222222222222";
const nonmember = "33333333-3333-4333-8333-333333333333";
const preference = "currentFamilyId:shopper";

function openApp(path: string, failFirstRead = false) {
  localStorage.setItem(preference, saved);
  queries.setAuthTokenGetter(() => "token", "shopper");
  const client = queries.createQueryClient();
  vi.spyOn(queries, "createQueryClient").mockReturnValue(client);
  const families = [saved, linked].map(familyId => ({ familyId, familyName: familyId }));
  const items = (familyId: string) => [{
    id: 1, familyId, name: "Melk", completed: false, addedBy: "Lisa", addedAt: new Date(), createdAt: new Date(),
  }];
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.startsWith("/api/shopping/")) return Response.json(defaultShopping);
    if (url.endsWith("/member-names")) return Response.json({ members: [] });
    requests.push(url);
    if (failFirstRead && requests.length === 1) return new Response(null, { status: 503 });
    if (url.startsWith("/api/bootstrap")) {
      expect(localStorage.getItem(preference)).toBe(saved);
      const hint = new URL(url, location.origin).searchParams.get("familyId");
      const primaryFamilyId = families.find(f => f.familyId === hint)?.familyId ?? saved;
      return Response.json({ families, primaryFamilyId, groceryItems: items(primaryFamilyId) });
    }
    if (url === "/api/user/families") return Response.json(families);
    if (url === `/api/grocery-items/${linked}`) return Response.json(items(linked));
    throw new Error(`Unexpected request ${url}`);
  });
  const route = memoryLocation({ path });
  render(<Router hook={route.hook}><App /></Router>);
  return { client, requests };
}

afterEach(() => {
  queries.setAuthTokenGetter(() => null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it.each(["grocery-list", "settings"])("seeds /%s from the linked family in one list read", async page => {
  const { requests, client } = openApp(`/${page}/${linked}`);
  if (page === "grocery-list") {
    await screen.findByText("Melk", {}, { timeout: 5000 });
  } else {
    await waitFor(() => expect(screen.getByText("Lijst kopiëren")).toBeEnabled(), { timeout: 5000 });
    expect(localStorage.getItem(preference)).toBe(saved);
  }
  expect(requests).toEqual([`/api/bootstrap?familyId=${linked}`]);
  await act(() => client.refetchQueries({ queryKey: ["/api/user/families", "shopper"] }));
  expect(requests).toEqual([`/api/bootstrap?familyId=${linked}`, "/api/user/families"]);
});

it.each([
  ["/grocery-list/invalid", saved],
  ["/families", saved],
  [`/settings/${nonmember}`, nonmember],
])("respects membership and the saved preference on %s", async (path, hint) => {
  const { requests } = openApp(path);
  await screen.findByText("Family picker");
  expect(requests).toEqual([`/api/bootstrap?familyId=${hint}`]);
  expect(localStorage.getItem(preference)).toBe(saved);
});

it("offers retry after a failed family lookup and opens the picker on recovery", async () => {
  openApp("/families", true);
  fireEvent.click(await screen.findByRole("button", { name: "Opnieuw proberen" }));
  expect(await screen.findByText("Family picker")).toBeVisible();
});
