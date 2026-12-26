import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useShopping } from "@/hooks/use-shopping";
import { setAuthTokenGetter } from "@/lib/queryClient";
import { defaultShopping, listCacheKey } from "@/lib/shopping-lists";

afterEach(() => {
  setAuthTokenGetter(() => null);
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("keeps the same offline shopping data until the account, family or query data changes", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const lists = [{ id: "store", name: "Markt" }];
  localStorage.setItem(listCacheKey("shopper", "a"), JSON.stringify({ lists, selected: "store" }));
  setAuthTokenGetter(() => "local", "shopper");
  const live = { ...defaultShopping, budgetCents: 5000 };
  const fetch = vi.fn(async () => Response.json(live));
  vi.stubGlobal("fetch", fetch);

  const offline = { userId: "shopper", familyId: "a", online: false };
  const { result, rerender } = renderHook(
    ({ userId, familyId, online }) => useShopping(userId, familyId, online),
    {
      initialProps: offline,
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    },
  );
  const fallback = result.current.shopping;
  expect(fallback.lists).toEqual(lists);
  expect(result.current.listId).toBe("store");
  rerender(offline);
  expect(result.current.shopping).toBe(fallback);

  rerender({ ...offline, familyId: "b" });
  expect(result.current.shopping.lists).toEqual([]);
  expect(result.current.shopping.purchases).not.toBe(fallback.purchases);
  expect(result.current.listId).toBeNull();
  rerender(offline);
  expect(result.current.shopping.lists).toEqual(lists);
  rerender({ ...offline, userId: "" });
  expect(result.current.shopping.lists).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();

  rerender(offline);
  const cached = result.current.shopping;
  rerender({ ...offline, online: true });
  expect(result.current.shopping).toBe(cached);
  await waitFor(() => expect(result.current.shopping).toEqual(live));
  expect(result.current.listId).toBeNull();
  const loaded = result.current.shopping;
  rerender(offline);
  expect(result.current.shopping).toBe(loaded);
});
