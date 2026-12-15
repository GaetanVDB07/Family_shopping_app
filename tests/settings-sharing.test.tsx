import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsPage } from "@/pages/settings";
import { listCacheKey } from "@/lib/shopping-lists";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "sam" } }) }));
vi.mock("@/hooks/use-current-family", () => ({ useCurrentFamily: () => ({ currentFamilyId: "home" }) }));
vi.mock("@/hooks/use-shopping", () => ({
  useShopping: () => ({ shopping: { favoriteStores: ["ALDI", "SPAR"] } }),
}));
vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({ allFamilies: [{ familyId: "home", familyName: "Jansen", role: "member" }] }),
}));
vi.mock("@/hooks/use-grocery-items", () => ({
  useGroceryItems: () => ({
    data: [
      { name: "Melk" },
      { name: "Peren", listId: "market" },
      { name: "Kersen", listId: "market", completed: true },
      { name: "Taart", listId: "feest" },
    ],
    hasData: true,
  }),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}), useQueryClient: () => ({}), useMutation: () => ({}) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/settings/home", vi.fn()], useParams: () => ({}) }));

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("shares only pending groceries from the selected list", () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  localStorage.setItem(listCacheKey("sam", "home"), JSON.stringify({
    lists: [{ id: "market", name: "Markt" }], selected: "market",
  }));
  render(<SettingsPage />);
  expect(screen.getByText("ALDI · SPAR")).toBeVisible();
  expect(screen.queryByRole("button", { name: "SPAR" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
  const message = new URL(String(open.mock.calls[0][0])).searchParams.get("text");
  expect(message).toBe("Boodschappenlijst (Jansen · Markt):\n\n- Peren");
});
