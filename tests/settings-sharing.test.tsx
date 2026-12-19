import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SettingsPage } from "@/pages/settings";
import { listCacheKey } from "@/lib/shopping-lists";

const family = vi.hoisted(() => ({
  role: "member",
  shopping: { favoriteStores: ["ALDI", "SPAR"], storeKeys: [] as string[] },
  act: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "sam" } }) }));
vi.mock("@/hooks/use-current-family", () => ({ useCurrentFamily: () => ({ currentFamilyId: "home" }) }));
vi.mock("@/hooks/use-shopping", () => ({
  useShopping: () => family,
}));
vi.mock("@/hooks/use-family-status", () => ({
  useFamilyStatus: () => ({ allFamilies: [{ familyId: "home", familyName: "Jansen", role: family.role }] }),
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
  family.role = "member";
  family.shopping = { favoriteStores: ["ALDI", "SPAR"], storeKeys: [] };
  family.act.mockReset();
  family.retry.mockReset();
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
  expect(screen.queryByLabelText("Winkel zoeken")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
  const message = new URL(String(open.mock.calls[0][0])).searchParams.get("text");
  expect(message).toBe("Boodschappenlijst (Jansen · Markt):\n\n- Peren");
});

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("saves all starred branches in one request, keeping unrelated chains and the previous selection", async () => {
  family.role = "admin";
  family.act.mockRejectedValueOnce({ status: 500 }).mockResolvedValueOnce(undefined);
  render(<SettingsPage />);
  fireEvent.change(screen.getByLabelText("Winkel zoeken"), { target: { value: "8810" } });
  click("SPAR Lichtervelde toevoegen");
  click("SPAR Lichtervelde verwijderen");
  expect(screen.queryByRole("button", { name: "Favorieten opslaan" })).toBeNull();
  click("Proxy Delhaize Lichtervelde toevoegen");
  click("SPAR Lichtervelde toevoegen");
  fireEvent.change(screen.getByLabelText("Winkel zoeken"), { target: { value: "proxy gits" } });
  click("Proxy Delhaize Gits toevoegen");
  click("Alle favorieten (4)");
  expect(screen.getByText("ALDI")).toBeVisible();
  expect(screen.queryByText("SPAR")).toBeNull();
  expect(family.act).not.toHaveBeenCalled();
  click("Favorieten opslaan");
  expect(await screen.findByText(/Opslaan mislukt/)).toBeVisible();
  expect(screen.getByText("Proxy Delhaize Lichtervelde")).toBeVisible();
  click("Favorieten opslaan");
  expect(await screen.findByText("Favorieten opgeslagen voor de hele familie.")).toBeVisible();
  expect(family.act).toHaveBeenLastCalledWith({
    action: "favoriteStores",
    stores: ["ALDI", "Delhaize", "SPAR"],
    branches: ["Delhaize:be-10044899", "spar-lichtervelde", "Delhaize:be-10043547"],
    expectedStoreKeys: ["ALDI", "SPAR"],
  });
});

it("allows cancelling removals and refreshes the family list instead of overwriting concurrent edits", async () => {
  family.role = "admin";
  family.act.mockRejectedValueOnce({ status: 409 });
  family.retry.mockImplementation(() => {
    family.shopping = { favoriteStores: ["Lidl"], storeKeys: [] };
  });
  render(<SettingsPage />);
  click("ALDI verwijderen");
  click("Annuleren");
  expect(family.act).not.toHaveBeenCalled();
  click("ALDI verwijderen");
  click("Favorieten opslaan");
  expect(await screen.findByText(/De favorieten zijn intussen gewijzigd/)).toBeVisible();
  expect(family.retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Favorieten opslaan" })).toBeNull();
  click("Nieuwe lijst bekijken");
  expect(screen.getByText("Lidl")).toBeVisible();
  expect(screen.queryByText("ALDI")).toBeNull();
});
