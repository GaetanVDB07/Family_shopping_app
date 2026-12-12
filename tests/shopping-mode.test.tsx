import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useShoppingMode, ShoppingModeControls } from "@/components/shopping-mode";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast }));
const original = Object.getOwnPropertyDescriptor(navigator, "wakeLock");

function Controls() {
  return <ShoppingModeControls {...useShoppingMode()} />;
}

function install(request?: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: request ? { request } : undefined });
  const result = render(<Controls />);
  fireEvent.click(screen.getByRole("button", { name: "Winkelmodus" }));
  return result;
}

const wake = () => screen.getByRole("button", { name: "Scherm aan houden" });
const lock = () => Object.assign(new EventTarget(), { release: vi.fn().mockResolvedValue(undefined) });

describe("shopping mode", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    toast.mockReset();
    if (original) Object.defineProperty(navigator, "wakeLock", original);
    else Reflect.deleteProperty(navigator, "wakeLock");
  });

  it("can shop without screen wake support", () => {
    install();
    expect(screen.queryByText("Scherm aan")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop winkelmodus" })).toHaveAttribute("aria-pressed", "true");
  });

  it("requests only after opt-in and releases while hidden and on exit", async () => {
    const first = lock();
    const second = lock();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    install(request);
    expect(request).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(wake()); });
    expect(request).toHaveBeenCalledWith("screen");
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(first.release).toHaveBeenCalledOnce();
    visibility.mockReturnValue("visible");
    await act(async () => { fireEvent(document, new Event("visibilitychange")); });
    expect(request).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByText("Stop winkelmodus"));
    expect(second.release).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Winkelmodus"));
    expect(wake()).toHaveAttribute("aria-pressed", "false");
  });

  it("releases late grants after the page unmounts", async () => {
    const held = lock();
    let grant!: (value: typeof held) => void;
    const pending = new Promise(resolve => { grant = resolve; });
    const { unmount } = install(vi.fn(() => pending));
    fireEvent.click(wake());
    unmount();
    grant(held);
    await waitFor(() => expect(held.release).toHaveBeenCalledOnce());
  });

  it("resets the switch and explains permission denial", async () => {
    install(vi.fn().mockRejectedValue(new Error("denied")));
    fireEvent.click(wake());
    await waitFor(() => expect(wake()).toHaveAttribute("aria-pressed", "false"));
    expect(toast).toHaveBeenCalledOnce();
  });
});
