import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import GroceryList from "@/pages/grocery-list";
import type { GroceryItem } from "@shared/schema";
import { getQueuedGroceryMutations } from "@/lib/offline-grocery-queue";
import { groceryItem } from "./helpers/grocery-item";

let mockItems: GroceryItem[] = [];
vi.mock("@/lib/realtime", () => ({ default: {} }));
vi.mock("@/hooks/use-shopping", () => ({
  useShopping: () => ({ listId: null, shopping: { color: "teal", icon: "home", favoriteStores: [], lists: [], purchases: [], recurring: [] } }),
}));
let mockIsOfflineData = false;
let mockIsOnline = true;
const mockFamilies = [{ familyId: "family-1", familyName: "Test Family" }];
const refetchGroceryItems = vi.fn();
const setLocation = vi.fn();
const deleteMutate = vi.fn();
const toast = vi.fn();
const memberNames = new Map([["22222222-2222-2222-2222-222222222222", "Lisa"]]);
const setQueryData = vi.fn((queryKey, updater) => {
  const next =
    typeof updater === "function"
      ? updater(mockItems)
      : updater;

  mockItems = [...(next ?? [])];
});
const queryClient = { setQueryData };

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
    useMutation: () => ({ isPending: false, mutate: deleteMutate }),
    useQueryClient: () => queryClient,
  };
});

vi.mock("@/hooks/use-grocery-items", () => ({
  useGroceryItems: () => ({
    data: mockItems,
    isOfflineData: mockIsOfflineData,
    isLoading: false,
    refetch: refetchGroceryItems,
  }),
}));

vi.mock("@/hooks/use-grocery-history", () => ({
  useGroceryHistory: () => ({
    data: [],
    isLoading: false,
  }),
}));

vi.mock("@/hooks/use-family-member-names", () => ({
  useFamilyMemberNames: () => ({
    memberNames,
    isReady: true,
  }),
}));

vi.mock("@/hooks/use-online-status", () => ({
  useOnlineStatus: () => mockIsOnline,
}));

vi.mock("@/hooks/use-websocket", () => ({
  useWebSocket: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1", email: "user@test.dev" } }),
}));

vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({
    allFamilies: mockFamilies,
    familiesLoading: false,
  }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast }),
}));

function resetPage() {
  localStorage.clear();
  mockItems = [];
  mockIsOfflineData = false;
  mockIsOnline = true;
  vi.clearAllMocks();
}

describe("GroceryList shopping-friendly polish", () => {
  beforeEach(resetPage);

  it("shows grocery progress without switching to a separate mode", () => {
    mockItems.push(
      groceryItem({ id: 1, name: "Melk", completed: true }),
      groceryItem({ id: 2, name: "Brood", completed: false }),
      groceryItem({ id: 3, name: "Appels", completed: false }),
    );

    render(<GroceryList />);

    expect(screen.getByText("1 van 3 klaar")).toBeInTheDocument();
    expect(screen.getByText("2 te gaan")).toBeInTheDocument();

    const progressBar = screen.getByRole("progressbar", {
      name: "Voortgang boodschappen",
    });
    expect(progressBar).toHaveAttribute("aria-valuenow", "1");
    expect(progressBar).toHaveAttribute("aria-valuemax", "3");
  });

  it("limits loading placeholders but makes every pending item draggable on request", async () => {
    mockItems = Array.from({ length: 30 }, (_, index) =>
      groceryItem({ id: index + 1, name: `Melk ${index + 1}`, sortOrder: index }),
    );

    render(<GroceryList />);

    expect(screen.queryByRole("button", { name: /verslepen/ })).not.toBeInTheDocument();

    const reorderButton = screen.getByRole("button", { name: "Volgorde" });
    expect(reorderButton).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(reorderButton);

    const loading = screen.getByLabelText("Lijst laden");
    expect(loading).toHaveAttribute("aria-busy", "true");
    expect(loading.children).toHaveLength(12);
    expect(loading.style.minHeight).toBe("134.5rem");

    expect(
      await screen.findByRole("button", { name: "Melk 30 verslepen" }, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /verslepen/ })).toHaveLength(30);
    expect(screen.getByRole("button", { name: "Klaar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("collapses completed rows without hiding progress", () => {
    mockItems.push(groceryItem({ completed: true }));
    render(<GroceryList />);
    const disclosure = screen.getByRole("button", { name: "Afgevinkt (1)" });
    fireEvent.click(disclosure);
    expect(screen.queryByText("Melk")).not.toBeInTheDocument();
    expect(screen.getByText("1 van 1 klaar")).toBeVisible();
    expect(screen.getByText("Alles afgevinkt")).toBeVisible();
    fireEvent.click(disclosure);
    expect(screen.getByText("Melk")).toBeVisible();
  });

  it("tucks bulk actions into a single Acties menu", async () => {
    const user = userEvent.setup();
    mockItems.push(groceryItem({ id: 1, name: "Melk" }));

    render(<GroceryList />);

    expect(screen.queryByRole("button", { name: /Alles afvinken/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Acties/i }));

    expect(screen.getByRole("menuitem", { name: /Alles afvinken/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Nog te kopen/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Wis alles/i })).toBeInTheDocument();
  });

  it("clears the search query with the clear button", async () => {
    const user = userEvent.setup();
    mockItems.push(
      groceryItem({ id: 1, name: "Melk" }),
      groceryItem({ id: 2, name: "Brood" }),
    );

    render(<GroceryList />);

    await user.click(screen.getByRole("button", { name: "Zoeken" }));
    const search = screen.getByPlaceholderText("Zoek in boodschappenlijst...");
    await user.type(search, "melk");

    expect(screen.queryByText("Brood")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Zoekopdracht wissen" }));

    expect(search).toHaveValue("");
    expect(screen.getByText("Brood")).toBeInTheDocument();
  });

  it("returns keyboard focus to the search button on Escape", async () => {
    const user = userEvent.setup();
    render(<GroceryList />);
    const trigger = screen.getByRole("button", { name: "Zoeken" });
    await user.click(trigger);
    await user.keyboard("melk{Escape}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the previous row and preserves drafts when offline storage is full", async () => {
    mockIsOnline = false;
    mockItems = [groceryItem({ name: "Melk" })];
    render(<GroceryList />);
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Melk afvinken" }));
      expect(mockItems[0].completed).toBe(false);
      expect(toast).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Melk bewerken" }));
      const edit = screen.getByLabelText("Itemnaam");
      fireEvent.change(edit, { target: { value: "Sojamelk" } });
      fireEvent.click(screen.getByRole("button", { name: "Opslaan" }));
      await waitFor(() => expect(edit).toBeEnabled());
      expect(edit).toHaveValue("Sojamelk");
      expect(toast).toHaveBeenCalledTimes(2);
      const add = screen.getByLabelText("Voeg een item toe");
      fireEvent.change(add, { target: { value: "Appels" } });
      fireEvent.submit(add.closest("form")!);
      await waitFor(() => expect(add).toBeEnabled());
      expect(add).toHaveValue("Appels");
      expect(toast).toHaveBeenCalledTimes(3);
      for (const [message] of toast.mock.calls) {
        expect(message).toMatchObject({ variant: "destructive", description: expect.stringContaining("niet opgeslagen") });
      }
      expect(setQueryData).not.toHaveBeenCalled();
    } finally {
      storage.mockRestore();
    }
  });

  it("offers to clear the search when nothing matches", async () => {
    const user = userEvent.setup();
    mockItems.push(groceryItem({ id: 1, name: "Melk" }));

    render(<GroceryList />);

    await user.click(screen.getByRole("button", { name: "Zoeken" }));
    const search = screen.getByPlaceholderText("Zoek in boodschappenlijst...");
    await user.type(search, "xyz");

    expect(screen.getByText('Geen items gevonden voor "xyz"')).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Wis zoekopdracht" }));

    expect(search).toHaveValue("");
    expect(screen.getByText("Melk")).toBeInTheDocument();
  });

  it("focuses the add-item input from the empty-state call to action", async () => {
    const user = userEvent.setup();

    render(<GroceryList />);

    await user.click(
      screen.getByRole("button", { name: /Voeg je eerste item toe/i }),
    );

    expect(screen.getByPlaceholderText("Voeg een item toe...")).toHaveFocus();
  });

  it("shows when the visible list comes from offline cache while the server is unreachable", async () => {
    const user = userEvent.setup();
    mockIsOfflineData = true;
    mockItems.push(groceryItem({ id: 1, name: "Melk" }));

    render(<GroceryList />);

    expect(
      screen.getByText(
        "We kunnen de server niet bereiken. Je ziet opgeslagen gegevens; wijzigingen worden later gesynchroniseerd.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Acties/i }));

    expect(
      screen.getByRole("menuitem", { name: /Alles afvinken/i }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("menuitem", { name: /Nog te kopen/i }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("menuitem", { name: /Wis alles/i }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("refetches cached offline data when the browser reports online again", async () => {
    mockIsOnline = false;
    mockIsOfflineData = true;
    mockItems.push(groceryItem({ id: 1, name: "Melk" }));

    const { rerender } = render(<GroceryList />);

    expect(refetchGroceryItems).not.toHaveBeenCalled();

    mockIsOnline = true;
    rerender(<GroceryList />);

    await waitFor(() => {
      expect(refetchGroceryItems).toHaveBeenCalledTimes(1);
    });
  });

  it("re-applies member names when grocery items load after member names", () => {
    const { rerender } = render(<GroceryList />);

    mockItems = [
      groceryItem({
        id: 1,
        addedBy: "22222222-2222-2222-2222-222222222222",
      }),
    ];
    rerender(<GroceryList />);

    expect(screen.getByText(/door Lisa/)).toBeInTheDocument();
    expect(setQueryData).not.toHaveBeenCalled();
  });

  it("queues and optimistically caches a new item while offline", async () => {
    mockIsOnline = false;

    render(<GroceryList />);

    fireEvent.change(screen.getByPlaceholderText("Voeg een item toe..."), {
      target: { value: "Offline melk" },
    });
    await act(async () => {
      fireEvent.submit(
        screen.getByPlaceholderText("Voeg een item toe...").closest("form")!,
      );
      await Promise.resolve();
    });

    expect(mockItems).toEqual([
      expect.objectContaining({
        name: "Offline melk",
        completed: false,
        familyId: "family-1",
      }),
    ]);
    expect(getQueuedGroceryMutations("family-1", "user-1")).toEqual([
      expect.objectContaining({
        type: "add",
        payload: expect.objectContaining({ name: "Offline melk" }),
      }),
    ]);
  });
});

function swipeLeftOn(element: HTMLElement) {
  fireEvent.touchStart(element, { touches: [{ clientX: 200, clientY: 20 }] });
  fireEvent.touchMove(element, { touches: [{ clientX: 60, clientY: 20 }] });
  fireEvent.touchEnd(element);
}

describe("GroceryList swipe-delete warning", () => {
  beforeEach(() => {
    resetPage();
    mockItems = [groceryItem({ id: 1, name: "Melk" })];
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
    mockIsOnline = false;
    rerender(<GroceryList />);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(getQueuedGroceryMutations("family-1", "user-1")).toMatchObject([
      { type: "delete", payload: { id: 1 } },
    ]);
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("restores the row if offline storage rejects a delete", () => {
    mockIsOnline = false;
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

    act(() => { vi.advanceTimersByTime(7000); });
    expect(screen.getByText("Melk")).toBeVisible();
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it.each([
    ["a swipe while the warning is suppressed", () => {
      localStorage.setItem("swipe-delete-warning-shown-at:user-1", String(Date.now()));
      return () => swipeLeftOn(screen.getByText("Melk"));
    }],
    ["the trash button", () => () => fireEvent.click(screen.getByRole("button", { name: "Melk verwijderen" }))],
  ])("stages deletion without a warning via %s", (_trigger, prepare) => {
    const remove = prepare();
    render(<GroceryList />);

    remove();

    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Melk verwijderen" })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(deleteMutate).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
    expect(screen.queryByText("Item verwijderen?")).not.toBeInTheDocument();
  });
});
