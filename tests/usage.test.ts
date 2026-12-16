import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setSharesUsage, setUsageAccount, sharesUsage, trackUsage } from "@/lib/usage";
import { apiRequest } from "@/lib/queryClient";
import { usageBatchLimit } from "@shared/usage";

vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn(async () => undefined) }));
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  setUsageAccount(null);
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("defaults off and shares only sorted action names for the consenting account", () => {
  setUsageAccount("a");
  trackUsage("item_added");
  vi.runAllTimers();
  expect(apiRequest).not.toHaveBeenCalled();
  setSharesUsage("a", true);
  trackUsage("tips_open");
  trackUsage("item_checked");
  trackUsage("item_checked");
  vi.runAllTimers();
  expect(apiRequest).toHaveBeenCalledExactlyOnceWith("POST", "/api/usage",
    { events: ["item_checked", "item_checked", "tips_open"] }, undefined,
    { keepalive: true, referrerPolicy: "no-referrer" });
  expect(localStorage.length).toBe(1);
  expect(sharesUsage("b")).toBe(false);
});

it("drops queued actions on withdrawal, sign out, network loss and account changes", () => {
  setSharesUsage("a", true);
  setUsageAccount("a");
  setSharesUsage("a", false);
  setSharesUsage("a", true);
  vi.runAllTimers();
  trackUsage("prices_open");
  setUsageAccount("b");
  vi.runAllTimers();
  setUsageAccount("a");
  setUsageAccount(null);
  vi.runAllTimers();
  setUsageAccount("a");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.runAllTimers();
  expect(apiRequest).not.toHaveBeenCalled();
});

it("fails closed if browser storage is blocked and never retries a failed upload", async () => {
  setSharesUsage("a", true);
  vi.spyOn(localStorage, "getItem").mockImplementationOnce(() => { throw Error("blocked"); });
  setUsageAccount("a");
  vi.runAllTimers();
  expect(apiRequest).not.toHaveBeenCalled();
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error("network"));
  for (let i = 0; i < usageBatchLimit; i++) trackUsage("scan_error");
  await vi.runAllTimersAsync();
  expect(apiRequest).toHaveBeenCalledTimes(1);
});
