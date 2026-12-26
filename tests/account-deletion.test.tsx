import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/hooks/use-auth";
import supabase from "@/lib/supabase";
import { SettingsPage } from "@/pages/settings";

const { toast, setLocation } = vi.hoisted(() => ({ toast: vi.fn(), setLocation: vi.fn() }));

vi.mock("@/lib/supabase", async () => {
  const { AuthClient } = await import("@supabase/supabase-js");
  return { default: { auth: new AuthClient({
    url: "http://auth.invalid", storageKey: "session", storage: localStorage, autoRefreshToken: false,
    fetch: async () => Response.json({ message: "unavailable" }, { status: 503 }),
  }) } };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
vi.mock("@/hooks/use-current-family", () => ({ useCurrentFamily: () => ({ currentFamilyId: null }) }));
vi.mock("@/hooks/use-family-status", () => ({ useFamilyStatus: () => ({ allFamilies: [] }) }));
vi.mock("@/hooks/use-grocery-items", () => ({ useGroceryItems: () => ({ data: [] }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/settings", setLocation], useParams: () => ({}) }));

beforeEach(() => {
  localStorage.setItem("session", JSON.stringify({
    access_token: "token", refresh_token: "refresh", token_type: "bearer",
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "sam" },
  }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true })));
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function deleteAccount() {
  render(<QueryClientProvider client={new QueryClient()}><AuthProvider><SettingsPage /></AuthProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Account verwijderen" }));
  fireEvent.click(screen.getByRole("button", { name: "Account verwijderen" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/user/account", expect.objectContaining({ method: "DELETE" })));
}

it("removes the local session after account deletion when the sign-out request fails", async () => {
  await deleteAccount();
  await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/"));
  expect(localStorage.getItem("session")).toBeNull();
  expect(toast).not.toHaveBeenCalled();
});

it("does not report a successful deletion as failed when signing out throws", async () => {
  vi.spyOn(supabase.auth, "signOut").mockRejectedValue(new Error("locked"));
  await deleteAccount();
  await waitFor(() => expect(setLocation).toHaveBeenCalledWith("/"));
  expect(toast).not.toHaveBeenCalled();
});
