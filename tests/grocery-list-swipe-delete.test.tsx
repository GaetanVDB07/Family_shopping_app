import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import GroceryList from "@/pages/grocery-list";
import type { GroceryItem } from "@shared/schema";
import { getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";

let online = true;
vi.mock("@/lib/realtime", () => ({ default: {} }));
vi.mock("@/hooks/use-shopping", () => ({
  useShopping: () => ({ listId: null, shopping: { color: "teal", icon: "home", favoriteStores: [], lists: [], purchases: [], recurring: [] } }),
}));
let mockItems: GroceryItem[] = [];
const deleteMutate = vi.fn();
const setLocation = vi.fn();
const setQueryData = vi.fn((queryKey, updater) => {
  const next = typeof updater === "function" ? updater(mockItems) : updater;
  mockItems = [...(next ?? [])];
});
const queryClient = {
  setQueryData,
  cancelQueries: vi.fn(),
  getQueryData: vi.fn(),
};

vi.mock("wouter", () => ({
  useLocation: () => ["/grocery-list/family-1", setLocation],
  useParams: () => ({ familyId: "family-1" }),
}));

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query",
  );
  return {
    ...actual,
    useMutation: (options: any) => ({
      isPending: false,
      mutate: (variables: any) => deleteMutate(variables),
      mutateAsync: vi.fn(async (variables) => options?.mutationFn?.(variables)),
    }),
    useQueryClient: () => queryClient,
  };
});

vi.mock("@/hooks/use-grocery-items", () => ({
  useGroceryItems: () => ({
    data: mockItems,
    isOfflineData: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-grocery-history", () => ({
  useGroceryHistory: () => ({ data: [], isLoading: false }),
}));

vi.mock("@/hooks/use-family-member-names", () => ({
  useFamilyMemberNames: () => ({ memberNames: new Map(), isReady: true }),
}));

vi.mock("@/hooks/use-pull-to-refresh", () => ({
  usePullToRefresh: () => ({
    isPulling: false,
    isRefreshing: false,
    pullDistance: 0,
    shouldShowIndicator: false,
  }),
}));

vi.mock("@/hooks/use-online-status", () => ({
  useOnlineStatus: () => online,
}));

vi.mock("@/hooks/use-websocket", () => ({
  useWebSocket: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1", email: "user@test.dev" } }),
}));

vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({
    allFamilies: [{ familyId: "family-1", familyName: "Test Family" }],
    familiesLoading: false,
  }),
}));

vi.mock("@/hooks/use-current-family", () => ({
  useCurrentFamily: () => ({
    currentFamilyId: "family-1",
    currentFamily: { familyId: "family-1", familyName: "Test Family" },
    updateCurrentFamily: vi.fn(),
  }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/components/user-menu", () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}));

function groceryItem(overrides: Partial<GroceryItem>): GroceryItem {
  return {
    id: 1,
    name: "Melk",
    quantity: null,
    unit: null,
    notes: null,
    completed: false,
    addedBy: "tester",
    addedByName: null,
    familyId: "family-1",
    addedAt: new Date("2026-06-11T12:00:00.000Z"),
    sortOrder: 0,
    completedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-06-11T12:00:00.000Z"),
    ...overrides,
  };
}

function swipeLeftOn(element: HTMLElement) {
  fireEvent.touchStart(element, { touches: [{ clientX: 200, clientY: 20 }] });
  fireEvent.touchMove(element, { touches: [{ clientX: 60, clientY: 20 }] });
  fireEvent.touchEnd(element);
}

describe("GroceryList swipe-delete warning", () => {
  beforeEach(() => {
    online = true;
    localStorage.clear();
    mockItems = [groceryItem({ id: 1, name: "Melk" })];
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => { vi.useRealTimers(); });

  it("warns on the first swipe instead of deleting immediately", () => {
    render(<GroceryList />);

    swipeLeftOn(screen.getByText("Melk"));

    expect(screen.getByText("Item verwijderen?")).toBeInTheDocument();
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("deletes after confirming and records the suppression timestamp", () => {
    render(<GroceryList />);

    swipeLeftOn(screen.getByText("Melk"));
    fireEvent.click(screen.getByRole("button", { name: "Verwijderen" }));

    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Melk verwijderen" })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(deleteMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(localStorage.getItem("swipe-delete-warning-shown-at:user-1")).not.toBeNull();
  });

  it("restores the row without sending a delete when Undo is pressed", () => {
    render(<GroceryList />);
    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    fireEvent.click(screen.getByRole("button", { name: "Ongedaan maken" }));
    act(() => { vi.advanceTimersByTime(7000); });
    expect(screen.getByText("Melk")).toBeInTheDocument();
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("cancels a staged deletion on account unmount", () => {
    const { unmount } = render(<GroceryList />);
    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    unmount();
    vi.advanceTimersByTime(7000);
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("commits once on browser history navigation during Undo", () => {
    render(<GroceryList />);
    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    fireEvent(window, new PopStateEvent("popstate"));
    act(() => { vi.advanceTimersByTime(7000); });
    expect(deleteMutate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 1 }));
  });

  it.each(["pagehide", "visibilitychange"])("saves and sends a pending delete on %s", (event) => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      render(<GroceryList />);
      fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
      fireEvent(event === "pagehide" ? window : document, new Event(event));
      expect(fetch).toHaveBeenCalledWith("/api/grocery-items/1?familyId=family-1",
        expect.objectContaining({ method: "DELETE", keepalive: true }));
      expect(getQueuedGroceryMutations("family-1", "user-1")).toMatchObject([
        { type: "delete", payload: { id: 1 } },
      ]);
      expect(deleteMutate).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("queues a delete when connectivity drops during Undo", () => {
    const { rerender } = render(<GroceryList />);
    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    online = false;
    rerender(<GroceryList />);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(getQueuedGroceryMutations("family-1", "user-1")).toMatchObject([
      { type: "delete", payload: { id: 1 } },
    ]);
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("restores the row if offline storage rejects a delete", () => {
    online = false;
    render(<GroceryList />);
    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      act(() => { vi.advanceTimersByTime(6000); });
      expect(screen.getByText("Melk")).toBeVisible();
      expect(getQueuedGroceryMutations("family-1", "user-1")).toHaveLength(0);
      expect(deleteMutate).not.toHaveBeenCalled();
    } finally {
      storage.mockRestore();
    }
  });

  it("does not delete when the warning is cancelled", () => {
    render(<GroceryList />);

    swipeLeftOn(screen.getByText("Melk"));
    fireEvent.click(screen.getByRole("button", { name: "Annuleren" }));

    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("stages deletion on swipe while suppression is active", () => {
    localStorage.setItem("swipe-delete-warning-shown-at:user-1", String(Date.now()));
    render(<GroceryList />);

    swipeLeftOn(screen.getByText("Melk"));

    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Melk verwijderen" })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(deleteMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(screen.queryByText("Item verwijderen?")).not.toBeInTheDocument();
  });

  it("stages deletion via the trash button without a warning", () => {
    render(<GroceryList />);

    fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }));

    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Melk verwijderen" })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(deleteMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(screen.queryByText("Item verwijderen?")).not.toBeInTheDocument();
  });
});
