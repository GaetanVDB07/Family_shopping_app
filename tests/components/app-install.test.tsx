import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AppInstallProvider } from "@/hooks/use-app-install";
import { UserMenu } from "@/components/user-menu";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup() {
  const user = userEvent.setup();
  const menu = <UserMenu currentFamily={undefined} isOfflineMembership={false} beforeNavigate={vi.fn()} />;
  const view = render(<AppInstallProvider>{null}</AppInstallProvider>);
  return {
    user,
    showMenu: () => view.rerender(<AppInstallProvider>{menu}</AppInstallProvider>),
    open: () => user.click(screen.getByRole("button", { name: "Menu openen" })),
    install: () => user.click(screen.getByRole("menuitem", { name: "Installeer Shopy" })),
  };
}

function offer(prompt: () => Promise<unknown>) {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  act(() => { window.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
}

it("keeps an offer received before login, waits for a tap and consumes it only once", async () => {
  const { showMenu, open, install } = setup();
  const prompt = vi.fn().mockResolvedValue({ outcome: "dismissed" });
  offer(prompt);
  showMenu();
  await open();
  expect(prompt).not.toHaveBeenCalled();
  await install();
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  await open();
  await install();
  expect(await screen.findByRole("dialog", { name: "Installeer Shopy" })).toBeVisible();
  expect(prompt).toHaveBeenCalledTimes(1);
});

it("shows Android instructions and copies only the public root when the browser refuses", async () => {
  const { user, open, install, showMenu } = setup();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Android");
  vi.stubGlobal("location", new URL("https://preview.vercel.app/grocery-list/private?invite=secret"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  offer(vi.fn().mockRejectedValue(new Error("not available")));
  showMenu();
  await open();
  await install();
  expect(await screen.findByText("Chrome op Android")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Link kopiëren" }));
  expect(write).toHaveBeenCalledWith("https://family-shopping-app-eta.vercel.app/");
  expect(await screen.findByText("Link gekopieerd.")).toBeVisible();
});

it("explains Safari installation on iPhone when no prompt is available", async () => {
  const { open, install, showMenu } = setup();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
  showMenu();
  await open();
  await install();
  expect(await screen.findByText("Zet op beginscherm")).toBeVisible();
});

it.each(["standalone", "appinstalled", "accepted"])("hides installation in the %s state", async state => {
  if (state === "standalone") vi.stubGlobal("matchMedia", () => ({
    matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const { open, install, showMenu } = setup();
  showMenu();
  if (state === "appinstalled") act(() => { window.dispatchEvent(new Event("appinstalled")); });
  if (state === "accepted") {
    offer(vi.fn().mockResolvedValue({ outcome: "accepted" }));
    await open();
    await install();
  }
  await open();
  expect(screen.getByRole("menuitem", { name: "Alle families" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Installeer Shopy" })).toBeNull();
});
